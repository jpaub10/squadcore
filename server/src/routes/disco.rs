//! 🪩 Discoteca: música de YouTube sincronizada en un chat, con cola compartida y votos.
//!
//! - Todos los del chat pueden añadir canciones (uno o varios links a la vez), votar 👍 para subirlas
//!   en la cola, pausar, saltar o quitar. Cada dispositivo reproduce el video de YouTube por su cuenta
//!   y el servidor solo lleva el reloj (canción actual, segundo, reproduciendo) → todos al mismo segundo.
//! - El estado vive en memoria y viaja por el WebSocket (`{"type":"disco"}`), como el Cine.
//! - Quién está escuchando (y si solo música o también en la llamada) se renueva con "join" cada 30 s.
use crate::{models::RoomKind, routes::cinema::youtube_id, state::AppState, util};
use dashmap::DashMap;
use serde::Serialize;
use serde_json::{json, Value};
use std::{collections::HashMap, sync::LazyLock, time::Duration};

const MAX_QUEUE: usize = 150;
/// sin nadie escuchando durante esto → se borra la discoteca
const IDLE_MS: i64 = 30 * 60_000;
/// "join" se renueva cada 30 s; pasado esto se da por ido
const LISTENER_TTL_MS: i64 = 75_000;

#[derive(Clone, Serialize)]
pub struct Track {
    pub id: String,
    pub yt: String,
    pub title: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub author: String,
    pub by: String,
    pub votes: Vec<String>,
    pub added: i64,
}

#[derive(Clone, Serialize)]
pub struct Listener {
    /// "music" (solo música) | "call" (música + llamada)
    pub mode: String,
    #[serde(skip)]
    pub seen: i64,
}

#[derive(Clone, Serialize)]
pub struct Disco {
    pub room: String,
    pub now: Option<Track>,
    pub queue: Vec<Track>,
    #[serde(rename = "isPlaying")]
    pub playing: bool,
    /// segundo de la canción en `updated_at`
    #[serde(rename = "currentTime")]
    pub position: f64,
    #[serde(rename = "updatedAt")]
    pub updated_at: i64,
    pub listeners: HashMap<String, Listener>,
    /// historial corto (últimas 20) para "volver a poner"
    pub history: Vec<Track>,
    pub seq: u64,
    #[serde(skip)]
    pub last_active: i64,
}

impl Disco {
    fn new(room: &str, now: i64) -> Self {
        Disco { room: room.into(), now: None, queue: vec![], playing: false, position: 0.0, updated_at: now, listeners: HashMap::new(), history: vec![], seq: 0, last_active: now }
    }
    fn now_pos(&self, now: i64) -> f64 {
        if self.playing {
            self.position + (now - self.updated_at).max(0) as f64 / 1000.0
        } else {
            self.position
        }
    }
    /// más votos primero; a igualdad, la que llegó antes
    fn sort(&mut self) {
        self.queue.sort_by(|a, b| b.votes.len().cmp(&a.votes.len()).then(a.added.cmp(&b.added)));
    }
    fn advance(&mut self, now: i64) {
        if let Some(prev) = self.now.take() {
            self.history.insert(0, prev);
            self.history.truncate(20);
        }
        self.sort();
        self.now = if self.queue.is_empty() { None } else { Some(self.queue.remove(0)) };
        self.position = 0.0;
        self.playing = self.now.is_some();
        self.updated_at = now;
    }
}

static DISCOS: LazyLock<DashMap<String, Disco>> = LazyLock::new(DashMap::new);

fn room_ok(state: &AppState, room_id: &str, uid: &str) -> Option<crate::models::Room> {
    let room = state.store.rooms.get(room_id).map(|r| r.clone())?;
    (state.can_access(&room, uid) && room.kind != RoomKind::SelfChat && !room.voice).then_some(room)
}

fn view(d: &Disco, now: i64) -> Value {
    let mut d = d.clone();
    d.listeners.retain(|_, l| now - l.seen < LISTENER_TTL_MS);
    json!(d)
}

fn broadcast(state: &AppState, room_id: &str) {
    let Some(room) = state.store.rooms.get(room_id).map(|r| r.clone()) else { return };
    let now = util::now_ms();
    let st = DISCOS.get(room_id).map(|d| view(&d, now));
    state.hub.send_to_users(&state.room_audience(&room), &json!({ "type": "disco", "room": room_id, "state": st, "now": now }));
}

/// Título y canal de un video de YouTube (oEmbed público, sin API key).
pub async fn youtube_meta(state: &AppState, id: &str) -> Option<(String, String)> {
    let url = format!("https://www.youtube.com/oembed?format=json&url=https://www.youtube.com/watch?v={id}");
    let r = state.http.get(url).timeout(Duration::from_secs(6)).send().await.ok()?;
    if !r.status().is_success() {
        return None;
    }
    let v: Value = r.json().await.ok()?;
    let clean = |s: &str, n: usize| s.chars().filter(|c| !c.is_control()).take(n).collect::<String>();
    Some((clean(v["title"].as_str()?, 140), clean(v["author_name"].as_str().unwrap_or(""), 80)))
}

/// Limpia discotecas sin oyentes.
pub fn spawn() {
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(300));
        loop {
            tick.tick().await;
            let now = util::now_ms();
            DISCOS.retain(|_, d| now - d.last_active < IDLE_MS || d.listeners.values().any(|l| now - l.seen < LISTENER_TTL_MS));
        }
    });
}

