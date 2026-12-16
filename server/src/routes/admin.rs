use crate::{
    auth::{self, AdminUser},
    error::{bad, AppError, AppResult},
    models::*,
    sanitize,
    state::AppState,
    store::INVITES,
    util,
};
use axum::{
    extract::{Path, State},
    Json,
};
use serde::Deserialize;
use serde_json::{json, Value};

pub async fn list_users(State(state): State<AppState>, _a: AdminUser) -> Json<Value> {
    let now = util::now_ms();
    let mut users: Vec<Value> = state
        .store
        .users
        .iter()
        .map(|u| {
            let sessions = state.store.sessions.iter().filter(|s| s.user_id == u.id && !s.revoked && s.expires_at > now).count();
            let pending_invite = state
                .store
                .invites
                .iter()
                .any(|i| i.user_id == u.id && i.used_at.is_none() && !i.revoked && i.expires_at > now);
            let mut v = serde_json::to_value(state.public_user(&u)).unwrap();
            v["active_sessions"] = json!(sessions);
            v["pending_invite"] = json!(pending_invite);
            v["admin_note"] = json!(u.admin_note);
            v["created_at"] = json!(u.created_at);
            v
        })
        .collect();
    users.sort_by_key(|v| v["created_at"].as_i64().unwrap_or(0));
    Json(json!(users))
}

pub async fn new_invite(state: &AppState, user_id: &str) -> AppResult<Value> {
    // invalidar invitaciones previas de este usuario
    let old: Vec<Invite> = state
        .store
        .invites
        .iter()
        .filter(|i| i.user_id == user_id && i.used_at.is_none() && !i.revoked)
        .map(|i| i.clone())
        .collect();
    for mut i in old {
        i.revoked = true;
        state.store.save_invite(i).await?;
    }
    let token = util::random_token(32);
    let now = util::now_ms();
    let inv = Invite {
        id: auth::sha1_hex(&token),
        user_id: user_id.to_string(),
        created_at: now,
        expires_at: now + state.cfg.invite_hours * 3_600_000,
        used_at: None,
        revoked: false,
    };
    state.store.save_invite(inv.clone()).await?;
    Ok(json!({
        "token": token,
        "url": format!("{}/invite/{}", state.cfg.public_url, token),
        "expires_at": inv.expires_at,
    }))
}

#[derive(Deserialize)]
pub struct CreateUser {
    pub display_name: String,
    #[serde(default)]
    pub note: String,
    /// "Visibilidad y conexiones" (se aplica al aceptar la invitación). Sin esto: abierto a todo el squad.
    #[serde(default)]
    pub links: Option<Links>,
}

/// Normaliza la matriz pedida: solo usuarios/grupos existentes, sin duplicados.
fn clean_links(state: &AppState, l: Links) -> Links {
    let mut dm: Vec<String> = vec![];
    for id in l.dm_with.into_iter().take(200) {
        if !dm.contains(&id) && state.store.users.get(&id).map(|u| u.status != UserStatus::Suspended).unwrap_or(false) {
            dm.push(id);
        }
    }
    let mut groups: Vec<String> = vec![];
    for id in l.groups.into_iter().take(100) {
        if !groups.contains(&id) && state.store.rooms.get(&id).map(|r| r.kind == RoomKind::Group).unwrap_or(false) {
            groups.push(id);
        }
    }
    let bridge = l.bridge_group.map(|n| sanitize::plain(n.trim(), 30)).filter(|n| !n.is_empty());
    Links { dm_with: dm, groups, restricted: l.restricted, bridge_group: bridge }
}

