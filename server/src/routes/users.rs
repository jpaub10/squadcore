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

pub async fn list(State(state): State<AppState>, _a: AuthUser) -> Json<Value> {
    let users: Vec<UserPublic> = state
        .store
        .users
        .iter()
        .filter(|u| u.status == UserStatus::Active)
        .map(|u| state.public_user(&u))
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
    if let Some(v) = req.avatar_url {
        let v = sanitize::safe_url(&v);
        u.avatar_url = if v.is_empty() { None } else { Some(v) };
    }
    if let Some(v) = req.clone_enabled {
        u.clone_enabled = v;
    }
    state.store.save_user(u.clone()).await?;
    let p = state.public_user(&u);
    state.hub.broadcast(&json!({ "type": "user.update", "user": p }));
    Ok(Json(json!(p)))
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
pub async fn theme_of(State(state): State<AppState>, _a: AuthUser, Path(uid): Path<String>) -> AppResult<Json<Value>> {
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
        .map(|r| json!({ "id": r.id, "from": r.from, "created_at": r.created_at }))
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

async fn link_friends(state: &AppState, a: &str, b: &str) -> AppResult<()> {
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

#[derive(Deserialize)]
pub struct FriendReq {
    pub code: String,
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
    if target.id == a.user.id {
        return Err(bad("ese es tu propio código 😅"));
    }
    if a.user.friends.contains(&target.id) {
        return Ok(Json(json!({ "status": "already_friends" })));
    }
    // si ya hay una solicitud inversa, aceptarla automáticamente
    let reverse = state.store.friend_reqs.iter().find(|r| r.from == target.id && r.to == a.user.id).map(|r| r.id.clone());
    if let Some(rid) = reverse {
        state.store.friend_reqs.remove(&rid);
        state.store.remove(FRIEND_REQS, &rid).await?;
        link_friends(&state, &a.user.id, &target.id).await?;
        return Ok(Json(json!({ "status": "accepted" })));
    }
    if state.store.friend_reqs.iter().any(|r| r.from == a.user.id && r.to == target.id) {
        return Ok(Json(json!({ "status": "pending" })));
    }
    let fr = FriendRequest { id: util::new_id(), from: a.user.id.clone(), to: target.id.clone(), created_at: util::now_ms() };
    state.store.persist(FRIEND_REQS, &fr.id, &fr).await?;
    state.store.friend_reqs.insert(fr.id.clone(), fr.clone());
    state.hub.send_to_user(&target.id, &json!({ "type": "friends.update", "request_from": a.user.id }));
    state
        .push
        .notify(&state.store, &target.id, &json!({ "title": "SquadCore", "body": format!("{} quiere ser tu amigo", a.user.display_name), "url": "/?panel=friends" }))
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
        link_friends(&state, &r.from, &r.to).await?;
    } else {
        state.hub.send_to_users(&[r.from.clone(), r.to.clone()], &json!({ "type": "friends.update" }));
    }
    Ok(Json(json!({ "ok": true })))
}

pub async fn remove_friend(State(state): State<AppState>, a: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    for (x, y) in [(a.user.id.as_str(), id.as_str()), (id.as_str(), a.user.id.as_str())] {
        if let Some(mut u) = state.store.users.get(x).map(|u| u.clone()) {
            u.friends.retain(|f| f != y);
            state.store.save_user(u).await?;
        }
    }
    state.hub.send_to_users(&[a.user.id.clone(), id], &json!({ "type": "friends.update" }));
    Ok(Json(json!({ "ok": true })))
}
