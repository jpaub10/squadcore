//! 🎬 Cine: ver una película en grupo, sincronizada por el servidor (sin compartir pantalla).
//!
//! - La película llega por link directo (`.mp4`, `.webm`, `.m3u8`/HLS…) o como archivo subido aquí
//!   (`/uploads/cinema_temp/<id>.<ext>`, servido por `ServeDir` con `Range` → `206 Partial Content`).
//! - El estado autoritativo (fuente, reproduciendo, segundo, `updated_at`, líder) vive en memoria y
//!   viaja por el WebSocket (`{"type":"cinema"}`); solo el líder pausa, reanuda o salta.
//! - Los archivos temporales se borran solos 30 min después de terminar la función (o de caducar),
//!   y al arrancar el servidor (el estado no sobrevive a un reinicio) para no llenar el disco gratuito.
use crate::{
    auth::AuthUser,
    error::{bad, AppError, AppResult},
    models::RoomKind,
    state::AppState,
    util,
};
use axum::{
    extract::{Multipart, Query, State},
    Json,
};
use dashmap::DashMap;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{path::PathBuf, sync::LazyLock, time::Duration};
use tokio::io::AsyncWriteExt;

/// Borrado del archivo tras terminar la función.
const CLEANUP_AFTER: Duration = Duration::from_secs(30 * 60);
/// Una función dura como mucho esto (luego caduca sola).
const MAX_SESSION_MS: i64 = 8 * 3_600_000;
/// Archivo subido que nunca se usó en una función: también se borra.
const UNUSED_FILE_MS: i64 = 30 * 60_000;
const ALLOWED_EXT: &[&str] = &["mp4", "m4v", "webm", "mov", "mkv", "ogv", "ogg"];

#[derive(Clone, Serialize)]
pub struct Cinema {
    pub room: String,
    #[serde(rename = "leaderUserId")]
    pub leader: String,
    /// link directo (https://…) o ruta del archivo temporal (/uploads/cinema_temp/…)
    pub url: String,
    #[serde(rename = "fileId", skip_serializing_if = "Option::is_none")]
    pub file_id: Option<String>,
    /// "file" | "hls" | "video"
    pub kind: String,
    pub title: String,
    #[serde(rename = "isPlaying")]
    pub playing: bool,
    /// segundo de la película en `updated_at`
    #[serde(rename = "currentTime")]
    pub position: f64,
    #[serde(rename = "updatedAt")]
    pub updated_at: i64,
    #[serde(rename = "startedAt")]
    pub started_at: i64,
    #[serde(rename = "expiresAt")]
    pub expires_at: i64,
    pub seq: u64,
}

impl Cinema {
    fn now_pos(&self, now: i64) -> f64 {
        if self.playing {
            self.position + (now - self.updated_at).max(0) as f64 / 1000.0
        } else {
            self.position
        }
    }
}

struct TempFile {
    path: PathBuf,
    room: String,
    created: i64,
}

static SESSIONS: LazyLock<DashMap<String, Cinema>> = LazyLock::new(DashMap::new);
static FILES: LazyLock<DashMap<String, TempFile>> = LazyLock::new(DashMap::new);

fn temp_dir(state: &AppState) -> PathBuf {
    state.cfg.data_dir.join("uploads").join("cinema_temp")
}

fn max_bytes() -> u64 {
    std::env::var("CINEMA_MAX_MB").ok().and_then(|v| v.parse::<u64>().ok()).unwrap_or(2048) * 1024 * 1024
}
fn disk_bytes() -> u64 {
    std::env::var("CINEMA_DISK_MB").ok().and_then(|v| v.parse::<u64>().ok()).unwrap_or(6144) * 1024 * 1024
}
/// Límite del cuerpo de la subida (para el router).
pub fn body_limit() -> usize {
    (max_bytes() + 1024 * 1024) as usize
}

fn valid_id(s: &str) -> bool {
    (16..=40).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric())
}

fn room_ok(state: &AppState, room_id: &str, uid: &str) -> Option<crate::models::Room> {
    let room = state.store.rooms.get(room_id).map(|r| r.clone())?;
    (state.can_access(&room, uid) && room.kind != RoomKind::SelfChat).then_some(room)
}