/// Crea una pre-cuenta + link de invitación de un solo uso.
pub async fn create_user(State(state): State<AppState>, _a: AdminUser, Json(req): Json<CreateUser>) -> AppResult<Json<Value>> {
    let name = sanitize::plain(req.display_name.trim(), 40);
    if name.is_empty() {
        return Err(bad("nombre requerido"));
    }
    let id = util::new_id();
    let user = User {
        id: id.clone(),
        handle: format!("pending_{}", &id[..8]),
        display_name: name,
        password_hash: None,
        role: Role::Member,
        status: UserStatus::Pending,
        friend_code: unique_code(&state),
        avatar_url: None,
        bio: String::new(),
        mood: String::new(),
        clone_enabled: false,
        friends: vec![],
        prefs: Value::Null,
        admin_note: sanitize::plain(&req.note, 200),
        created_at: util::now_ms(),
        last_seen: 0,
        auth_v: 1,
        keys: None,
        key_history: vec![],
        restricted: req.links.as_ref().map(|l| l.restricted).unwrap_or(false),
        pending_links: req.links.map(|l| clean_links(&state, l)),
        clone_ghost: false,
        presence: Default::default(),
        lock: None,
    };
    state.store.save_user(user.clone()).await?;
    let inv = new_invite(&state, &id).await?;
    Ok(Json(json!({ "user": state.public_user(&user), "invite": inv })))
}

pub fn unique_code(state: &AppState) -> String {
    loop {
        let c = util::friend_code();
        if !state.store.users.iter().any(|u| u.friend_code == c) {
            return c;
        }
    }
}

pub async fn reinvite(State(state): State<AppState>, _a: AdminUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    let u = state.store.users.get(&id).map(|u| u.clone()).ok_or(AppError::NotFound)?;
    if u.role == Role::Admin {
        return Err(bad("el admin no usa invitaciones"));
    }
    Ok(Json(new_invite(&state, &u.id).await?))
}

/// Resetear acceso: borra la contraseña, revoca todas las sesiones y emite un nuevo link.
pub async fn reset_access(State(state): State<AppState>, _a: AdminUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    let mut u = state.store.users.get(&id).map(|u| u.clone()).ok_or(AppError::NotFound)?;
    if u.role == Role::Admin {
        return Err(bad("no se puede resetear al admin desde aquí"));
    }
    u.password_hash = None;
    if u.status == UserStatus::Active {
        u.status = UserStatus::Pending;
    }
    state.store.save_user(u.clone()).await?;
    let n = auth::revoke_user_sessions(&state, &u.id, None).await?;
    state.hub.kick_user(&u.id);
    crate::routes::keys::rekey_groups(&state);
    let inv = new_invite(&state, &u.id).await?;
    Ok(Json(json!({ "revoked": n, "invite": inv })))
}

#[derive(Deserialize)]
pub struct EditUser {
    pub display_name: Option<String>,
    pub note: Option<String>,
    pub suspended: Option<bool>,
    /// descubrimiento restringido (solo sus conexiones)
    pub restricted: Option<bool>,
}

pub async fn edit_user(
    State(state): State<AppState>,
    AdminUser(admin): AdminUser,
    Path(id): Path<String>,
    Json(req): Json<EditUser>,
) -> AppResult<Json<Value>> {
    let mut u = state.store.users.get(&id).map(|u| u.clone()).ok_or(AppError::NotFound)?;
    if let Some(n) = req.display_name {
        let n = sanitize::plain(n.trim(), 40);
        if !n.is_empty() {
            u.display_name = n;
        }
    }
    if let Some(n) = req.note {
        u.admin_note = sanitize::plain(&n, 200);
    }
    let was_restricted = u.restricted;
    if let Some(r) = req.restricted {
        if u.role == Role::Admin && r {
            return Err(bad("el admin no puede ser restringido"));
        }
        u.restricted = r;
    }
    if let Some(s) = req.suspended {
        if u.id == admin.user.id {
            return Err(bad("no puedes suspenderte a ti mismo"));
        }
        if s {
            u.status = UserStatus::Suspended;
        } else if u.status == UserStatus::Suspended {
            u.status = if u.password_hash.is_some() { UserStatus::Active } else { UserStatus::Pending };
        }
    }
    state.store.save_user(u.clone()).await?;
    if u.status == UserStatus::Suspended {
        auth::revoke_user_sessions(&state, &u.id, None).await?;
        state.hub.kick_user(&u.id);
        // E2EE: el miembro suspendido no debe poder leer lo que se escriba a partir de ahora
        crate::routes::keys::rekey_groups(&state);
    }
    state.announce_user(&u);
    if was_restricted != u.restricted {
        // su visibilidad cambió: todos recargan usuarios/salas; los grupos públicos que deja rotan llave
        if u.restricted {
            crate::routes::keys::rekey_groups(&state);
        }
        state.hub.broadcast(&json!({ "type": "matrix.update" }));
    }
    Ok(Json(json!(state.public_user(&u))))
}

