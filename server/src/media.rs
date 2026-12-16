//! Subidas multimedia: validación por magic bytes (`infer`) y envío firmado a Cloudinary Free.
//! Sin Cloudinary configurado, guarda en disco local (solo desarrollo).
use crate::{
    error::{AppError, AppResult},
    models::Attachment,
    state::AppState,
    util,
};
use serde_json::Value;
use sha1::{Digest, Sha1};

pub fn sniff(bytes: &[u8]) -> AppResult<(&'static str, &'static str)> {
    let kind = infer::get(bytes).ok_or_else(|| AppError::BadRequest("tipo de archivo desconocido".into()))?;
    match kind.mime_type() {
        "image/gif" => Ok(("gif", "gif")),
        "image/png" => Ok(("png", "image")),
        "image/jpeg" => Ok(("jpg", "image")),
        "image/webp" => Ok(("webp", "image")),
        other => Err(AppError::BadRequest(format!("tipo no permitido: {other} (solo gif, png, jpg, webp)"))),
    }
}

pub async fn upload(state: &AppState, bytes: Vec<u8>, purpose: &str, owner: &str) -> AppResult<Attachment> {
    if bytes.len() > state.cfg.max_upload_mb * 1024 * 1024 {
        return Err(AppError::Payload(format!("máximo {} MB", state.cfg.max_upload_mb)));
    }
    let (ext, kind) = sniff(&bytes)?;
    let purpose: String = purpose.chars().filter(|c| c.is_ascii_alphanumeric()).take(20).collect();
    let purpose = if purpose.is_empty() { "chat".to_string() } else { purpose };
    let mime = match ext {
        "gif" => "image/gif",
        "png" => "image/png",
        "webp" => "image/webp",
        _ => "image/jpeg",
    };
    if state.cfg.cloudinary_enabled() {
        match cloudinary(state, bytes.clone(), &format!("upload.{ext}"), mime, &format!("squadcore/{purpose}"), "image").await {
            Ok(v) => {
                return Ok(Attachment {
                    url: v["secure_url"].as_str().unwrap_or_default().to_string(),
                    kind: kind.into(),
                    width: v["width"].as_u64().map(|x| x as u32),
                    height: v["height"].as_u64().map(|x| x as u32),
                })
            }
            // Cloudinary caído o mal configurado: no dejar a nadie sin poder subir → copia local
            Err(e) => tracing::warn!("Cloudinary falló, guardando en Firestore: {e}"),
        }
    }
    // el disco de Render se borra al reiniciar: guardar en Firestore para que no desaparezca
    let url = crate::media_store::save(state, &bytes, ext, owner).await?;
    Ok(Attachment { url, kind: kind.into(), width: None, height: None })
}

/// Cabecera de los archivos cifrados E2EE ("SquadCore Encrypted v1").
pub const ENC_MAGIC: &[u8; 4] = b"SCE1";

/// Entropía de Shannon en bits/byte (un ciphertext AES-GCM ronda 7.9+).
fn entropy(b: &[u8]) -> f64 {
    let mut f = [0u32; 256];
    for x in b {
        f[*x as usize] += 1;
    }
    let n = b.len() as f64;
    f.iter().filter(|c| **c > 0).map(|c| {
        let p = *c as f64 / n;
        -p * p.log2()
    }).sum()
}

/// Valida que un blob sea un archivo cifrado por un cliente SquadCore (no un archivo en claro).
pub fn check_encrypted(bytes: &[u8]) -> AppResult<()> {
    if bytes.len() < 4 + 12 + 16 + 8 || &bytes[..4] != ENC_MAGIC {
        return Err(AppError::BadRequest("archivo cifrado inválido (falta cabecera SCE1)".into()));
    }
    let body = &bytes[4..];
    if infer::get(body).is_some() {
        return Err(AppError::BadRequest("el archivo no está cifrado".into()));
    }
    if body.len() >= 2048 && entropy(&body[..body.len().min(65536)]) < 7.5 {
        return Err(AppError::BadRequest("el archivo no parece cifrado (entropía baja)".into()));
    }
    Ok(())
}

/// Adjuntos E2EE: el servidor solo ve bytes cifrados (la llave viaja dentro del mensaje cifrado).
/// El cliente valida los magic bytes antes de cifrar y otra vez después de descifrar.
pub async fn upload_encrypted(state: &AppState, bytes: Vec<u8>) -> AppResult<String> {
    if bytes.len() > state.cfg.max_upload_mb * 1024 * 1024 + 64 {
        return Err(AppError::Payload(format!("máximo {} MB", state.cfg.max_upload_mb)));
    }
    check_encrypted(&bytes)?;
    if state.cfg.cloudinary_enabled() {
        match cloudinary(state, bytes.clone(), "blob.sce", "application/octet-stream", "squadcore/e2ee", "raw").await {
            Ok(v) => return Ok(v["secure_url"].as_str().unwrap_or_default().to_string()),
            // los adjuntos E2EE también viajan P2P: la copia local es solo un respaldo temporal
            Err(e) => tracing::warn!("Cloudinary falló, respaldo cifrado en disco local: {e}"),
        }
    }
    save_local(state, &bytes, "sce").await
}

