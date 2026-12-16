use crate::{
    auth::AuthUser,
    error::{bad, AppError, AppResult},
    models::*,
    sanitize,
    state::AppState,
    store::ROOMS,
    util,
};
use super::keys;
use axum::{
    extract::{Path, Query, State},
    Json,
};
use serde::Deserialize;
use serde_json::{json, Value};

pub(crate) fn room_for(state: &AppState, id: &str, uid: &str) -> AppResult<Room> {
    let r = state.store.rooms.get(id).map(|r| r.clone()).ok_or(AppError::NotFound)?;
    if !state.can_access(&r, uid) {
        // misma respuesta que "no existe" para no filtrar IDs (anti-IDOR)
        return Err(AppError::NotFound);
    }
    Ok(r)
}

fn room_view(r: &Room, uid: &str) -> Value {
    let my_read = *r.reads.get(uid).unwrap_or(&0);
    let mut v = serde_json::to_value(r).unwrap();
    v["unread"] = json!((r.seq - my_read).max(0));
    v
}

pub async fn list(State(state): State<AppState>, a: AuthUser) -> Json<Value> {
    let mut rooms: Vec<Value> = state
        .store
        .rooms
        .iter()
        .filter(|r| state.can_access(&r, &a.user.id))
        .map(|r| room_view(&r, &a.user.id))
        .collect();
    rooms.sort_by_key(|r| (r["position"].as_i64().unwrap_or(0), -r["last_msg_at"].as_i64().unwrap_or(0)));
    Json(json!(rooms))
}

#[derive(Deserialize)]
pub struct DmReq {
    pub user_id: String,
}

pub async fn open_dm(State(state): State<AppState>, a: AuthUser, Json(req): Json<DmReq>) -> AppResult<Json<Value>> {
    let other = state.store.users.get(&req.user_id).map(|u| u.clone()).ok_or(AppError::NotFound)?;
    if other.id == a.user.id || other.status != UserStatus::Active {
        return Err(bad("usuario no válido"));
    }
    if !state.dm_allowed(&a.user.id, &other.id) {
        return Err(AppError::Forbidden("no estás conectado con esta persona (agrégala por SC# o pide al admin que os conecte)".into()));
    }
    let room = ensure_dm(&state, &a.user.id, &other.id).await?;
    Ok(Json(room_view(&room, &a.user.id)))
}

/// Devuelve (o crea) el DM único entre dos usuarios. No comprueba permisos.
pub async fn ensure_dm(state: &AppState, me: &str, other: &str) -> AppResult<Room> {
    // un solo DM por pareja aunque el móvil y el PC lo abran a la vez: candado + el más antiguo gana
    static DM_LOCK: once_cell::sync::Lazy<tokio::sync::Mutex<()>> = once_cell::sync::Lazy::new(|| tokio::sync::Mutex::new(()));
    let _g = DM_LOCK.lock().await;
    let existing = state
        .store
        .rooms
        .iter()
        .filter(|r| r.kind == RoomKind::Dm && r.members.iter().any(|m| m == me) && r.members.iter().any(|m| m == other))
        .map(|r| r.clone())
        .min_by(|x, y| x.created_at.cmp(&y.created_at).then_with(|| x.id.cmp(&y.id)));
    if let Some(r) = existing {
        return Ok(r);
    }
    let room = Room {
        id: util::new_id(),
        kind: RoomKind::Dm,
        name: String::new(),
        icon: String::new(),
        topic: String::new(),
        members: vec![me.to_string(), other.to_string()],
        owner: None,
        created_at: util::now_ms(),
        last_msg_at: util::now_ms(),
        last_preview: String::new(),
        seq: 0,
        reads: Default::default(),
        position: 100,
        e2ee: false,
        key_epoch: 0,
        rekey: false,
        private: false,
        voice: false,
        last_msg: None,
    };
    state.store.save_room(room.clone()).await?;
    state.hub.send_to_users(&room.members, &json!({ "type": "room.update", "room_id": room.id }));
    Ok(room)
}

