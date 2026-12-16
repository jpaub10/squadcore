//! 🖼️ Imágenes públicas de la app (fotos de perfil, mural, stickers) guardadas en Firestore.
//!
//! El disco de Render (plan gratis) se borra en cada reinicio/despliegue, así que las fotos que
//! caían ahí "desaparecían". Si Cloudinary no está disponible, la imagen se guarda en Firestore
//! en trozos de 600 KB (colecciones `media` + `media_chunks`) y se sirve en /media/<id>.<ext>
//! con caché inmutable (el id es el hash del contenido: misma imagen = mismo archivo).
use crate::{error::AppResult, state::AppState, util};
use axum::{
    body::Bytes,
    extract::{Path, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::sync::OnceLock;

pub const MEDIA: &str = "media";
pub const MEDIA_CHUNKS: &str = "media_chunks";
const CHUNK: usize = 600 * 1024;

fn cache() -> &'static moka::sync::Cache<String, (Bytes, &'static str)> {
    static C: OnceLock<moka::sync::Cache<String, (Bytes, &'static str)>> = OnceLock::new();
    C.get_or_init(|| moka::sync::Cache::builder().max_capacity(64 * 1024 * 1024).weigher(|_k, v: &(Bytes, &'static str)| v.0.len().min(u32::MAX as usize) as u32).build())
}

fn mime_of(ext: &str) -> &'static str {
    match ext {
        "gif" => "image/gif",
        "png" => "image/png",
        "webp" => "image/webp",
        _ => "image/jpeg",
    }
}

/// Guarda la imagen y devuelve su URL relativa (/media/<hash>.<ext>).
pub async fn save(state: &AppState, bytes: &[u8], ext: &str, owner: &str) -> AppResult<String> {
    let id = hex::encode(&Sha256::digest(bytes)[..16]);
    let file = format!("{id}.{ext}");
    if state.store.fetch(MEDIA, &id).await?.is_none() {
        let chunks = bytes.len().div_ceil(CHUNK).max(1);
        for (i, part) in bytes.chunks(CHUNK).enumerate() {
            state.store.persist(MEDIA_CHUNKS, &format!("{id}_{i}"), &json!({ "d": STANDARD.encode(part) })).await?;
        }
        state
            .store
            .persist(MEDIA, &id, &json!({ "id": id, "ext": ext, "size": bytes.len(), "chunks": chunks, "owner": owner, "created": util::now_ms() }))
            .await?;
    }
    cache().insert(id, (Bytes::copy_from_slice(bytes), mime_of(ext)));
    Ok(format!("/media/{file}"))
}

/// Borra una imagen que ya no se usa (p. ej. la foto de perfil anterior). Solo su dueño.
pub async fn delete_if_owned(state: &AppState, url: &str, owner: &str) {
    let Some(file) = url.strip_prefix("/media/") else { return };
    let id = file.split('.').next().unwrap_or_default().to_string();
    let Ok(Some(meta)) = state.store.fetch(MEDIA, &id).await else { return };
    if meta["owner"].as_str() != Some(owner) {
        return;
    }
    // ¿otro usuario la usa como avatar? (misma imagen subida por dos personas = mismo id)
    if state.store.users.iter().any(|u| u.avatar_url.as_deref() == Some(url)) {
        return;
    }
    for i in 0..meta["chunks"].as_u64().unwrap_or(1) {
        let _ = state.store.remove(MEDIA_CHUNKS, &format!("{id}_{i}")).await;
    }
    let _ = state.store.remove(MEDIA, &id).await;
    cache().invalidate(&id);
}

/// GET /media/<id>.<ext>
pub async fn serve(State(state): State<AppState>, Path(file): Path<String>) -> Response {
    let (id, ext) = file.split_once('.').unwrap_or((&file, "jpg"));
    if id.len() != 32 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
        return StatusCode::NOT_FOUND.into_response();
    }
    let hit = match cache().get(id) {
        Some(v) => Some(v),
        None => match load(&state, id).await {
            Ok(Some(v)) => {
                cache().insert(id.to_string(), v.clone());
                Some(v)
            }
            Ok(None) => None,
            Err(e) => {
                tracing::warn!("media {id}: {e}");
                return StatusCode::SERVICE_UNAVAILABLE.into_response();
            }
        },
    };
    match hit {
        Some((bytes, mime)) => (
            StatusCode::OK,
            [
                (header::CONTENT_TYPE, if mime.is_empty() { mime_of(ext) } else { mime }),
                (header::CACHE_CONTROL, "public, max-age=31536000, immutable"),
                (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            ],
            bytes,
        )
            .into_response(),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

async fn load(state: &AppState, id: &str) -> anyhow::Result<Option<(Bytes, &'static str)>> {
    let Some(meta) = state.store.fetch(MEDIA, id).await? else { return Ok(None) };
    let mut out = Vec::with_capacity(meta["size"].as_u64().unwrap_or(0) as usize);
    for i in 0..meta["chunks"].as_u64().unwrap_or(1) {
        let Some(doc) = state.store.fetch(MEDIA_CHUNKS, &format!("{id}_{i}")).await? else { return Ok(None) };
        out.extend_from_slice(&STANDARD.decode(doc["d"].as_str().unwrap_or_default())?);
    }
    Ok(Some((Bytes::from(out), mime_of(meta["ext"].as_str().unwrap_or("jpg")))))
}
