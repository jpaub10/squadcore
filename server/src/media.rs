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

pub async fn upload(state: &AppState, bytes: Vec<u8>, purpose: &str) -> AppResult<Attachment> {
    if bytes.len() > state.cfg.max_upload_mb * 1024 * 1024 {
        return Err(AppError::Payload(format!("máximo {} MB", state.cfg.max_upload_mb)));
    }
    let (ext, kind) = sniff(&bytes)?;
    let purpose: String = purpose.chars().filter(|c| c.is_ascii_alphanumeric()).take(20).collect();
    let purpose = if purpose.is_empty() { "chat".to_string() } else { purpose };

    if state.cfg.cloudinary_enabled() {
        let cloud = state.cfg.cloudinary_cloud_name.as_ref().unwrap();
        let key = state.cfg.cloudinary_api_key.as_ref().unwrap();
        let secret = state.cfg.cloudinary_api_secret.as_ref().unwrap();
        let folder = format!("squadcore/{purpose}");
        let ts = chrono::Utc::now().timestamp().to_string();
        // firma: parámetros ordenados alfabéticamente + api_secret (SHA-1)
        let to_sign = format!("folder={folder}&timestamp={ts}{secret}");
        let signature = hex::encode(Sha1::digest(to_sign.as_bytes()));
        let part = reqwest::multipart::Part::bytes(bytes)
            .file_name(format!("upload.{ext}"))
            .mime_str(match ext {
                "gif" => "image/gif",
                "png" => "image/png",
                "webp" => "image/webp",
                _ => "image/jpeg",
            })
            .map_err(|e| anyhow::anyhow!(e))?;
        let form = reqwest::multipart::Form::new()
            .part("file", part)
            .text("api_key", key.clone())
            .text("timestamp", ts)
            .text("folder", folder)
            .text("signature", signature);
        let res = state
            .http
            .post(format!("https://api.cloudinary.com/v1_1/{cloud}/image/upload"))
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
        return Ok(Attachment {
            url: v["secure_url"].as_str().unwrap_or_default().to_string(),
            kind: kind.into(),
            width: v["width"].as_u64().map(|x| x as u32),
            height: v["height"].as_u64().map(|x| x as u32),
        });
    }

    let dir = state.cfg.data_dir.join("uploads");
    tokio::fs::create_dir_all(&dir).await.map_err(|e| anyhow::anyhow!(e))?;
    let name = format!("{}.{ext}", util::new_id());
    tokio::fs::write(dir.join(&name), &bytes).await.map_err(|e| anyhow::anyhow!(e))?;
    Ok(Attachment { url: format!("/uploads/{name}"), kind: kind.into(), width: None, height: None })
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
}