// ---------- grupos privados (inclusión/exclusión granular) ----------

#[derive(Deserialize)]
pub struct GroupReq {
    pub name: Option<String>,
    #[serde(default)]
    pub icon: Option<String>,
    #[serde(default)]
    pub topic: Option<String>,
    /// incluidos (además del creador). Solo se puede incluir a gente con la que estás conectado.
    pub members: Option<Vec<String>>,
    /// crear como canal de voz
    #[serde(default)]
    pub voice: Option<bool>,
}

fn group_name(n: &str) -> String {
    sanitize::plain(n.trim().trim_start_matches('#'), 30).to_lowercase().replace(' ', "-")
}

/// Valida y normaliza la lista de incluidos: usuarios existentes, sin duplicados.
/// Un miembro normal solo puede incluir a sus conexiones; el admin, a cualquiera.
pub fn clean_members(state: &AppState, by: &User, list: &[String]) -> AppResult<Vec<String>> {
    let mut out: Vec<String> = vec![];
    for id in list.iter().take(200) {
        if out.contains(id) {
            continue;
        }
        let Some(u) = state.store.users.get(id).map(|u| u.clone()) else { continue };
        if u.status == UserStatus::Suspended {
            continue;
        }
        if by.role != Role::Admin && id != &by.id && !by.friends.contains(id) {
            return Err(AppError::Forbidden(format!("no estás conectado con {}", u.display_name)));
        }
        out.push(id.clone());
    }
    Ok(out)
}

/// Crea un grupo privado: solo los incluidos lo ven (el resto ni lo ve en la barra lateral).
pub async fn create_group(State(state): State<AppState>, a: AuthUser, Json(req): Json<GroupReq>) -> AppResult<Json<Value>> {
    let name = group_name(req.name.as_deref().unwrap_or(""));
    if name.is_empty() {
        return Err(bad("nombre requerido"));
    }
    if state.store.rooms.iter().filter(|r| r.kind == RoomKind::Group && r.owner.as_deref() == Some(&a.user.id)).count() >= 50 {
        return Err(bad("máximo 50 grupos creados por persona"));
    }
    let mut members = clean_members(&state, &a.user, req.members.as_deref().unwrap_or(&[]))?;
    if !members.contains(&a.user.id) {
        members.insert(0, a.user.id.clone());
    }
    let mut room = new_private_group(&state, name, req.icon.unwrap_or_default(), req.topic.unwrap_or_default(), members, Some(a.user.id.clone())).await?;
    if req.voice == Some(true) {
        room.voice = true;
        state.store.save_room(room.clone()).await?;
        state.hub.send_to_users(&state.room_audience(&room), &json!({ "type": "room.update", "room_id": room.id }));
    }
    Ok(Json(room_view(&room, &a.user.id)))
}

pub async fn new_private_group(state: &AppState, name: String, icon: String, topic: String, members: Vec<String>, owner: Option<String>) -> AppResult<Room> {
    let pos = state.store.rooms.iter().filter(|r| r.kind == RoomKind::Group).count() as i32;
    let room = Room {
        id: util::new_id(),
        kind: RoomKind::Group,
        name,
        icon: sanitize::plain(&icon, 8),
        topic: sanitize::plain(&topic, 120),
        members,
        owner,
        created_at: util::now_ms(),
        last_msg_at: util::now_ms(),
        last_preview: String::new(),
        seq: 0,
        reads: Default::default(),
        position: pos,
        e2ee: false,
        key_epoch: 0,
        rekey: false,
        private: true,
        voice: false,
        last_msg: None,
    };
    state.store.save_room(room.clone()).await?;
    state.hub.send_to_users(&state.room_audience(&room), &json!({ "type": "room.update", "room_id": room.id }));
    Ok(room)
}

