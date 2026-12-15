use crate::{
    auth::{self, AuthUser},
    error::{bad, AppError, AppResult},
    models::*,
    sanitize,
    state::AppState,
    util,
};
use axum::{
    extract::{Path, State},
    http::{header, HeaderMap},
    response::{IntoResponse, Response},
    Json,
};
use serde::Deserialize;
use serde_json::json;

#[derive(Deserialize)]
pub struct LoginReq {
    pub username: String,
    pub password: String,
}

fn ua(h: &HeaderMap) -> String {
    h.get(header::USER_AGENT).and_then(|v| v.to_str().ok()).unwrap_or("").to_string()
}

fn login_response(state: &AppState, token: String, user: &User) -> Response {
    let mut res = Json(json!({ "token": token, "user": state.public_user(user), "role": user.role })).into_response();
    res.headers_mut()
        .insert(header::SET_COOKIE, auth::session_cookie(state, &token, state.cfg.session_days * 86_400));
    res
}

pub async fn login(State(state): State<AppState>, headers: HeaderMap, Json(req): Json<LoginReq>) -> AppResult<Response> {
    let handle = req.username.trim().to_lowercase();
    let user = state.store.users.iter().find(|u| u.handle == handle).map(|u| u.clone());
    let Some(user) = user else {
        auth::dummy_verify(&req.password);
        return Err(AppError::Forbidden("usuario o contraseña incorrectos".into()));
    };
    let ok = user.password_hash.as_deref().map(|h| auth::verify_password(&req.password, h)).unwrap_or(false);
    if !ok {
        return Err(AppError::Forbidden("usuario o contraseña incorrectos".into()));
    }
    if user.status == UserStatus::Suspended {
        return Err(AppError::Forbidden("cuenta suspendida".into()));
    }
    if user.status != UserStatus::Active {
        return Err(AppError::Forbidden("cuenta sin activar".into()));
    }
    let (token, _) = auth::issue_session(&state, &user, &ua(&headers)).await?;
    Ok(login_response(&state, token, &user))
}

pub async fn logout(State(state): State<AppState>, a: AuthUser) -> AppResult<Response> {
    let mut s = a.session.clone();
    s.revoked = true;
    state.store.save_session(s).await?;
    let mut res = Json(json!({ "ok": true })).into_response();
    res.headers_mut().insert(header::SET_COOKIE, auth::session_cookie(&state, "", 0));
    Ok(res)
}

pub async fn me(State(state): State<AppState>, a: AuthUser) -> Json<serde_json::Value> {
    Json(json!({
        "user": state.public_user(&a.user),
        "role": a.user.role,
        "prefs": a.user.prefs,
        "session_id": a.session.id,
        "vapid_public": state.push.public_b64,
    }))
}

pub async fn my_sessions(State(state): State<AppState>, a: AuthUser) -> Json<serde_json::Value> {
    let mut list: Vec<_> = state
        .store
        .sessions
        .iter()
        .filter(|s| s.user_id == a.user.id && !s.revoked && s.expires_at > util::now_ms())
        .map(|s| json!({ "id": s.id, "user_agent": s.user_agent, "created_at": s.created_at, "last_used": s.last_used, "current": s.id == a.session.id }))
        .collect();
    list.sort_by_key(|v| -v["last_used"].as_i64().unwrap_or(0));
    Json(json!(list))
}

pub async fn logout_others(State(state): State<AppState>, a: AuthUser) -> AppResult<Json<serde_json::Value>> {
    let n = auth::revoke_user_sessions(&state, &a.user.id, Some(&a.session.id)).await?;
    Ok(Json(json!({ "revoked": n })))
}

fn find_invite(state: &AppState, token: &str) -> AppResult<(Invite, User)> {
    let id = auth::sha1_hex(token);
    let inv = state.store.invites.get(&id).map(|i| i.clone()).ok_or(AppError::NotFound)?;
    if inv.used_at.is_some() || inv.revoked || inv.expires_at < util::now_ms() {
        return Err(AppError::Forbidden("invitación usada, revocada o expirada".into()));
    }
    let user = state.store.users.get(&inv.user_id).map(|u| u.clone()).ok_or(AppError::NotFound)?;
    if user.status == UserStatus::Suspended {
        return Err(AppError::Forbidden("cuenta suspendida".into()));
    }
    Ok((inv, user))
}

pub async fn invite_info(State(state): State<AppState>, Path(token): Path<String>) -> AppResult<Json<serde_json::Value>> {
    let (inv, user) = find_invite(&state, &token)?;
    Ok(Json(json!({
        "display_name": user.display_name,
        "suggested_handle": if user.handle.starts_with("pending_") { String::new() } else { user.handle.clone() },
        "expires_at": inv.expires_at,
        "reset": !user.handle.starts_with("pending_"),
    })))
}

#[derive(Deserialize)]
pub struct AcceptReq {
    pub handle: String,
    pub password: String,
    #[serde(default)]
    pub display_name: String,
    #[serde(default)]
    pub bio: String,
}

pub async fn invite_accept(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(token): Path<String>,
    Json(req): Json<AcceptReq>,
) -> AppResult<Response> {
    let (mut inv, mut user) = find_invite(&state, &token)?;
    let handle = req.handle.trim().to_lowercase();
    if !util::valid_handle(&handle) {
        return Err(bad("handle: 3-20 caracteres (letras, números, _ y .)"));
    }
    if state.store.users.iter().any(|u| u.handle == handle && u.id != user.id) {
        return Err(AppError::Conflict("ese handle ya está en uso".into()));
    }
    auth::validate_password(&req.password)?;
    // invalidar el token ANTES de cualquier otra cosa (un solo uso)
    inv.used_at = Some(util::now_ms());
    state.store.save_invite(inv).await?;

    user.handle = handle;
    user.password_hash = Some(auth::hash_password(&req.password)?);
    if !req.display_name.trim().is_empty() {
        user.display_name = sanitize::plain(req.display_name.trim(), 40);
    }
    if !req.bio.trim().is_empty() {
        user.bio = sanitize::plain(req.bio.trim(), 300);
    }
    user.status = UserStatus::Active;
    state.store.save_user(user.clone()).await?;
    crate::routes::walls::ensure_wall(&state, &user.id).await?;
    state.hub.broadcast(&json!({ "type": "user.update", "user": state.public_user(&user) }));
    let (token, _) = auth::issue_session(&state, &user, &ua(&headers)).await?;
    Ok(login_response(&state, token, &user))
}

#[derive(Deserialize)]
pub struct ChangePw {
    pub current: String,
    pub new_password: String,
}

pub async fn change_password(State(state): State<AppState>, a: AuthUser, Json(req): Json<ChangePw>) -> AppResult<Json<serde_json::Value>> {
    let ok = a.user.password_hash.as_deref().map(|h| auth::verify_password(&req.current, h)).unwrap_or(false);
    if !ok {
        return Err(AppError::Forbidden("contraseña actual incorrecta".into()));
    }
    auth::validate_password(&req.new_password)?;
    let mut u = a.user.clone();
    u.password_hash = Some(auth::hash_password(&req.new_password)?);
    state.store.save_user(u).await?;
    let n = auth::revoke_user_sessions(&state, &a.user.id, Some(&a.session.id)).await?;
    Ok(Json(json!({ "ok": true, "revoked_other_sessions": n })))
}
