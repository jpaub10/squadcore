use crate::{
    auth::{self, AuthUser},
    error::{bad, AppResult},
    media,
    models::PushSub,
    state::AppState,
    store::PUSH_SUBS,
    util,
};
use axum::{
    extract::{Multipart, Query, State},
    Json,
};
use serde::Deserialize;
use serde_json::{json, Value};

pub async fn health(State(state): State<AppState>) -> Json<Value> {
    Json(json!({
        "ok": true,
        "service": "squadcore",
        "version": env!("CARGO_PKG_VERSION"),
        "backend": state.store.backend.name(),
        "ts": util::now_ms(),
    }))
}

#[derive(Deserialize)]
pub struct UploadQ {
    #[serde(default)]
    pub purpose: String,
}

pub async fn upload(State(state): State<AppState>, a: AuthUser, Query(q): Query<UploadQ>, mut mp: Multipart) -> AppResult<Json<Value>> {
    while let Some(field) = mp.next_field().await.map_err(|e| bad(e.to_string()))? {
        if field.name() == Some("file") {
            let bytes = field.bytes().await.map_err(|e| bad(e.to_string()))?;
            let at = media::upload(&state, bytes.to_vec(), &q.purpose, &a.user.id).await?;
            return Ok(Json(json!(at)));
        }
    }
    Err(bad("falta el campo 'file'"))
}

/// Adjunto cifrado E2EE (multipart 'file' = "SCE1" + nonce + ciphertext).
pub async fn upload_encrypted(State(state): State<AppState>, _a: AuthUser, mut mp: Multipart) -> AppResult<Json<Value>> {
    while let Some(field) = mp.next_field().await.map_err(|e| bad(e.to_string()))? {
        if field.name() == Some("file") {
            let bytes = field.bytes().await.map_err(|e| bad(e.to_string()))?;
            let url = media::upload_encrypted(&state, bytes.to_vec()).await?;
            return Ok(Json(json!({ "url": url })));
        }
    }
    Err(bad("falta el campo 'file'"))
}

pub async fn vapid(State(state): State<AppState>) -> Json<Value> {
    Json(json!({ "public_key": state.push.public_b64 }))
}

#[derive(Deserialize)]
pub struct SubKeys {
    pub p256dh: String,
    pub auth: String,
}
#[derive(Deserialize)]
pub struct SubReq {
    pub endpoint: String,
    pub keys: SubKeys,
}

pub async fn subscribe(State(state): State<AppState>, a: AuthUser, Json(req): Json<SubReq>) -> AppResult<Json<Value>> {
    if !req.endpoint.starts_with("https://") || req.endpoint.len() > 1000 || req.keys.p256dh.len() > 200 || req.keys.auth.len() > 100 {
        return Err(bad("suscripción inválida"));
    }
    let id = auth::sha1_hex(&req.endpoint);
    let sub = PushSub {
        id: id.clone(),
        user_id: a.user.id.clone(),
        endpoint: req.endpoint,
        p256dh: req.keys.p256dh,
        auth: req.keys.auth,
        created_at: util::now_ms(),
    };
    state.store.persist(PUSH_SUBS, &id, &sub).await?;
    state.store.push_subs.insert(id, sub);
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
pub struct Unsub {
    pub endpoint: String,
}

pub async fn unsubscribe(State(state): State<AppState>, a: AuthUser, Json(req): Json<Unsub>) -> AppResult<Json<Value>> {
    let id = auth::sha1_hex(&req.endpoint);
    if state.store.push_subs.get(&id).map(|s| s.user_id == a.user.id).unwrap_or(false) {
        state.store.push_subs.remove(&id);
        state.store.remove(PUSH_SUBS, &id).await?;
    }
    Ok(Json(json!({ "ok": true })))
}

pub async fn test_push(State(state): State<AppState>, a: AuthUser) -> Json<Value> {
    // "test": el service worker la muestra aunque la app esté abierta y enfocada
    let (sent, devices) = state
        .push
        .notify(
            &state.store,
            &a.user.id,
            &json!({ "title": "SquadCore", "body": "🔔 ¡Listo! Así te avisaremos cuando te escriban", "url": "/", "tag": "sc-test", "test": true }),
        )
        .await;
    Json(json!({ "ok": sent > 0, "sent": sent, "devices": devices }))
}

/// Info para la página de descargas (solo usuarios autenticados).
/// Servidores ICE (STUN/TURN) para llamadas y transferencias P2P.
pub async fn rtc_config(State(state): State<AppState>, _a: AuthUser) -> Json<Value> {
    Json(json!({ "ice": crate::voice::ice_servers(&state), "max_call": crate::voice::MAX_PER_ROOM }))
}

pub async fn app_info(State(state): State<AppState>, _a: AuthUser) -> Json<Value> {
    Json(json!({
        "github_repo": state.cfg.github_repo,
        "public_url": state.cfg.public_url,
        "version": env!("CARGO_PKG_VERSION"),
    }))
}

/// Nada que indexar: la app es privada.
pub async fn robots() -> ([(axum::http::HeaderName, &'static str); 1], &'static str) {
    ([(axum::http::header::CONTENT_TYPE, "text/plain; charset=utf-8")], "User-agent: *\nDisallow: /\n")
}