/// Cambia los incluidos de un grupo (dueño o admin). Si alguien sale, la llave E2EE rota
/// para los que quedan: el excluido no podrá leer nada de lo que se escriba después.
pub async fn set_group_members(state: &AppState, by: &User, id: &str, list: &[String]) -> AppResult<Room> {
    let mut r = state.store.rooms.get(id).map(|r| r.clone()).ok_or(AppError::NotFound)?;
    if r.kind != RoomKind::Group {
        return Err(bad("solo grupos"));
    }
    let is_owner = r.owner.as_deref() == Some(&by.id);
    if by.role != Role::Admin && !(r.private && is_owner) {
        return Err(AppError::Forbidden("solo el creador del grupo o el admin".into()));
    }
    let before = state.room_audience(&r);
    let mut members = clean_members(state, by, list)?;
    if is_owner && r.private && !members.contains(&by.id) {
        members.insert(0, by.id.clone());
    }
    r.members = members;
    let after = state.room_audience(&r);
    let removed: Vec<String> = before.iter().filter(|u| !after.contains(u)).cloned().collect();
    if !removed.is_empty() && r.e2ee {
        r.rekey = true;
    }
    state.store.save_room(r.clone()).await?;
    if !removed.is_empty() {
        state.hub.send_to_users(&removed, &json!({ "type": "room.delete", "room_id": r.id }));
    }
    state.hub.send_to_users(&after, &json!({ "type": "room.update", "room_id": r.id }));
    state.hub.send_to_users(&after, &json!({ "type": "keys.update", "room_id": r.id }));
    Ok(r)
}

pub async fn update_group(State(state): State<AppState>, a: AuthUser, Path(id): Path<String>, Json(req): Json<GroupReq>) -> AppResult<Json<Value>> {
    let mut r = state.store.rooms.get(&id).map(|r| r.clone()).ok_or(AppError::NotFound)?;
    if !state.can_access(&r, &a.user.id) && a.user.role != Role::Admin {
        return Err(AppError::NotFound);
    }
    if let Some(m) = &req.members {
        r = set_group_members(&state, &a.user, &id, m).await?;
    }
    if req.name.is_some() || req.icon.is_some() || req.topic.is_some() {
        let can = a.user.role == Role::Admin || (r.private && r.owner.as_deref() == Some(&a.user.id));
        if !can {
            return Err(AppError::Forbidden("sin permiso".into()));
        }
        if let Some(n) = &req.name {
            let n = group_name(n);
            if !n.is_empty() {
                r.name = n;
            }
        }
        if let Some(i) = &req.icon {
            r.icon = sanitize::plain(i, 8);
        }
        if let Some(t) = &req.topic {
            r.topic = sanitize::plain(t, 120);
        }
        state.store.save_room(r.clone()).await?;
        state.hub.send_to_users(&state.room_audience(&r), &json!({ "type": "room.update", "room_id": r.id }));
    }
    Ok(Json(room_view(&r, &a.user.id)))
}

