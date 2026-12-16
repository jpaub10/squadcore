use crate::{
    auth::AuthUser,
    error::{bad, AppError, AppResult},
    models::*,
    sanitize,
    state::AppState,
    store::FRIEND_REQS,
    util,
};
use axum::{
    extract::{Path, State},
    Json,
};
use serde::Deserialize;
use serde_json::{json, Value};

pub async fn list(State(state): State<AppState>, a: AuthUser) -> Json<Value> {
    // matriz de visibilidad: quien no está conectado contigo (o es restringido) no aparece
    let users: Vec<UserPublic> = state
        .store
        .users
        .iter()
        .filter(|u| u.status == UserStatus::Active && state.can_see(&a.user, u))
        .map(|u| if u.id == a.user.id { state.self_user(&u) } else { state.public_user(&u) })
        .collect();
    Json(json!(users))
}

#[derive(Deserialize)]
pub struct UpdateMe {
    pub display_name: Option<String>,
    pub bio: Option<String>,
    pub mood: Option<String>,
    pub avatar_url: Option<String>,
    pub clone_enabled: Option<bool>,
    pub clone_ghost: Option<bool>,
}

pub async fn update_me(State(state): State<AppState>, a: AuthUser, Json(req): Json<UpdateMe>) -> AppResult<Json<Value>> {
    let mut u = a.user;
    if let Some(v) = req.display_name {
        let v = sanitize::plain(v.trim(), 40);
        if v.is_empty() {
            return Err(bad("nombre vacío"));
        }
        u.display_name = v;
    }
    if let Some(v) = req.bio {
        u.bio = sanitize::plain(&v, 300);
    }
    if let Some(v) = req.mood {
        u.mood = sanitize::plain(&v, 80);
    }
    let mut old_avatar = None;
    if let Some(v) = req.avatar_url {
        let v = sanitize::safe_url(&v);
        let new = if v.is_empty() { None } else { Some(v) };
        if new != u.avatar_url {
            old_avatar = u.avatar_url.take();
        }
        u.avatar_url = new;
    }
    if let Some(v) = req.clone_enabled {
        u.clone_enabled = v;
    }
    if let Some(v) = req.clone_ghost {
        u.clone_ghost = v;
    }
    state.store.save_user(u.clone()).await?;
    state.announce_user(&u);
    if let Some(old) = old_avatar {
        crate::media_store::delete_if_owned(&state, &old, &u.id).await;
    }
    Ok(Json(json!(state.self_user(&u))))
}

/// Preferencias de interfaz (tema, burbujas, orden, archivados…) sincronizadas entre dispositivos.
pub async fn save_prefs(State(state): State<AppState>, a: AuthUser, Json(prefs): Json<Value>) -> AppResult<Json<Value>> {
    if !prefs.is_object() || prefs.to_string().len() > 32 * 1024 {
        return Err(bad("prefs inválidas (máx 32KB)"));
    }
    let mut u = a.user;
    u.prefs = prefs;
    state.store.save_user(u).await?;
    Ok(Json(json!({ "ok": true })))
}

/// Perfil del Auto-Clon cifrado con la llave personal del usuario (el servidor no puede leerlo).
pub async fn clone_get(State(state): State<AppState>, a: AuthUser) -> Json<Value> {
    Json(json!({ "enabled": a.user.clone_enabled, "blob": state.store.clones.get(&a.user.id).map(|c| c.clone()) }))
}

#[derive(Deserialize)]
pub struct CloneBlobReq {
    pub n: String,
    pub c: String,
}