/// "🔗 Matriz de conexiones y grupos" del panel admin.
pub async fn matrix(State(state): State<AppState>, _a: AdminUser) -> Json<Value> {
    let users: Vec<Value> = state
        .store
        .users
        .iter()
        .filter(|u| u.status != UserStatus::Suspended)
        .map(|u| json!({ "id": u.id, "name": u.display_name, "handle": u.handle, "role": u.role, "status": u.status, "restricted": u.restricted, "friends": u.friends, "pending_links": u.pending_links }))
        .collect();
    let groups: Vec<Value> = state
        .store
        .rooms
        .iter()
        .filter(|r| r.kind == RoomKind::Group)
        .map(|r| json!({ "id": r.id, "name": r.name, "icon": r.icon, "private": r.private, "members": r.members, "owner": r.owner, "e2ee": r.e2ee }))
        .collect();
    Json(json!({ "users": users, "groups": groups }))
}

#[derive(Deserialize)]
pub struct ConnReq {
    pub a: String,
    pub b: String,
    pub on: bool,
}

/// Conecta/desconecta en vivo a dos usuarios (quién puede hablar con quién).
pub async fn set_connection(State(state): State<AppState>, _a: AdminUser, Json(req): Json<ConnReq>) -> AppResult<Json<Value>> {
    if req.a == req.b || !state.store.users.contains_key(&req.a) || !state.store.users.contains_key(&req.b) {
        return Err(bad("usuarios inválidos"));
    }
    if req.on {
        crate::routes::users::link_friends(&state, &req.a, &req.b).await?;
        let both_active = [&req.a, &req.b].iter().all(|id| state.store.users.get(*id).map(|u| u.status == UserStatus::Active).unwrap_or(false));
        if both_active {
            crate::routes::rooms::ensure_dm(&state, &req.a, &req.b).await?;
        }
    } else {
        crate::routes::users::unlink_friends(&state, &req.a, &req.b).await?;
    }
    for id in [&req.a, &req.b] {
        if let Some(u) = state.store.users.get(id).map(|u| u.clone()) {
            state.announce_user(&u);
        }
    }
    state.hub.send_to_users(&[req.a.clone(), req.b.clone()], &json!({ "type": "matrix.update" }));
    Ok(Json(json!({ "ok": true })))
}

