use crate::{
    auth::AuthUser,
    clone_ai,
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

pub async fn clone_stats(State(state): State<AppState>, a: AuthUser) -> Json<Value> {
    let p = state.store.clones.get(&a.user.id).map(|p| p.clone()).unwrap_or_default();
    let mut top: Vec<(&String, &u32)> = p.words.iter().filter(|(w, _)| w.chars().count() > 3).collect();
    top.sort_by(|x, y| y.1.cmp(x.1));
    Json(json!({
        "enabled": a.user.clone_enabled,
        "messages_learned": p.msg_count,
        "avg_words": if p.msg_count > 0 { p.total_words as f64 / p.msg_count as f64 } else { 0.0 },
        "fillers": clone_ai::fillers(&p),
        "emojis": clone_ai::top_emojis(&p, 8),
        "top_words": top.into_iter().take(12).map(|(w, _)| w.clone()).collect::<Vec<_>>(),
        "lowercase_ratio": p.lowercase_ratio,
        "ready": p.msg_count >= 8,
    }))
}

#[derive(Deserialize)]
pub struct ClonePreview {
    pub text: String,
}

pub async fn clone_preview(State(state): State<AppState>, a: AuthUser, Json(req): Json<ClonePreview>) -> Json<Value> {
    let p = state.store.clones.get(&a.user.id).map(|p| p.clone()).unwrap_or_default();
    let ctx = sanitize::plain(&req.text, 300);
    Json(json!({ "reply": clone_ai::generate(&p, &ctx, "") }))
}

pub async fn clone_reset(State(state): State<AppState>, a: AuthUser) -> AppResult<Json<Value>> {
    state.store.clones.remove(&a.user.id);
    state.store.remove(crate::store::CLONES, &a.user.id).await?;
    Ok(Json(json!({ "ok": true })))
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