pub async fn clone_put(State(state): State<AppState>, a: AuthUser, Json(req): Json<CloneBlobReq>) -> AppResult<Json<Value>> {
    if !util::b64_len_ok(&req.n, 12, 12) || !util::b64_len_ok(&req.c, 17, 300 * 1024) {
        return Err(bad("perfil del clon inválido (máx. 300 KB)"));
    }
    state.store.save_clone(CloneBlob { user_id: a.user.id.clone(), n: req.n, c: req.c, updated_at: util::now_ms() }).await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn clone_reset(State(state): State<AppState>, a: AuthUser) -> AppResult<Json<Value>> {
    state.store.clones.remove(&a.user.id);
    state.store.remove(crate::store::CLONES, &a.user.id).await?;
    Ok(Json(json!({ "ok": true })))
}

// ---------- tema personal (Custom CSS + JSON) ----------

pub async fn theme_get(State(state): State<AppState>, a: AuthUser) -> Json<Value> {
    let t = state.store.themes.get(&a.user.id).map(|t| t.clone()).unwrap_or_default();
    Json(json!({ "css": t.css, "json": t.json, "shared": t.shared, "has_backup": !t.backup_css.is_empty() || !t.backup_json.is_empty(), "updated_at": t.updated_at }))
}

#[derive(Deserialize)]
pub struct ThemeReq {
    #[serde(default)]
    pub css: String,
    #[serde(default)]
    pub json: String,
    #[serde(default)]
    pub shared: Option<bool>,
}

/// Valida CSS + JSON sin guardar (vista previa al importar el tema de un amigo).
pub async fn theme_validate(_a: AuthUser, Json(req): Json<ThemeReq>) -> AppResult<Json<Value>> {
    let css = crate::css::sanitize(&req.css).map_err(|e| bad(format!("CSS: {e}")))?;
    let json = crate::theme::validate(&req.json).map_err(|e| bad(format!("JSON: {e}")))?;
    Ok(Json(json!({ "css": css, "json": json })))
}

pub async fn theme_put(State(state): State<AppState>, a: AuthUser, Json(req): Json<ThemeReq>) -> AppResult<Json<Value>> {
    let css = crate::css::sanitize(&req.css).map_err(|e| bad(format!("CSS: {e}")))?;
    let json = crate::theme::validate(&req.json).map_err(|e| bad(format!("JSON: {e}")))?;
    if css.len() + json.len() > crate::css::MAX_CSS * 2 {
        return Err(bad("tema demasiado grande"));
    }
    let prev = state.store.themes.get(&a.user.id).map(|t| t.clone()).unwrap_or_default();
    let changed = prev.css != css || prev.json != json;
    let t = Theme {
        user_id: a.user.id.clone(),
        // la versión anterior queda como respaldo ("Restaurar respaldo")
        backup_css: if changed { prev.css.clone() } else { prev.backup_css.clone() },
        backup_json: if changed { prev.json.clone() } else { prev.backup_json.clone() },
        css,
        json,
        shared: req.shared.unwrap_or(prev.shared),
        updated_at: util::now_ms(),
    };
    state.store.save_theme(t.clone()).await?;
    Ok(Json(json!({ "css": t.css, "json": t.json, "shared": t.shared, "has_backup": !t.backup_css.is_empty() || !t.backup_json.is_empty() })))
}

pub async fn theme_restore(State(state): State<AppState>, a: AuthUser) -> AppResult<Json<Value>> {
    let mut t = state.store.themes.get(&a.user.id).map(|t| t.clone()).ok_or_else(|| bad("no hay respaldo"))?;
    std::mem::swap(&mut t.css, &mut t.backup_css);
    std::mem::swap(&mut t.json, &mut t.backup_json);
    t.updated_at = util::now_ms();
    state.store.save_theme(t.clone()).await?;
    Ok(Json(json!({ "css": t.css, "json": t.json, "shared": t.shared, "has_backup": true })))
}

/// Tema publicado por un amigo (solo si lo marcó como compartible).
pub async fn theme_of(State(state): State<AppState>, a: AuthUser, Path(uid): Path<String>) -> AppResult<Json<Value>> {
    if !state.store.users.get(&uid).map(|u| state.can_see(&a.user, &u)).unwrap_or(false) {
        return Err(AppError::NotFound);
    }
    let t = state.store.themes.get(&uid).map(|t| t.clone()).filter(|t| t.shared).ok_or(AppError::NotFound)?;
    let name = state.store.users.get(&uid).map(|u| u.display_name.clone()).unwrap_or_default();
    Ok(Json(json!({ "css": t.css, "json": t.json, "author": name })))
}

// ---------- amigos ----------

pub async fn friends(State(state): State<AppState>, a: AuthUser) -> Json<Value> {
    let me = &a.user.id;
    let incoming: Vec<Value> = state
        .store
        .friend_reqs
        .iter()
        .filter(|r| &r.to == me)
        .map(|r| json!({ "id": r.id, "from": r.from, "created_at": r.created_at, "intro": r.intro, "include_me": r.include_me, "intro_names": r.intro.iter().filter_map(|i| state.store.users.get(i).map(|u| u.display_name.clone())).collect::<Vec<_>>() }))
        .collect();
    let outgoing: Vec<Value> = state
        .store
        .friend_reqs
        .iter()
        .filter(|r| &r.from == me)
        .map(|r| json!({ "id": r.id, "to": r.to, "created_at": r.created_at }))
        .collect();
    Json(json!({ "friends": a.user.friends, "incoming": incoming, "outgoing": outgoing }))
}

/// Conecta a dos usuarios en la matriz (DM habilitado, se ven mutuamente).
pub async fn link_friends(state: &AppState, a: &str, b: &str) -> AppResult<()> {
    if a == b {
        return Ok(());
    }
    for (x, y) in [(a, b), (b, a)] {
        let mut u = state.store.users.get(x).map(|u| u.clone()).ok_or(AppError::NotFound)?;
        if !u.friends.iter().any(|f| f == y) {
            u.friends.push(y.to_string());
            state.store.save_user(u).await?;
        }
    }
    let ev = json!({ "type": "friends.update" });
    state.hub.send_to_users(&[a.to_string(), b.to_string()], &ev);
    Ok(())
}

/// Desconecta a dos usuarios.
pub async fn unlink_friends(state: &AppState, a: &str, b: &str) -> AppResult<()> {
    for (x, y) in [(a, b), (b, a)] {
        if let Some(mut u) = state.store.users.get(x).map(|u| u.clone()) {
            if u.friends.iter().any(|f| f == y) {
                u.friends.retain(|f| f != y);
                state.store.save_user(u).await?;
            }
        }
    }
    state.hub.send_to_users(&[a.to_string(), b.to_string()], &json!({ "type": "friends.update" }));
    Ok(())
}

/// Aplica las conexiones elegidas al invitar (al aceptar la invitación).
pub async fn apply_links(state: &AppState, uid: &str, links: &Links) -> AppResult<()> {
    for other in &links.dm_with {
        let ok = state.store.users.get(other).map(|u| u.status != UserStatus::Suspended).unwrap_or(false);
        if ok && other != uid {
            link_friends(state, uid, other).await?;
            if state.store.users.get(other).map(|u| u.status == UserStatus::Active).unwrap_or(false) {
                crate::routes::rooms::ensure_dm(state, uid, other).await?;
            }
        }
    }
    for gid in &links.groups {
        let Some(mut r) = state.store.rooms.get(gid).map(|r| r.clone()) else { continue };
        if r.kind == RoomKind::Group && !r.members.iter().any(|m| m == uid) {
            r.members.push(uid.to_string());
            if r.e2ee {
                // los sobres de las épocas existentes se le comparten automáticamente (heal)
                state.hub.send_to_users(&state.room_audience(&r), &json!({ "type": "keys.update", "room_id": r.id }));
            }
            state.store.save_room(r.clone()).await?;
            state.hub.send_to_users(&state.room_audience(&r), &json!({ "type": "room.update", "room_id": r.id }));
        }
    }
    if let Some(name) = links.bridge_group.as_deref().map(str::trim).filter(|n| !n.is_empty()) {
        let mut members = vec![uid.to_string()];
        members.extend(links.dm_with.iter().filter(|m| state.store.users.contains_key(*m)).cloned());
        let n = sanitize::plain(name.trim_start_matches('#'), 30).to_lowercase().replace(' ', "-");
        crate::routes::rooms::new_private_group(state, n, "🌉".into(), String::new(), members, None).await?;
    }
    Ok(())
}

#[derive(Deserialize)]
pub struct FriendReq {
    pub code: String,
    /// "Visibilidad y conexiones": amigos míos a los que también conecto con esta persona
    #[serde(default)]
    pub intro: Vec<String>,
    /// false = solo la presento a mis socios, yo no quedo conectado
    #[serde(default = "yes")]
    pub include_me: bool,
}

fn yes() -> bool {
    true
}

pub async fn request_friend(State(state): State<AppState>, a: AuthUser, Json(req): Json<FriendReq>) -> AppResult<Json<Value>> {
    let mut code = req.code.trim().to_uppercase().replace(' ', "");
    if !code.starts_with("SC#") {
        code = format!("SC#{}", code.trim_start_matches('#'));
    }
    let target = state
        .store
        .users
        .iter()
        .find(|u| u.friend_code == code && u.status == UserStatus::Active)
        .map(|u| u.clone())
        .ok_or_else(|| bad("no existe un usuario activo con ese código"))?;
    // descubrimiento restringido: ni buscan ni se les encuentra por SC# (mismo error: no filtrar existencia)
    if (a.user.restricted || target.restricted) && a.user.role != Role::Admin {
        return Err(bad("no existe un usuario activo con ese código"));
    }
    if target.id == a.user.id {
        return Err(bad("ese es tu propio código 😅"));
    }
    let intro: Vec<String> = req.intro.iter().filter(|f| a.user.friends.contains(f) && *f != &target.id).take(50).cloned().collect();
    if !req.include_me && intro.is_empty() {
        return Err(bad("elige al menos un socio al que presentar a esta persona"));
    }
    if a.user.friends.contains(&target.id) && intro.is_empty() {
        return Ok(Json(json!({ "status": "already_friends" })));
    }
    // si ya hay una solicitud inversa (simple), aceptarla automáticamente
    let reverse = state.store.friend_reqs.iter().find(|r| r.from == target.id && r.to == a.user.id && r.include_me && req.include_me && intro.is_empty()).map(|r| r.id.clone());
    if let Some(rid) = reverse {
        state.store.friend_reqs.remove(&rid);
        state.store.remove(FRIEND_REQS, &rid).await?;
        link_friends(&state, &a.user.id, &target.id).await?;
        return Ok(Json(json!({ "status": "accepted" })));
    }
    if state.store.friend_reqs.iter().any(|r| r.from == a.user.id && r.to == target.id) {
        return Ok(Json(json!({ "status": "pending" })));
    }
    let fr = FriendRequest { id: util::new_id(), from: a.user.id.clone(), to: target.id.clone(), created_at: util::now_ms(), intro: intro.clone(), include_me: req.include_me };
    state.store.persist(FRIEND_REQS, &fr.id, &fr).await?;
    state.store.friend_reqs.insert(fr.id.clone(), fr.clone());
    state.hub.send_to_user(&target.id, &json!({ "type": "friends.update", "request_from": a.user.id }));
    state
        .push
        .notify(
            &state.store,
            &target.id,
            &json!({ "title": "SquadCore", "body": if req.include_me { format!("{} quiere conectar contigo", a.user.display_name) } else { format!("{} te quiere presentar a sus socios", a.user.display_name) }, "url": "/?panel=friends", "tag": "friends" }),
        )
        .await;
    Ok(Json(json!({ "status": "sent", "to": state.public_user(&target) })))
}

#[derive(Deserialize)]
pub struct Respond {
    pub accept: bool,
}

pub async fn respond_friend(
    State(state): State<AppState>,
    a: AuthUser,
    Path(id): Path<String>,
    Json(req): Json<Respond>,
) -> AppResult<Json<Value>> {
    let r = state.store.friend_reqs.get(&id).map(|r| r.clone()).ok_or(AppError::NotFound)?;
    // anti-IDOR: solo el destinatario responde; el emisor solo puede cancelar
    if r.to != a.user.id && !(r.from == a.user.id && !req.accept) {
        return Err(AppError::Forbidden("no es tu solicitud".into()));
    }
    state.store.friend_reqs.remove(&id);
    state.store.remove(FRIEND_REQS, &id).await?;
    if req.accept {
        if r.include_me {
            link_friends(&state, &r.from, &r.to).await?;
        }
        // presentación: conectar también con los socios elegidos (que sigan siendo amigos del emisor)
        let from_friends = state.store.users.get(&r.from).map(|u| u.friends.clone()).unwrap_or_default();
        for s in r.intro.iter().filter(|s| from_friends.contains(s)) {
            link_friends(&state, &r.to, s).await?;
        }
        state.hub.send_to_users(&[r.from.clone(), r.to.clone()], &json!({ "type": "friends.update" }));
    } else {
        state.hub.send_to_users(&[r.from.clone(), r.to.clone()], &json!({ "type": "friends.update" }));
    }
    Ok(Json(json!({ "ok": true })))
}

pub async fn remove_friend(State(state): State<AppState>, a: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    unlink_friends(&state, &a.user.id, &id).await?;
    Ok(Json(json!({ "ok": true })))
}

// ---------------- 🟢 estado y actividad (estilo Discord) ----------------

const PRESENCE_KINDS: [&str; 4] = ["online", "idle", "dnd", "invisible"];

/// PUT /api/me/presence — estado elegido: tipo + nombre/emoji/color propios + mensaje.
pub async fn put_presence(State(state): State<AppState>, a: AuthUser, Json(req): Json<crate::models::Presence>) -> AppResult<Json<Value>> {
    if !PRESENCE_KINDS.contains(&req.kind.as_str()) {
        return Err(bad("tipo de estado inválido"));
    }
    let color = req.color.trim();
    let color_ok = color.is_empty() || (color.len() == 7 && color.starts_with('#') && color[1..].bytes().all(|b| b.is_ascii_hexdigit()));
    let p = crate::models::Presence {
        kind: req.kind.clone(),
        label: sanitize::plain(req.label.trim(), 32),
        emoji: sanitize::plain(req.emoji.trim(), 16),
        color: if color_ok { color.to_string() } else { String::new() },
        text: sanitize::plain(req.text.trim(), 120),
    };
    let mut u = a.user;
    let was_invisible = u.presence.invisible();
    if u.presence == p {
        return Ok(Json(json!({ "ok": true })));
    }
    u.presence = p;
    state.store.save_user(u.clone()).await?;
    // entrar/salir de "invisible": a los demás les apareces desconectado / conectado
    let online = state.hub.is_online(&u.id);
    if online && was_invisible != u.presence.invisible() {
        let now = util::now_ms();
        state.hub.send_to_users(&state.user_audience(&u.id), &json!({ "type": "presence", "user_id": u.id, "online": !u.presence.invisible(), "last_seen": now }));
    }
    state.announce_user(&u);
    Ok(Json(json!({ "ok": true })))
}

/// PUT /api/me/activity — {kind: "game"|"music"|"custom", name, details?, since?} o null para borrarla.
pub async fn put_activity(State(state): State<AppState>, a: AuthUser, Json(req): Json<Value>) -> AppResult<Json<Value>> {
    let uid = a.user.id.clone();
    let act = if req.is_null() || req["kind"].is_null() {
        None
    } else {
        let kind = req["kind"].as_str().unwrap_or_default();
        if !["game", "music", "custom"].contains(&kind) {
            return Err(bad("actividad inválida"));
        }
        let name = sanitize::plain(req["name"].as_str().unwrap_or_default().trim(), 80);
        if name.is_empty() {
            return Err(bad("falta el nombre"));
        }
        let since = req["since"].as_i64().filter(|s| *s > 0 && *s <= util::now_ms()).unwrap_or_else(util::now_ms);
        Some(json!({
            "kind": kind,
            "name": name,
            "details": sanitize::plain(req["details"].as_str().unwrap_or_default().trim(), 120),
            "since": since,
            "source": sanitize::plain(req["source"].as_str().unwrap_or_default(), 20),
        }))
    };
    let same = state.hub.activities.get(&uid).map(|v| Some(v.clone()) == act).unwrap_or(act.is_none());
    if same {
        return Ok(Json(json!({ "ok": true })));
    }
    match &act {
        Some(v) => {
            state.hub.activities.insert(uid.clone(), v.clone());
        }
        None => {
            state.hub.activities.remove(&uid);
        }
    }
    if !a.user.presence.invisible() {
        state.hub.send_to_users(&state.user_audience(&uid), &json!({ "type": "activity", "user_id": uid, "activity": act }));
    }
    Ok(Json(json!({ "ok": true })))
}

/// PUT /api/me/lock — crea o cambia la llave de "mensajes con clave".
/// {pub_key: base64 X25519 (32 B), vault: base64 de la privada cifrada}
pub async fn put_lock(State(state): State<AppState>, a: AuthUser, Json(req): Json<crate::models::LockKey>) -> AppResult<Json<Value>> {
    use base64::{engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD}, Engine};
    // el cliente usa base64url sin relleno; se acepta también el estándar
    let dec = |s: &str| URL_SAFE_NO_PAD.decode(s.trim().trim_end_matches('=')).or_else(|_| STANDARD.decode(s.trim()));
    let pk = dec(&req.pub_key).map_err(|_| bad("llave inválida"))?;
    let vault = dec(&req.vault).map_err(|_| bad("bóveda inválida"))?;
    if pk.len() != 32 || vault.len() < 40 || vault.len() > 512 {
        return Err(bad("llave inválida"));
    }
    let mut u = a.user;
    u.lock = Some(crate::models::LockKey { pub_key: req.pub_key.trim().to_string(), vault: req.vault.trim().to_string(), at: util::now_ms() });
    state.store.save_user(u.clone()).await?;
    state.announce_user(&u);
    Ok(Json(json!({ "ok": true })))
}
