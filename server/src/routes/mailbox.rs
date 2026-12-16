//! 📬 Buzón cifrado: respaldo del P2P para adjuntos.
//!
//! Las imágenes viajan primero directo entre dispositivos (P2P). Como respaldo, quien envía deja
//! aquí una copia YA CIFRADA de extremo a extremo (el servidor nunca tiene la llave: viaja dentro
//! del mensaje cifrado). Así llega aunque quien la envió cierre la app o la red no permita la
//! conexión directa. Se borra sola: 3 días después de que todos la recibieron, o a los 7 días.
//!
//! Se guarda en Firestore en trozos (el disco de Render se borra en cada reinicio).
use crate::{
    auth::AuthUser,
    error::{bad, AppError, AppResult},
    media,
    models::MailMeta,
    state::AppState,
    store::{MAILBOX, MAILBOX_CHUNKS},
    util,
};
use axum::{
    body::Bytes,
    extract::{Path, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{sync::OnceLock, time::Duration};

/// Máximo por archivo y en total (Firestore Spark: 1 GiB en total para toda la app).
pub const MAX_FILE: usize = 20 * 1024 * 1024;
const MAX_TOTAL: usize = 400 * 1024 * 1024;
/// Trozo de 600 KB → ~800 KB en base64 (límite de Firestore: 1 MiB por documento).
const CHUNK: usize = 600 * 1024;
const KEEP_AFTER_DONE_MS: i64 = 3 * 86_400_000;
const MAX_AGE_MS: i64 = 7 * 86_400_000;

fn meta_id(room: &str, hash: &str) -> String {
    format!("{room}_{hash}")
}

fn valid_hash(h: &str) -> bool {
    h.len() == 43 && h.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// Caché en memoria de los últimos archivos servidos (varios del grupo bajan lo mismo).
fn cache() -> &'static moka::sync::Cache<String, Bytes> {
    static C: OnceLock<moka::sync::Cache<String, Bytes>> = OnceLock::new();
    C.get_or_init(|| {
        moka::sync::Cache::builder()
            .weigher(|_k: &String, v: &Bytes| v.len().try_into().unwrap_or(u32::MAX))
            .max_capacity(48 * 1024 * 1024)
            .time_to_live(Duration::from_secs(3600))
            .build()
    })
}

fn room_checked(state: &AppState, uid: &str, room: &str) -> AppResult<crate::models::Room> {
    let r = state.store.rooms.get(room).map(|r| r.clone()).ok_or(AppError::NotFound)?;
    if !state.can_access(&r, uid) {
        return Err(AppError::NotFound);
    }
    Ok(r)
}

/// PUT /api/mailbox/{room}/{hash} — cuerpo: el adjunto cifrado (bytes).
pub async fn put_file(State(state): State<AppState>, a: AuthUser, Path((room, hash)): Path<(String, String)>, body: Bytes) -> AppResult<Json<Value>> {
    if !valid_hash(&hash) {
        return Err(bad("hash inválido"));
    }
    room_checked(&state, &a.user.id, &room)?;
    let id = meta_id(&room, &hash);
    if state.store.mailbox.contains_key(&id) {
        return Ok(Json(json!({ "ok": true, "stored": true })));
    }
    if body.len() > MAX_FILE {
        return Err(AppError::Payload("archivo demasiado grande para el buzón (viajará solo P2P)".into()));
    }
    media::check_encrypted(&body)?;
    // direccionado por contenido: el hash debe coincidir (nadie puede colar otro archivo con ese nombre)
    if URL_SAFE_NO_PAD.encode(Sha256::digest(&body)) != hash {
        return Err(bad("el archivo no coincide con su hash"));
    }
    let total: usize = state.store.mailbox.iter().map(|m| m.size).sum();
    if total + body.len() > MAX_TOTAL {
        return Err(AppError::Payload("el buzón está lleno por ahora (viajará solo P2P)".into()));
    }
    let chunks = body.len().div_ceil(CHUNK).max(1);
    for (i, part) in body.chunks(CHUNK).enumerate() {
        state.store.persist(MAILBOX_CHUNKS, &format!("{id}_{i}"), &json!({ "d": STANDARD.encode(part) })).await?;
    }
    let meta = MailMeta { id: id.clone(), room, hash, size: body.len(), chunks, owner: a.user.id.clone(), created: util::now_ms(), acks: vec![], done_at: None };
    state.store.persist(MAILBOX, &id, &meta).await?;
    state.store.mailbox.insert(id.clone(), meta);
    cache().insert(id, body);
    Ok(Json(json!({ "ok": true, "stored": true })))
}

/// GET /api/mailbox/{room}/{hash} — devuelve el adjunto cifrado (404 si no está).
pub async fn get_file(State(state): State<AppState>, a: AuthUser, Path((room, hash)): Path<(String, String)>) -> AppResult<Response> {
    room_checked(&state, &a.user.id, &room)?;
    let id = meta_id(&room, &hash);
    let meta = state.store.mailbox.get(&id).map(|m| m.clone()).ok_or(AppError::NotFound)?;
    let bytes = match cache().get(&id) {
        Some(b) => b,
        None => {
            let mut out = Vec::with_capacity(meta.size);
            for i in 0..meta.chunks {
                let doc = state.store.fetch(MAILBOX_CHUNKS, &format!("{id}_{i}")).await?.ok_or(AppError::NotFound)?;
                let part = STANDARD.decode(doc["d"].as_str().unwrap_or_default()).map_err(|e| anyhow::anyhow!(e))?;
                out.extend_from_slice(&part);
            }
            let b = Bytes::from(out);
            cache().insert(id, b.clone());
            b
        }
    };
    Ok((
        StatusCode::OK,
        [(header::CONTENT_TYPE, "application/octet-stream"), (header::CACHE_CONTROL, "private, no-store")],
        bytes,
    )
        .into_response())
}

/// POST /api/mailbox/{room}/{hash}/ack — "ya lo tengo": cuando todos lo tienen, se programa el borrado.
pub async fn ack(State(state): State<AppState>, a: AuthUser, Path((room, hash)): Path<(String, String)>) -> AppResult<Json<Value>> {
    let r = room_checked(&state, &a.user.id, &room)?;
    let id = meta_id(&room, &hash);
    let Some(mut meta) = state.store.mailbox.get(&id).map(|m| m.clone()) else {
        return Ok(Json(json!({ "ok": true, "stored": false })));
    };
    if meta.acks.contains(&a.user.id) || meta.owner == a.user.id {
        return Ok(Json(json!({ "ok": true, "stored": true })));
    }
    meta.acks.push(a.user.id.clone());
    let pending = state.room_audience(&r).into_iter().filter(|u| *u != meta.owner && !meta.acks.contains(u)).count();
    if pending == 0 && meta.done_at.is_none() {
        meta.done_at = Some(util::now_ms());
    }
    state.store.persist(MAILBOX, &id, &meta).await?;
    state.store.mailbox.insert(id, meta);
    Ok(Json(json!({ "ok": true, "stored": true })))
}

/// Limpieza periódica (worker): borra lo entregado hace más de 3 días y todo lo de más de 7 días.
pub async fn sweep(state: &AppState) {
    let now = util::now_ms();
    let old: Vec<MailMeta> = state
        .store
        .mailbox
        .iter()
        .filter(|m| now - m.created > MAX_AGE_MS || m.done_at.is_some_and(|d| now - d > KEEP_AFTER_DONE_MS) || !state.store.rooms.contains_key(&m.room))
        .map(|m| m.clone())
        .collect();
    for m in old {
        for i in 0..m.chunks {
            let _ = state.store.remove(MAILBOX_CHUNKS, &format!("{}_{i}", m.id)).await;
        }
        if state.store.remove(MAILBOX, &m.id).await.is_ok() {
            state.store.mailbox.remove(&m.id);
            cache().invalidate(&m.id);
        }
    }
}