/// Evento WebSocket `{"type":"disco","room":…,"op":…}`.
pub fn on_ws(state: &AppState, uid: &str, ev: &Value) {
    let Some(room_id) = ev["room"].as_str() else { return };
    let Some(room) = room_ok(state, room_id, uid) else { return };
    let op = ev["op"].as_str().unwrap_or("get");
    let now = util::now_ms();
    if op == "get" {
        let st = DISCOS.get(room_id).map(|d| view(&d, now));
        state.hub.send_to_users(&[uid.to_string()], &json!({ "type": "disco", "room": room_id, "state": st, "now": now }));
        return;
    }
    if op == "add" {
        // uno o varios links (separados por espacios o saltos de línea)
        let text: String = ev["url"].as_str().unwrap_or("").chars().take(4000).collect();
        let ids: Vec<String> = text.split_whitespace().filter_map(youtube_id).take(25).collect();
        if ids.is_empty() {
            state.hub.send_to_users(&[uid.to_string()], &json!({ "type": "disco_error", "room": room_id, "error": "Pega un link de YouTube (watch, youtu.be, shorts o music.youtube.com)" }));
            return;
        }
        let (state2, uid2, room2) = (state.clone(), uid.to_string(), room.id.clone());
        tokio::spawn(async move {
            for yt in ids {
                let (title, author) = youtube_meta(&state2, &yt).await.unwrap_or_else(|| ("Canción de YouTube".into(), String::new()));
                let now = util::now_ms();
                let mut d = DISCOS.entry(room2.clone()).or_insert_with(|| Disco::new(&room2, now));
                if d.queue.len() >= MAX_QUEUE {
                    break;
                }
                let t = Track { id: util::new_id(), yt, title, author, by: uid2.clone(), votes: vec![], added: now };
                d.last_active = now;
                if d.now.is_none() {
                    d.now = Some(t);
                    d.position = 0.0;
                    d.playing = true;
                    d.updated_at = now;
                } else {
                    d.queue.push(t);
                    d.sort();
                }
                d.seq += 1;
                drop(d);
                broadcast(&state2, &room2);
            }
        });
        return;
    }
    let time = ev["time"].as_f64().filter(|t| t.is_finite() && *t >= 0.0 && *t < 1e6);
    let id = ev["id"].as_str().unwrap_or("");
    let mut d = DISCOS.entry(room.id.clone()).or_insert_with(|| Disco::new(&room.id, now));
    d.last_active = now;
    match op {
        "join" => {
            let mode = if ev["mode"].as_str() == Some("call") { "call" } else { "music" };
            let fresh = d.listeners.get(uid).map(|l| l.mode != mode || now - l.seen > LISTENER_TTL_MS).unwrap_or(true);
            d.listeners.insert(uid.to_string(), Listener { mode: mode.into(), seen: now });
            if !fresh {
                return; // solo renovar: no hace falta avisar a todos
            }
        }
        "leave" => {
            if d.listeners.remove(uid).is_none() {
                return;
            }
        }
        "play" | "pause" => {
            if d.now.is_none() {
                return;
            }
            d.position = time.unwrap_or_else(|| d.now_pos(now));
            d.playing = op == "play";
            d.updated_at = now;
        }
        "seek" => {
            let Some(t) = time else { return };
            if d.now.is_none() {
                return;
            }
            d.position = t;
            d.updated_at = now;
        }
        // "ended" llega de cada dispositivo al terminar: solo cuenta el primero (mismo id que la actual)
        "skip" | "ended" => {
            if d.now.as_ref().map(|t| t.id.as_str()) != Some(id) {
                return;
            }
            d.advance(now);
        }
        "vote" => {
            let Some(t) = d.queue.iter_mut().find(|t| t.id == id) else { return };
            if let Some(i) = t.votes.iter().position(|v| v == uid) {
                t.votes.remove(i);
            } else {
                t.votes.push(uid.to_string());
            }
            d.sort();
        }
        "remove" => {
            let before = d.queue.len();
            d.queue.retain(|t| t.id != id);
            if d.queue.len() == before {
                return;
            }
        }
        // poner ya una de la cola o del historial
        "playnow" => {
            let t = if let Some(i) = d.queue.iter().position(|t| t.id == id) {
                d.queue.remove(i)
            } else if let Some(t) = d.history.iter().find(|t| t.id == id).cloned() {
                Track { id: util::new_id(), by: uid.to_string(), votes: vec![], added: now, ..t }
            } else {
                return;
            };
            if let Some(prev) = d.now.take() {
                d.history.insert(0, prev);
                d.history.truncate(20);
            }
            d.now = Some(t);
            d.position = 0.0;
            d.playing = true;
            d.updated_at = now;
        }
        "clear" => {
            if d.queue.is_empty() {
                return;
            }
            d.queue.clear();
        }
        _ => return,
    }
    d.seq += 1;
    drop(d);
    broadcast(state, &room.id);
}

#[cfg(test)]
mod tests {
    use super::*;
    fn t(id: &str, votes: usize, added: i64) -> Track {
        Track { id: id.into(), yt: "x".into(), title: id.into(), author: String::new(), by: "u".into(), votes: (0..votes).map(|i| format!("v{i}")).collect(), added }
    }
    #[test]
    fn queue_order_and_advance() {
        let mut d = Disco::new("r", 0);
        d.queue = vec![t("a", 0, 1), t("b", 2, 3), t("c", 2, 2), t("d", 0, 0)];
        d.advance(10);
        assert_eq!(d.now.as_ref().unwrap().id, "c"); // 2 votos y llegó antes que b
        assert!(d.playing);
        d.advance(20);
        assert_eq!(d.now.as_ref().unwrap().id, "b");
        assert_eq!(d.history[0].id, "c");
        d.advance(30);
        assert_eq!(d.now.as_ref().unwrap().id, "d");
        d.advance(40);
        d.advance(50);
        assert!(d.now.is_none() && !d.playing);
    }
}