/// Espacio máximo del respaldo local (en Render el disco es efímero: se vacía al reiniciar).
const LOCAL_MAX_BYTES: u64 = 512 * 1024 * 1024;

/// Borra los archivos más antiguos si el respaldo local supera el límite.
async fn trim_local(dir: &std::path::Path) {
    let Ok(mut rd) = tokio::fs::read_dir(dir).await else { return };
    let mut files = vec![];
    while let Ok(Some(e)) = rd.next_entry().await {
        if let Ok(m) = e.metadata().await {
            if m.is_file() {
                files.push((m.modified().ok(), m.len(), e.path()));
            }
        }
    }
    let mut total: u64 = files.iter().map(|f| f.1).sum();
    if total <= LOCAL_MAX_BYTES {
        return;
    }
    files.sort_by_key(|f| f.0);
    for (_, len, path) in files {
        if total <= LOCAL_MAX_BYTES * 8 / 10 {
            break;
        }
        if tokio::fs::remove_file(&path).await.is_ok() {
            total -= len;
        }
    }
}

async fn save_local(state: &AppState, bytes: &[u8], ext: &str) -> AppResult<String> {
    let dir = state.cfg.data_dir.join("uploads");
    tokio::fs::create_dir_all(&dir).await.map_err(|e| anyhow::anyhow!(e))?;
    let name = format!("{}.{ext}", util::new_id());
    tokio::fs::write(dir.join(&name), bytes).await.map_err(|e| anyhow::anyhow!(e))?;
    trim_local(&dir).await;
    Ok(format!("/uploads/{name}"))
}

async fn cloudinary(state: &AppState, bytes: Vec<u8>, filename: &str, mime: &str, folder: &str, resource: &str) -> AppResult<Value> {
    let cloud = state.cfg.cloudinary_cloud_name.as_ref().unwrap();
    let key = state.cfg.cloudinary_api_key.as_ref().unwrap();
    let secret = state.cfg.cloudinary_api_secret.as_ref().unwrap();
    let ts = chrono::Utc::now().timestamp().to_string();
    // firma: parámetros ordenados alfabéticamente + api_secret (SHA-1)
    let to_sign = format!("folder={folder}&timestamp={ts}{secret}");
    let signature = hex::encode(Sha1::digest(to_sign.as_bytes()));
    let part = reqwest::multipart::Part::bytes(bytes)
        .file_name(filename.to_string())
        .mime_str(mime)
        .map_err(|e| anyhow::anyhow!(e))?;
    let form = reqwest::multipart::Form::new()
        .part("file", part)
        .text("api_key", key.clone())
        .text("timestamp", ts)
        .text("folder", folder.to_string())
        .text("signature", signature);
    let res = state
        .http
        .post(format!("https://api.cloudinary.com/v1_1/{cloud}/{resource}/upload"))
        .multipart(form)
        .send()
        .await
        .map_err(|e| anyhow::anyhow!(e))?;
    let status = res.status();
    let v: Value = res.json().await.map_err(|e| anyhow::anyhow!(e))?;
    if !status.is_success() {
        let why = v["error"]["message"].as_str().unwrap_or("error desconocido").to_string();
        tracing::error!("Cloudinary {status}: {why}");
        return Err(AppError::BadRequest(if status.as_u16() == 401 {
            format!("Cloudinary rechazó las credenciales (revisa CLOUDINARY_API_KEY / CLOUDINARY_API_SECRET): {why}")
        } else {
            format!("Cloudinary rechazó la subida ({status}): {why}")
        }));
    }
    Ok(v)
}

#[cfg(test)]
mod tests {
    #[test]
    fn magic_bytes() {
        let gif = b"GIF89a\x01\x00\x01\x00\x00\x00\x00;";
        assert_eq!(super::sniff(gif).unwrap().0, "gif");
        let png = [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0];
        assert_eq!(super::sniff(&png).unwrap().0, "png");
        assert!(super::sniff(b"<svg onload=alert(1)>").is_err());
        assert!(super::sniff(b"MZ\x90\x00\x03\x00\x00\x00").is_err());
    }

    #[test]
    fn encrypted_blobs() {
        use rand::RngCore;
        let mut blob = b"SCE1".to_vec();
        let mut r = vec![0u8; 4096];
        rand::rngs::OsRng.fill_bytes(&mut r);
        blob.extend_from_slice(&r);
        assert!(super::check_encrypted(&blob).is_ok());
        let mut plain = b"SCE1".to_vec();
        plain.extend(std::iter::repeat(b'a').take(4096));
        assert!(super::check_encrypted(&plain).is_err());
        let mut gif = b"SCE1".to_vec();
        gif.extend_from_slice(b"GIF89a\x01\x00\x01\x00\x00\x00\x00;0000000000000000000000000");
        assert!(super::check_encrypted(&gif).is_err());
        assert!(super::check_encrypted(b"GIF89a").is_err());
    }
}