/// Id (11 caracteres) de un link de YouTube: watch?v=, youtu.be/, shorts/, embed/, live/.
pub fn youtube_id(u: &str) -> Option<String> {
    let rest = u.strip_prefix("https://").or_else(|| u.strip_prefix("http://"))?;
    let (host, path) = rest.split_once('/').unwrap_or((rest, ""));
    let host = host.to_lowercase();
    let host = host.trim_start_matches("www.").trim_start_matches("m.").trim_start_matches("music.");
    let ok = |s: &str| (s.len() == 11 && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')).then(|| s.to_string());
    let first = |s: &str| s.split(['?', '&', '#', '/']).next().unwrap_or("").to_string();
    match host {
        "youtu.be" => ok(&first(path)),
        "youtube.com" | "youtube-nocookie.com" => {
            for pre in ["shorts/", "embed/", "live/", "v/"] {
                if let Some(p) = path.strip_prefix(pre) {
                    return ok(&first(p));
                }
            }
            let q = path.split_once('?').map(|(_, q)| q).unwrap_or("");
            q.split('&').find_map(|kv| kv.strip_prefix("v=")).and_then(|v| ok(&first(v)))
        }
        _ => None,
    }
}

fn file_in_use(id: &str) -> bool {
    SESSIONS.iter().any(|s| s.file_id.as_deref() == Some(id))
}

/// Programa el borrado del archivo dentro de 30 min (si para entonces nadie lo está usando).
fn schedule_delete(file_id: String, after: Duration) {
    tokio::spawn(async move {
        tokio::time::sleep(after).await;
        if file_in_use(&file_id) {
            return;
        }
        if let Some((_, f)) = FILES.remove(&file_id) {
            let _ = tokio::fs::remove_file(&f.path).await;
            tracing::info!("🎬 archivo temporal de cine borrado ({file_id})");
        }
    });
}

fn broadcast(state: &AppState, room_id: &str) {
    let Some(room) = state.store.rooms.get(room_id).map(|r| r.clone()) else { return };
    let st = SESSIONS.get(room_id).map(|s| s.clone());
    state.hub.send_to_users(&state.room_audience(&room), &json!({ "type": "cinema", "room": room_id, "state": st, "now": util::now_ms() }));
}

fn end_session(state: &AppState, room_id: &str) {
    if let Some((_, s)) = SESSIONS.remove(room_id) {
        if let Some(f) = s.file_id {
            schedule_delete(f, CLEANUP_AFTER);
        }
    }
    broadcast(state, room_id);
}

/// Al arrancar: vaciar `cinema_temp` (el estado anterior se perdió) y vigilar caducidades.
pub fn spawn(state: AppState) {
    let dir = temp_dir(&state);
    tokio::spawn(async move {
        let _ = tokio::fs::remove_dir_all(&dir).await;
        let _ = tokio::fs::create_dir_all(&dir).await;
        let mut tick = tokio::time::interval(Duration::from_secs(60));
        loop {
            tick.tick().await;
            let now = util::now_ms();
            let expired: Vec<String> = SESSIONS.iter().filter(|s| s.expires_at <= now).map(|s| s.key().clone()).collect();
            for r in expired {
                end_session(&state, &r);
            }
            // subidos y nunca usados
            let unused: Vec<String> = FILES.iter().filter(|f| now - f.created > UNUSED_FILE_MS && !file_in_use(f.key())).map(|f| f.key().clone()).collect();
            for id in unused {
                if let Some((_, f)) = FILES.remove(&id) {
                    let _ = tokio::fs::remove_file(&f.path).await;
                }
            }
        }
    });
}

#[derive(Deserialize)]
pub struct UploadQ {
    pub room: String,
}

/// POST /api/cinema/upload?room=… (multipart "file"): se escribe a disco por trozos, sin cargarlo en RAM.
pub async fn upload(State(state): State<AppState>, a: AuthUser, Query(q): Query<UploadQ>, mut mp: Multipart) -> AppResult<Json<Value>> {
    if room_ok(&state, &q.room, &a.user.id).is_none() {
        return Err(AppError::Forbidden("sin acceso a este chat".into()));
    }
    let dir = temp_dir(&state);
    tokio::fs::create_dir_all(&dir).await.map_err(|e| AppError::Internal(e.into()))?;
    // disco gratuito: no pasar del tope total
    let used: u64 = FILES.iter().filter_map(|f| std::fs::metadata(&f.path).ok().map(|m| m.len())).sum();
    if used >= disk_bytes() {
        return Err(bad("el espacio temporal del Cine está lleno: espera a que termine otra función"));
    }
    while let Some(mut field) = mp.next_field().await.map_err(|e| bad(e.to_string()))? {
        if field.name() != Some("file") {
            continue;
        }
        let name = field.file_name().unwrap_or("video.mp4").to_lowercase();
        let ext = name.rsplit('.').next().unwrap_or("").to_string();
        if !ALLOWED_EXT.contains(&ext.as_str()) {
            return Err(bad("formato no admitido: usa .mp4, .webm, .mov, .mkv o .ogv"));
        }
        let id = util::new_id();
        let path = dir.join(format!("{id}.{ext}"));
        let mut out = tokio::fs::File::create(&path).await.map_err(|e| AppError::Internal(e.into()))?;
        let mut size: u64 = 0;
        let limit = max_bytes().min(disk_bytes().saturating_sub(used));
        loop {
            let chunk = match field.chunk().await {
                Ok(Some(c)) => c,
                Ok(None) => break,
                Err(e) => {
                    drop(out);
                    let _ = tokio::fs::remove_file(&path).await;
                    return Err(bad(format!("la subida se cortó: {e}")));
                }
            };
            size += chunk.len() as u64;
            if size > limit {
                drop(out);
                let _ = tokio::fs::remove_file(&path).await;
                return Err(bad(format!("el archivo supera el máximo de {} MB", limit / 1024 / 1024)));
            }
            if let Err(e) = out.write_all(&chunk).await {
                drop(out);
                let _ = tokio::fs::remove_file(&path).await;
                return Err(AppError::Internal(e.into()));
            }
        }
        out.flush().await.map_err(|e| AppError::Internal(e.into()))?;
        drop(out);
        if size == 0 {
            let _ = tokio::fs::remove_file(&path).await;
            return Err(bad("archivo vacío"));
        }
        FILES.insert(id.clone(), TempFile { path, room: q.room.clone(), created: util::now_ms() });
        tracing::info!("🎬 película temporal subida ({} MB) para la sala {}", size / 1024 / 1024, q.room);
        return Ok(Json(json!({ "fileId": id, "url": format!("/uploads/cinema_temp/{id}.{ext}"), "size": size })));
    }
    Err(bad("falta el campo 'file'"))
}

/// Evento WebSocket `{"type":"cinema","room":…,"op":…}`.
pub fn on_ws(state: &AppState, uid: &str, ev: &Value) {
    let Some(room_id) = ev["room"].as_str() else { return };
    let Some(room) = room_ok(state, room_id, uid) else { return };
    let op = ev["op"].as_str().unwrap_or("get");
    let now = util::now_ms();
    let time = ev["time"].as_f64().filter(|t| t.is_finite() && *t >= 0.0 && *t < 1e7);
    match op {
        "get" => {
            let st = SESSIONS.get(room_id).map(|s| s.clone());
            state.hub.send_to_users(&[uid.to_string()], &json!({ "type": "cinema", "room": room_id, "state": st, "now": now }));
        }
        "start" => {
            // empieza una función (o la reemplaza, solo el líder actual)
            if let Some(s) = SESSIONS.get(room_id) {
                if s.leader != uid && state.hub.is_online(&s.leader) {
                    return;
                }
            }
            let title: String = ev["title"].as_str().unwrap_or("Película").chars().take(120).collect();
            let (url, file_id, kind) = if let Some(fid) = ev["fileId"].as_str().filter(|f| valid_id(f)) {
                let Some(f) = FILES.get(fid) else { return };
                if f.room != room.id {
                    return;
                }
                let name = f.path.file_name().and_then(|n| n.to_str()).unwrap_or_default().to_string();
                (format!("/uploads/cinema_temp/{name}"), Some(fid.to_string()), "file".to_string())
            } else {
                let Some(u) = ev["url"].as_str().map(str::trim) else { return };
                if u.len() > 2000 || !(u.starts_with("https://") || u.starts_with("http://")) || u.contains(['"', '<', '>', ' ']) {
                    return;
                }
                if let Some(id) = youtube_id(u) {
                    // YouTube: se ve con su reproductor (iframe) y se sincroniza igual que un archivo
                    (format!("https://www.youtube.com/watch?v={id}"), None, "youtube".to_string())
                } else {
                    let kind = if u.to_lowercase().split('?').next().unwrap_or("").ends_with(".m3u8") { "hls" } else { "video" };
                    (u.to_string(), None, kind.to_string())
                }
            };
            let prev_file = SESSIONS.get(room_id).and_then(|s| s.file_id.clone());
            let seq = SESSIONS.get(room_id).map(|s| s.seq + 1).unwrap_or(1);
            SESSIONS.insert(
                room.id.clone(),
                Cinema { room: room.id.clone(), leader: uid.to_string(), url, file_id: file_id.clone(), kind, title, playing: false, position: 0.0, updated_at: now, started_at: now, expires_at: now + MAX_SESSION_MS, seq },
            );
            if let Some(pf) = prev_file.filter(|p| Some(p) != file_id.as_ref()) {
                schedule_delete(pf, CLEANUP_AFTER);
            }
            broadcast(state, room_id);
        }
        "play" | "pause" | "seek" | "stop" | "lead" | "claim" => {
            let Some(mut s) = SESSIONS.get_mut(room_id) else { return };
            let is_leader = s.leader == uid;
            match op {
                // el líder se fue: cualquiera de la sala puede tomar el control
                "claim" if !is_leader && !state.hub.is_online(&s.leader) => s.leader = uid.to_string(),
                "lead" if is_leader => {
                    let Some(to) = ev["to"].as_str().filter(|t| state.can_access(&room, t)) else { return };
                    s.leader = to.to_string();
                }
                // ⏩ nadie puede adelantar (ni el líder): solo pausar, reanudar o volver atrás.
                // El segundo que manda el cliente nunca puede quedar por delante del reloj del servidor.
                "play" if is_leader => {
                    let cur = s.now_pos(now);
                    s.position = time.map(|t| t.min(cur)).unwrap_or(cur);
                    s.playing = true;
                }
                "pause" if is_leader => {
                    let cur = s.now_pos(now);
                    s.position = time.map(|t| t.min(cur)).unwrap_or(cur);
                    s.playing = false;
                }
                "seek" if is_leader => {
                    let Some(t) = time else { return };
                    let cur = s.now_pos(now);
                    if t > cur + 1.0 {
                        return;
                    }
                    s.position = t;
                }
                "stop" if is_leader => {
                    drop(s);
                    end_session(state, room_id);
                    return;
                }
                _ => return,
            }
            s.updated_at = now;
            s.seq += 1;
            drop(s);
            broadcast(state, room_id);
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::youtube_id;
    #[test]
    fn youtube_links() {
        let id = Some("dQw4w9WgXcQ".to_string());
        assert_eq!(youtube_id("https://www.youtube.com/watch?v=dQw4w9WgXcQ"), id);
        assert_eq!(youtube_id("https://youtube.com/watch?feature=share&v=dQw4w9WgXcQ&t=30"), id);
        assert_eq!(youtube_id("https://youtu.be/dQw4w9WgXcQ?si=abc"), id);
        assert_eq!(youtube_id("https://m.youtube.com/shorts/dQw4w9WgXcQ"), id);
        assert_eq!(youtube_id("https://www.youtube.com/embed/dQw4w9WgXcQ"), id);
        assert_eq!(youtube_id("https://www.youtube.com/live/dQw4w9WgXcQ?feature=x"), id);
        assert_eq!(youtube_id("https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=x"), id);
        assert_eq!(youtube_id("https://example.com/watch?v=dQw4w9WgXcQ"), None);
        assert_eq!(youtube_id("https://www.youtube.com/watch?v=short"), None);
        assert_eq!(youtube_id("https://notyoutube.com/watch?v=dQw4w9WgXcQ"), None);
    }
}

#[cfg(test)]
mod no_forward {
    use super::Cinema;
    #[test]
    fn position_never_jumps_ahead() {
        let c = Cinema { room: "r".into(), leader: "u".into(), url: String::new(), file_id: None, kind: "video".into(), title: String::new(), playing: true, position: 100.0, updated_at: 0, started_at: 0, expires_at: 0, seq: 0 };
        // a los 5 s de reproducir va por el 105: pedir el 500 queda en 105
        let cur = c.now_pos(5_000);
        assert_eq!(cur, 105.0);
        assert_eq!(500f64.min(cur), 105.0);
        assert_eq!(50f64.min(cur), 50.0); // retroceder sí
    }
}