/// Elimina por completo a un miembro (no admin): sesiones, invitaciones, muro, guestbook propio,
/// chats Yo a Yo y DMs en los que participa, solicitudes y vínculos de amistad.
pub async fn delete_user(State(state): State<AppState>, _a: AdminUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    use crate::store::*;
    let u = state.store.users.get(&id).map(|u| u.clone()).ok_or(AppError::NotFound)?;
    if u.role == Role::Admin {
        return Err(bad("no se puede eliminar al admin"));
    }
    auth::revoke_user_sessions(&state, &id, None).await?;
    state.hub.kick_user(&id);
    let st = &state.store;
    let sessions: Vec<String> = st.sessions.iter().filter(|s| s.user_id == id).map(|s| s.id.clone()).collect();
    for s in sessions {
        st.remove(SESSIONS, &s).await?;
        st.sessions.remove(&s);
    }
    let invites: Vec<String> = st.invites.iter().filter(|i| i.user_id == id).map(|i| i.id.clone()).collect();
    for i in invites {
        st.remove(INVITES, &i).await?;
        st.invites.remove(&i);
    }
    let rooms: Vec<String> = st
        .rooms
        .iter()
        .filter(|r| r.kind != RoomKind::Group && r.members.contains(&id))
        .map(|r| r.id.clone())
        .collect();
    for r in &rooms {
        st.remove(ROOMS, r).await?;
        st.rooms.remove(r);
        state.hub.broadcast(&json!({ "type": "room.delete", "room_id": r }));
    }
    let gb: Vec<String> = st.guestbook.iter().filter(|g| g.wall_owner == id || g.author_id == id).map(|g| g.id.clone()).collect();
    for g in gb {
        st.remove(GUESTBOOK, &g).await?;
        st.guestbook.remove(&g);
    }
    let frs: Vec<String> = st.friend_reqs.iter().filter(|f| f.from == id || f.to == id).map(|f| f.id.clone()).collect();
    for f in frs {
        st.remove(FRIEND_REQS, &f).await?;
        st.friend_reqs.remove(&f);
    }
    let reminders: Vec<String> = st.reminders.iter().filter(|r| r.owner_id == id || rooms.contains(&r.room_id)).map(|r| r.id.clone()).collect();
    for r in reminders {
        st.remove(REMINDERS, &r).await?;
        st.reminders.remove(&r);
    }
    let subs: Vec<String> = st.push_subs.iter().filter(|p| p.user_id == id).map(|p| p.id.clone()).collect();
    for p in subs {
        st.remove(PUSH_SUBS, &p).await?;
        st.push_subs.remove(&p);
    }
    let friends: Vec<String> = st.users.iter().filter(|x| x.friends.contains(&id)).map(|x| x.id.clone()).collect();
    for f in friends {
        if let Some(mut x) = st.users.get(&f).map(|x| x.clone()) {
            x.friends.retain(|y| *y != id);
            st.save_user(x).await?;
        }
    }
    st.remove(WALLS, &id).await?;
    st.walls.remove(&id);
    st.remove(CLONES, &id).await?;
    st.clones.remove(&id);
    st.remove(VAULTS, &id).await?;
    st.vaults.remove(&id);
    st.remove(THEMES, &id).await?;
    st.themes.remove(&id);
    // llaves de salas que ya no existen (DMs y Yo a Yo borrados) + quitar su llave envuelta del resto
    let key_docs: Vec<RoomKeys> = st.room_keys.iter().map(|k| k.clone()).collect();
    for mut k in key_docs {
        if !st.rooms.contains_key(&k.room_id) {
            st.remove(ROOMKEYS, &k.room_id).await?;
            st.room_keys.remove(&k.room_id);
        } else if k.epochs.values().any(|e| e.wrapped.contains_key(&id)) {
            for e in k.epochs.values_mut() {
                e.wrapped.remove(&id);
            }
            st.save_room_keys(k).await?;
        }
    }
    crate::routes::keys::rekey_groups(&state);
    st.remove(USERS, &id).await?;
    st.users.remove(&id);
    state.hub.broadcast(&json!({ "type": "user.delete", "user_id": id }));
    Ok(Json(json!({ "ok": true, "rooms_removed": rooms.len() })))
}

pub async fn revoke_sessions(State(state): State<AppState>, AdminUser(admin): AdminUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    if !state.store.users.contains_key(&id) {
        return Err(AppError::NotFound);
    }
    let except = if id == admin.user.id { Some(admin.session.id.as_str()) } else { None };
    let n = auth::revoke_user_sessions(&state, &id, except).await?;
    if except.is_none() {
        state.hub.kick_user(&id);
    }
    Ok(Json(json!({ "revoked": n })))
}