/// Salir de un grupo privado (la llave rota para los demás).
pub async fn leave_group(State(state): State<AppState>, a: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    let r = room_for(&state, &id, &a.user.id)?;
    if r.kind != RoomKind::Group || !r.private {
        return Err(bad("solo puedes salir de grupos privados"));
    }
    let rest: Vec<String> = r.members.iter().filter(|m| *m != &a.user.id).cloned().collect();
    let mut r2 = r.clone();
    r2.members = rest;
    if r2.e2ee {
        r2.rekey = true;
    }
    if r2.owner.as_deref() == Some(&a.user.id) {
        r2.owner = r2.members.first().cloned();
    }
    state.store.save_room(r2.clone()).await?;
    state.hub.send_to_user(&a.user.id, &json!({ "type": "room.delete", "room_id": r.id }));
    let aud = state.room_audience(&r2);
    state.hub.send_to_users(&aud, &json!({ "type": "room.update", "room_id": r.id }));
    state.hub.send_to_users(&aud, &json!({ "type": "keys.update", "room_id": r.id }));
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
pub struct SelfReq {
    pub name: String,
    #[serde(default)]
    pub icon: String,
    #[serde(default)]
    pub topic: String,
}

/// Chats privados temáticos "Yo a Yo".
pub async fn create_self(State(state): State<AppState>, a: AuthUser, Json(req): Json<SelfReq>) -> AppResult<Json<Value>> {
    let name = sanitize::plain(req.name.trim(), 40);
    if name.is_empty() {
        return Err(bad("nombre requerido"));
    }
    let n = state.store.rooms.iter().filter(|r| r.kind == RoomKind::SelfChat && r.owner.as_deref() == Some(&a.user.id)).count();
    if n >= 100 {
        return Err(bad("máximo 100 chats Yo a Yo"));
    }
    let room = Room {
        id: util::new_id(),
        kind: RoomKind::SelfChat,
        name,
        icon: sanitize::plain(if req.icon.is_empty() { "📝" } else { &req.icon }, 8),
        topic: sanitize::plain(&req.topic, 120),
        members: vec![a.user.id.clone()],
        owner: Some(a.user.id.clone()),
        created_at: util::now_ms(),
        last_msg_at: util::now_ms(),
        last_preview: String::new(),
        seq: 0,
        reads: Default::default(),
        position: 200,
        e2ee: false,
        key_epoch: 0,
        rekey: false,
        private: false,
        voice: false,
        last_msg: None,
    };
    state.store.save_room(room.clone()).await?;
    state.hub.send_to_user(&a.user.id, &json!({ "type": "room.update", "room_id": room.id }));
    Ok(Json(room_view(&room, &a.user.id)))
}

#[derive(Deserialize)]
pub struct EditRoom {
    pub name: Option<String>,
    pub icon: Option<String>,
    pub topic: Option<String>,
}

pub async fn edit_room(State(state): State<AppState>, a: AuthUser, Path(id): Path<String>, Json(req): Json<EditRoom>) -> AppResult<Json<Value>> {
    let mut r = room_for(&state, &id, &a.user.id)?;
    let can = match r.kind {
        RoomKind::SelfChat => r.owner.as_deref() == Some(&a.user.id),
        RoomKind::Group => a.user.role == Role::Admin || (r.private && r.owner.as_deref() == Some(&a.user.id)),
        RoomKind::Dm => false,
    };
    if !can {
        return Err(AppError::Forbidden("sin permiso".into()));
    }
    if let Some(n) = req.name {
        let n = sanitize::plain(n.trim(), 40);
        if !n.is_empty() {
            r.name = n;
        }
    }
    if let Some(i) = req.icon {
        r.icon = sanitize::plain(&i, 8);
    }
    if let Some(t) = req.topic {
        r.topic = sanitize::plain(&t, 120);
    }
    state.store.save_room(r.clone()).await?;
    state.hub.send_to_users(&state.room_audience(&r), &json!({ "type": "room.update", "room_id": r.id }));
    Ok(Json(room_view(&r, &a.user.id)))
}

pub async fn delete_self(State(state): State<AppState>, a: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    let r = room_for(&state, &id, &a.user.id)?;
    if r.kind != RoomKind::SelfChat || r.owner.as_deref() != Some(&a.user.id) {
        return Err(AppError::Forbidden("solo tus chats Yo a Yo".into()));
    }
    state.store.remove(ROOMS, &id).await?;
    state.store.rooms.remove(&id);
    state.hub.send_to_user(&a.user.id, &json!({ "type": "room.delete", "room_id": id }));
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
pub struct PageQ {
    pub before: Option<i64>,
    pub limit: Option<usize>,
}

pub async fn messages(State(state): State<AppState>, a: AuthUser, Path(id): Path<String>, Query(q): Query<PageQ>) -> AppResult<Json<Value>> {
    let r = room_for(&state, &id, &a.user.id)?;
    let limit = q.limit.unwrap_or(50).clamp(1, 100);
    let msgs = state.store.messages_page(&r.id, q.before, limit).await?;
    Ok(Json(json!({ "messages": msgs, "reads": r.reads, "has_more": msgs.len() >= limit })))
}

#[derive(Deserialize)]
pub struct SearchQ {
    pub q: String,
}

pub async fn search(State(state): State<AppState>, a: AuthUser, Path(id): Path<String>, Query(q): Query<SearchQ>) -> AppResult<Json<Value>> {
    let r = room_for(&state, &id, &a.user.id)?;
    let needle = q.q.trim().to_lowercase();
    if needle.len() < 2 {
        return Ok(Json(json!([])));
    }
    let hits: Vec<Message> = state
        .store
        .cached_messages(&r.id)
        .await?
        .into_iter()
        .filter(|m| !m.deleted && sanitize::strip_tags(&m.text).to_lowercase().contains(&needle))
        .rev()
        .take(50)
        .collect();
    Ok(Json(json!(hits)))
}

#[derive(Deserialize)]
pub struct SendReq {
    /// id elegido por el cliente (va firmado dentro del mensaje cifrado → anti-replay)
    pub id: Option<String>,
    #[serde(default)]
    pub text: String,
    pub reply_to: Option<String>,
    #[serde(default)]
    pub attachments: Vec<Attachment>,
    /// mensaje cifrado E2EE (texto, adjuntos y cita van dentro)
    pub enc: Option<Enc>,
    /// respuesta del Auto-Clon (generada y cifrada en el cliente del dueño)
    #[serde(default)]
    pub bot: bool,
}

/// Máximo de ciphertext por mensaje (texto + metadatos de adjuntos).
const MAX_MSG_CT: usize = 48 * 1024;

fn valid_msg_id(id: &str) -> bool {
    id.len() == 32 && id.chars().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
}

/// Publica un mensaje (usado por usuarios, el clon y los recordatorios).
#[allow(clippy::too_many_arguments)]
/// Lo que ve una app ANTERIOR al cifrado (v1.0) en lugar de una burbuja vacía. Las apps actuales
/// reemplazan siempre el texto por el contenido descifrado.
pub const OLD_CLIENT_TEXT: &str = "🔒 <i>Mensaje cifrado de extremo a extremo.</i> <b>Actualiza SquadCore</b> (📲 Apps) para leerlo.";

pub async fn post_message(
    state: &AppState,
    room: &Room,
    author_id: &str,
    html: String,
    reply_to: Option<ReplyRef>,
    attachments: Vec<Attachment>,
    bot: bool,
    card: Option<Value>,
    enc: Option<Enc>,
    id: Option<String>,
) -> AppResult<Message> {
    let msg_id = id.unwrap_or_else(util::new_id);
    let now = util::now_ms();
    // seq atómico sobre la entrada del DashMap
    let (seq, room_snapshot) = {
        let mut r = state.store.rooms.get_mut(&room.id).ok_or(AppError::NotFound)?;
        r.seq += 1;
        r.last_msg_at = now;
        let preview = if enc.is_some() {
            "🔒 Mensaje cifrado".to_string()
        } else if card.as_ref().is_some_and(|c| c["type"] == "raffle") {
            "🎟️ Rifa".to_string()
        } else if card.as_ref().is_some_and(|c| c["type"] == "raffle_result") {
            util::clamp_str(&sanitize::strip_tags(&html), 80)
        } else if card.as_ref().map(|c| c.get("enc").is_some()).unwrap_or(false) {
            "⏰ Recordatorio".to_string()
        } else if html.is_empty() && !attachments.is_empty() {
            "📎 imagen".to_string()
        } else {
            util::clamp_str(&sanitize::strip_tags(&html), 80)
        };
        let ghost = bot && state.store.users.get(author_id).map(|u| u.clone_ghost).unwrap_or(false);
        r.last_preview = if bot && !ghost { format!("🤖 {preview}") } else { preview };
        r.last_msg = enc.as_ref().map(|e| LastMsg { id: msg_id.clone(), author_id: author_id.to_string(), enc: e.clone(), bot });
        if !bot {
            let s = r.seq;
            r.reads.insert(author_id.to_string(), s);
        }
        (r.seq, r.clone())
    };
    let msg = Message {
        id: msg_id,
        room_id: room.id.clone(),
        author_id: author_id.to_string(),
        text: if enc.is_some() { OLD_CLIENT_TEXT.to_string() } else { html },
        reply_to,
        reactions: Default::default(),
        attachments,
        ts: now,
        seq,
        edited_at: None,
        deleted: false,
        bot,
        card,
        enc,
    };
    state.store.add_message(msg.clone()).await?;
    state.store.mark_dirty(ROOMS, &room.id);
    // 🏅 amistad: solo mensajes de personas (no tarjetas del sistema ni del gemelo)
    if !bot && msg.card.is_none() {
        crate::routes::bonds::on_message(state, &room_snapshot, author_id, now);
    }

    let audience = state.room_audience(&room_snapshot);
    state.hub.send_to_users(&audience, &json!({ "type": "message.new", "message": msg, "room": room_view_light(&room_snapshot) }));

    // Web Push a todos los dispositivos suscritos (el service worker no muestra nada si la app está
    // enfocada; si está en segundo plano, la app reemplaza esta notificación —mismo tag— por una con
    // el texto descifrado en el dispositivo, según el modo elegido)
    let (author_name, author_avatar) = state.store.users.get(author_id).map(|u| (u.display_name.clone(), u.avatar_url.clone().unwrap_or_default())).unwrap_or_default();
    let title = match room_snapshot.kind {
        RoomKind::Group => format!("{} en #{}", author_name, room_snapshot.name),
        RoomKind::SelfChat => format!("Yo a Yo · {}", room_snapshot.name),
        RoomKind::Dm => author_name.clone(),
    };
    for uid in audience.into_iter().filter(|u| u != author_id) {
        let prefs = state.store.users.get(&uid).map(|u| u.prefs.clone()).unwrap_or_default();
        let muted = prefs.get("muted").and_then(|m| m.as_array()).map(|a| a.iter().any(|x| x.as_str() == Some(room_snapshot.id.as_str()))).unwrap_or(false);
        if muted || prefs.get("notify").and_then(|v| v.as_str()) == Some("off") {
            continue;
        }
        // el servidor no conoce el texto (E2EE): nunca lleva contenido, solo quién y dónde
        let discreet = prefs.get("notify").and_then(|v| v.as_str()) == Some("discreet") || prefs["chat"][room_snapshot.id.as_str()]["hidePreview"].as_bool() == Some(true);
        let body = if msg.enc.is_some() || msg.card.is_some() {
            format!("🔒 Nuevo mensaje de {author_name}")
        } else if discreet {
            format!("Nuevo mensaje de {author_name}")
        } else {
            room_snapshot.last_preview.clone()
        };
        let state = state.clone();
        let payload = json!({ "title": title, "body": body, "tag": format!("room:{}", room_snapshot.id), "url": format!("/?room={}", room_snapshot.id), "room": room_snapshot.id, "icon": author_avatar, "kind": room_snapshot.kind });
        tokio::spawn(async move { state.push.notify(&state.store, &uid, &payload).await });
    }
    Ok(msg)
}

fn room_view_light(r: &Room) -> Value {
    json!({ "id": r.id, "seq": r.seq, "last_msg_at": r.last_msg_at, "last_preview": r.last_preview, "last_msg": r.last_msg })
}

pub async fn send(State(state): State<AppState>, a: AuthUser, Path(id): Path<String>, Json(req): Json<SendReq>) -> AppResult<Json<Value>> {
    let room = room_for(&state, &id, &a.user.id)?;
    if room.kind == RoomKind::Dm {
        // la matriz de conexiones manda: si el admin os desconectó, el DM queda en solo lectura
        let other = room.members.iter().find(|m| *m != &a.user.id).cloned().unwrap_or_default();
        if !state.dm_allowed(&a.user.id, &other) {
            return Err(AppError::Forbidden("ya no estás conectado con esta persona: el chat quedó en solo lectura".into()));
        }
    }
    if req.bot && !a.user.clone_enabled {
        return Err(AppError::Forbidden("activa tu Auto-Clon primero".into()));
    }
    let msg_id = match req.id {
        Some(i) if valid_msg_id(&i) => {
            if state.store.find_message(&room.id, &i).await?.is_some() {
                return Err(AppError::Conflict("id de mensaje repetido".into()));
            }
            Some(i)
        }
        Some(_) => return Err(bad("id de mensaje inválido")),
        None => None,
    };
    let reply_src = match &req.reply_to {
        Some(rid) => state.store.find_message(&room.id, rid).await?,
        None => None,
    };
    // E2EE: texto, adjuntos y extracto de la cita van dentro del ciphertext
    if let Some(enc) = req.enc {
        keys::valid_enc(&enc, MAX_MSG_CT)?;
        if !room.e2ee || enc.e > room.key_epoch {
            return Err(bad("época de llave desconocida: recarga las llaves"));
        }
        let Some(mid) = msg_id.clone() else {
            return Err(bad("los mensajes cifrados necesitan id"));
        };
        // la firma debe ser de tu identidad PUBLICADA (si no, nadie más podría verificar este mensaje)
        let ed = keys::current_ed(&state, &a.user.id).ok_or_else(keys::stale_keys)?;
        if !crate::sig::verify(&ed, &crate::sig::msg_signed(&room.id, &a.user.id, &mid, &enc), &enc.s) {
            return Err(keys::stale_keys());
        }

        if req.bot {
            // varios dispositivos del mismo dueño pueden intentar responder: solo vale la primera
            let target = req.reply_to.clone().unwrap_or_default();
            let dup = state.store.cached_messages(&room.id).await?.iter().any(|m| m.bot && m.author_id == a.user.id && m.reply_to.as_ref().map(|r| r.id == target).unwrap_or(false));
            if dup {
                return Err(AppError::Conflict("el clon ya respondió".into()));
            }
        }
        let reply = reply_src.map(|m| ReplyRef { id: m.id, author_id: m.author_id, excerpt: String::new() });
        let msg = post_message(&state, &room, &a.user.id, String::new(), reply, vec![], req.bot, None, Some(enc), msg_id).await?;
        return Ok(Json(json!(msg)));
    }
    if room.e2ee {
        return Err(bad("este chat está cifrado de extremo a extremo: actualiza SquadCore para escribir"));
    }
    if req.bot {
        return Err(bad("las respuestas del clon deben ir cifradas"));
    }
    let html = sanitize::rich(&req.text, 4000);
    let attachments: Vec<Attachment> = req
        .attachments
        .into_iter()
        .take(6)
        .filter_map(|mut at| {
            at.url = sanitize::safe_url(&at.url);
            at.kind = if at.kind == "gif" { "gif".into() } else { "image".into() };
            (!at.url.is_empty()).then_some(at)
        })
        .collect();
    if html.trim().is_empty() && attachments.is_empty() {
        return Err(bad("mensaje vacío"));
    }
    let reply = reply_src.map(|m| ReplyRef {
        id: m.id,
        author_id: m.author_id,
        excerpt: util::clamp_str(&sanitize::strip_tags(&m.text), 100),
    });
    let msg = post_message(&state, &room, &a.user.id, html, reply, attachments, false, None, None, msg_id).await?;
    Ok(Json(json!(msg)))
}

#[derive(Deserialize)]
pub struct EditReq {
    #[serde(default)]
    pub text: String,
    pub enc: Option<Enc>,
}

pub async fn edit_message(
    State(state): State<AppState>,
    a: AuthUser,
    Path((room_id, msg_id)): Path<(String, String)>,
    Json(req): Json<EditReq>,
) -> AppResult<Json<Value>> {
    let room = room_for(&state, &room_id, &a.user.id)?;
    let mut m = state.store.find_message(&room.id, &msg_id).await?.ok_or(AppError::NotFound)?;
    if m.author_id != a.user.id || m.bot || m.deleted {
        return Err(AppError::Forbidden("solo puedes editar tus mensajes".into()));
    }
    if let Some(enc) = req.enc {
        keys::valid_enc(&enc, MAX_MSG_CT)?;
        if enc.e > room.key_epoch {
            return Err(bad("época de llave desconocida"));
        }
        // la firma debe ser de tu identidad PUBLICADA (si no, nadie más podría verificar este mensaje)
        let ed = keys::current_ed(&state, &a.user.id).ok_or_else(keys::stale_keys)?;
        if !crate::sig::verify(&ed, &crate::sig::msg_signed(&room.id, &a.user.id, &m.id, &enc), &enc.s) {
            return Err(keys::stale_keys());
        }
        m.enc = Some(enc);
        m.text = OLD_CLIENT_TEXT.into();
    } else {
        if room.e2ee || m.enc.is_some() {
            return Err(bad("este chat está cifrado: actualiza SquadCore"));
        }
        let html = sanitize::rich(&req.text, 4000);
        if html.is_empty() {
            return Err(bad("mensaje vacío"));
        }
        m.text = html;
    }
    m.edited_at = Some(util::now_ms());
    state.store.update_message(&m).await?;
    state.hub.send_to_users(&state.room_audience(&room), &json!({ "type": "message.update", "message": m }));
    Ok(Json(json!(m)))
}

pub async fn delete_message(
    State(state): State<AppState>,
    a: AuthUser,
    Path((room_id, msg_id)): Path<(String, String)>,
) -> AppResult<Json<Value>> {
    let room = room_for(&state, &room_id, &a.user.id)?;
    let mut m = state.store.find_message(&room.id, &msg_id).await?.ok_or(AppError::NotFound)?;
    // el autor o el admin pueden borrar; los mensajes del clon los puede borrar su dueño
    if m.author_id != a.user.id && a.user.role != Role::Admin {
        return Err(AppError::Forbidden("sin permiso".into()));
    }
    m.deleted = true;
    m.text = String::new();
    m.enc = None;
    m.attachments.clear();
    m.card = None;
    state.store.update_message(&m).await?;
    state.hub.send_to_users(&state.room_audience(&room), &json!({ "type": "message.update", "message": m }));
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
pub struct ReactReq {
    pub emoji: String,
}

pub async fn react(
    State(state): State<AppState>,
    a: AuthUser,
    Path((room_id, msg_id)): Path<(String, String)>,
    Json(req): Json<ReactReq>,
) -> AppResult<Json<Value>> {
    let room = room_for(&state, &room_id, &a.user.id)?;
    let emoji: String = req.emoji.trim().chars().take(8).collect();
    if emoji.is_empty() || emoji.chars().any(|c| c.is_ascii_alphanumeric() || c == '<' || c == '>') {
        return Err(bad("emoji inválido"));
    }
    let mut m = state.store.find_message(&room.id, &msg_id).await?.ok_or(AppError::NotFound)?;
    if m.deleted {
        return Err(AppError::NotFound);
    }
    let list = m.reactions.entry(emoji.clone()).or_default();
    if let Some(pos) = list.iter().position(|u| *u == a.user.id) {
        list.remove(pos);
    } else {
        if m.reactions.len() > 20 {
            return Err(bad("demasiadas reacciones"));
        }
        m.reactions.entry(emoji.clone()).or_default().push(a.user.id.clone());
    }
    m.reactions.retain(|_, v| !v.is_empty());
    state.store.update_message(&m).await?;
    state.hub.send_to_users(&state.room_audience(&room), &json!({ "type": "message.update", "message": m }));
    Ok(Json(json!(m)))
}

pub async fn mark_read(State(state): State<AppState>, a: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    let room = room_for(&state, &id, &a.user.id)?;
    let seq = {
        let mut r = state.store.rooms.get_mut(&room.id).ok_or(AppError::NotFound)?;
        let s = r.seq;
        r.reads.insert(a.user.id.clone(), s);
        s
    };
    state.store.mark_dirty(ROOMS, &room.id);
    state.hub.send_to_users(
        &state.room_audience(&room),
        &json!({ "type": "read", "room": room.id, "user_id": a.user.id, "seq": seq }),
    );
    Ok(Json(json!({ "seq": seq })))
}
