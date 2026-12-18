//! 📤 Respaldo del "Compartir con SquadCore" de la PWA (Web Share Target).
//!
//! El manifest declara `share_target` con POST multipart a `/share-target`. Normalmente lo atiende
//! el service worker (guarda las imágenes y redirige a la app). Si el SW aún no controla la página,
//! el POST llega aquí: se extraen solo los campos de texto (title / text / url) y se redirige con
//! 303 a `/share-target?…` (GET), que la app lee para abrir el selector de chat. Los archivos se
//! descartan en este camino (no se guardan nunca en el servidor: el E2EE se hace en el cliente).
use axum::{
    extract::{multipart::MultipartRejection, Multipart},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
};

const MAX_FIELD: usize = 4000;

pub async fn post(mp: Result<Multipart, MultipartRejection>) -> Response {
    let mut pairs: Vec<(String, String)> = Vec::new();
    if let Ok(mut mp) = mp {
        while let Ok(Some(field)) = mp.next_field().await {
            let name = field.name().unwrap_or_default().to_string();
            if !matches!(name.as_str(), "title" | "text" | "url") {
                continue; // archivos u otros campos: se ignoran
            }
            if let Ok(v) = field.text().await {
                let v: String = v.chars().take(MAX_FIELD).collect();
                if !v.trim().is_empty() {
                    pairs.push((name, v));
                }
            }
        }
    }
    let mut q = url::form_urlencoded::Serializer::new(String::new());
    for (k, v) in &pairs {
        q.append_pair(k, v);
    }
    q.append_pair("nofiles", "1");
    let loc = format!("/share-target?{}", q.finish());
    (StatusCode::SEE_OTHER, [(header::LOCATION, loc)]).into_response()
}