pub async fn list_invites(State(state): State<AppState>, _a: AdminUser) -> Json<Value> {
    let mut v: Vec<Value> = state
        .store
        .invites
        .iter()
        .map(|i| {
            let name = state.store.users.get(&i.user_id).map(|u| u.display_name.clone()).unwrap_or_default();
            json!({ "id": i.id, "user_id": i.user_id, "display_name": name, "created_at": i.created_at,
                    "expires_at": i.expires_at, "used_at": i.used_at, "revoked": i.revoked })
        })
        .collect();
    v.sort_by_key(|x| -x["created_at"].as_i64().unwrap_or(0));
    Json(json!(v))
}

pub async fn revoke_invite(State(state): State<AppState>, _a: AdminUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    let mut i = state.store.invites.get(&id).map(|i| i.clone()).ok_or(AppError::NotFound)?;
    i.revoked = true;
    state.store.persist(INVITES, &i.id, &i).await?;
    state.store.invites.insert(i.id.clone(), i);
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
pub struct NewRoom {
    pub name: String,
    #[serde(default)]
    pub icon: String,
    #[serde(default)]
    pub topic: String,
    /// grupo privado con incluidos explícitos (el resto no lo ve)
    #[serde(default)]
    pub private: bool,
    #[serde(default)]
    pub members: Vec<String>,
}

pub async fn create_group(State(state): State<AppState>, AdminUser(admin): AdminUser, Json(req): Json<NewRoom>) -> AppResult<Json<Value>> {
    let name = sanitize::plain(req.name.trim().trim_start_matches('#'), 30).to_lowercase().replace(' ', "-");
    if name.is_empty() {
        return Err(bad("nombre requerido"));
    }
    if req.private {
        // grupo puente: el admin puede crearlo SIN incluirse a sí mismo
        let members = crate::routes::rooms::clean_members(&state, &admin.user, &req.members)?;
        if members.len() < 2 {
            return Err(bad("un grupo privado necesita al menos 2 incluidos"));
        }
        let room = crate::routes::rooms::new_private_group(&state, name, req.icon, req.topic, members, None).await?;
        return Ok(Json(json!(room)));
    }
    let pos = state.store.rooms.iter().filter(|r| r.kind == RoomKind::Group).count() as i32;
    let room = Room {
        id: util::new_id(),
        kind: RoomKind::Group,
        name,
        icon: sanitize::plain(&req.icon, 8),
        topic: sanitize::plain(&req.topic, 120),
        members: vec![],
        owner: None,
        created_at: util::now_ms(),
        last_msg_at: 0,
        last_preview: String::new(),
        seq: 0,
        reads: Default::default(),
        position: pos,
        e2ee: false,
        key_epoch: 0,
        rekey: false,
        private: false,
        voice: false,
        last_msg: None,
    };
    state.store.save_room(room.clone()).await?;
    state.hub.broadcast(&json!({ "type": "room.update", "room_id": room.id }));
    Ok(Json(json!(room)))
}

pub async fn delete_group(State(state): State<AppState>, _a: AdminUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    let r = state.store.rooms.get(&id).map(|r| r.clone()).ok_or(AppError::NotFound)?;
    if r.kind != RoomKind::Group {
        return Err(bad("solo salas de grupo"));
    }
    let audience = state.room_audience(&r);
    state.store.remove(crate::store::ROOMS, &id).await?;
    state.store.rooms.remove(&id);
    state.hub.send_to_users(&audience, &json!({ "type": "room.delete", "room_id": id }));
    Ok(Json(json!({ "ok": true })))
}

pub async fn stats(State(state): State<AppState>, _a: AdminUser) -> Json<Value> {
    Json(json!({
        "backend": state.store.backend.name(),
        "users": state.store.users.len(),
        "rooms": state.store.rooms.len(),
        "online": state.hub.online_ids().len(),
        "sessions": state.store.sessions.iter().filter(|s| !s.revoked).count(),
        "reminders": state.store.reminders.len(),
        "push_subs": state.store.push_subs.len(),
        "cloudinary": state.cfg.cloudinary_enabled(),
    }))
}
