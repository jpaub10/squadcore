//! 🔊 Voz / video estilo Discord: estado de quién está en cada llamada.
//!
//! El audio, el video y la pantalla compartida viajan P2P (WebRTC, cifrado DTLS-SRTP) entre los
//! dispositivos; el servidor solo lleva la lista de participantes y reenvía la señalización
//! (mensajes "rtc" de ws.rs). Cada participante se identifica con un `vid` que genera el cliente y
//! sobrevive a reconexiones breves del WebSocket: si la conexión cae, el puesto se guarda 20 s.
use crate::{models::RoomKind, state::AppState, util};
use serde::Serialize;
use serde_json::{json, Value};
use std::time::Duration;

/// Máximo de personas por llamada (malla P2P: cada uno envía a todos).
pub const MAX_PER_ROOM: usize = 12;
/// Tiempo que se guarda el puesto de alguien cuyo WebSocket se cortó.
const GRACE_MS: u64 = 20_000;

#[derive(Clone, Serialize)]
pub struct VoiceMember {
    pub vid: String,
    pub user_id: String,
    pub conn: String,
    pub muted: bool,
    pub deaf: bool,
    pub video: bool,
    pub screen: bool,
    /// está grabando la llamada (todos lo ven: 🔴 REC)
    #[serde(default)]
    pub rec: bool,
    pub since: i64,
    /// reconectando (su WebSocket se cortó hace menos de 20 s)
    pub away: bool,
}

/// Una llamada de principio a fin (para el registro en el chat).
#[derive(Clone, Default)]
pub struct CallSession {
    pub started: i64,
    pub by: String,
    pub answered_at: Option<i64>,
    pub participants: Vec<String>,
    pub video: bool,
    pub declined: bool,
    pub recorded: bool,
}

#[derive(Default, Clone, Copy)]
pub struct Flags {
    pub muted: bool,
    pub deaf: bool,
    pub video: bool,
    pub screen: bool,
    pub rec: bool,
}

impl Flags {
    pub fn from(v: &Value) -> Self {
        Flags {
            muted: v["muted"].as_bool().unwrap_or(false),
            deaf: v["deaf"].as_bool().unwrap_or(false),
            video: v["video"].as_bool().unwrap_or(false),
            screen: v["screen"].as_bool().unwrap_or(false),
            rec: v["rec"].as_bool().unwrap_or(false),
        }
    }
}

pub fn valid_vid(v: &str) -> bool {
    (8..=40).contains(&v.len()) && v.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

pub fn members(state: &AppState, room_id: &str) -> Vec<VoiceMember> {
    state.hub.voice.get(room_id).map(|v| v.clone()).unwrap_or_default()
}

/// Avisa a todos los que pueden ver la sala de quién está en su llamada.
pub fn broadcast(state: &AppState, room_id: &str) {
    let Some(room) = state.store.rooms.get(room_id).map(|r| r.clone()) else { return };
    let ev = json!({ "type": "voice_state", "room": room_id, "members": members(state, room_id) });
    state.hub.send_to_users(&state.room_audience(&room), &ev);
}

/// Saca un `vid` de cualquier llamada en la que esté (al cambiar de canal).
fn remove_vid(state: &AppState, vid: &str, except_room: Option<&str>) -> Vec<String> {
    let mut touched = vec![];
    for mut e in state.hub.voice.iter_mut() {
        if Some(e.key().as_str()) == except_room {
            continue;
        }
        let before = e.len();
        e.retain(|m| m.vid != vid);
        if e.len() != before {
            touched.push(e.key().clone());
        }
    }
    state.hub.voice.retain(|_, v| !v.is_empty());
    touched
}

pub async fn join(state: &AppState, uid: &str, conn: &str, room_id: &str, vid: &str, f: Flags) -> Result<(), String> {
    let room = state.store.rooms.get(room_id).map(|r| r.clone()).ok_or("sala inexistente")?;
    if !state.can_access(&room, uid) {
        return Err("sin acceso".into());
    }
    if room.kind == RoomKind::SelfChat {
        return Err("no hay llamadas en las notas Yo a Yo".into());
    }
    let others = members(state, room_id).iter().filter(|m| m.vid != vid).count();
    if others >= MAX_PER_ROOM {
        return Err(format!("la llamada está llena (máximo {MAX_PER_ROOM})"));
    }
    for r in remove_vid(state, vid, Some(room_id)) {
        broadcast(state, &r);
        finish_if_empty(state, &r);
    }
    let was_empty;
    {
        let mut e = state.hub.voice.entry(room_id.to_string()).or_default();
        was_empty = e.iter().all(|m| m.user_id == uid);
        if let Some(m) = e.iter_mut().find(|m| m.vid == vid) {
            m.conn = conn.to_string();
            m.away = false;
            m.muted = f.muted;
            m.deaf = f.deaf;
            m.video = f.video;
            m.screen = f.screen;
            m.rec = f.rec;
        } else {
            e.push(VoiceMember {
                vid: vid.to_string(),
                user_id: uid.to_string(),
                conn: conn.to_string(),
                muted: f.muted,
                deaf: f.deaf,
                video: f.video,
                screen: f.screen,
                rec: f.rec,
                since: util::now_ms(),
                away: false,
            });
        }
    }
    track(state, room_id, uid, f);
    broadcast(state, room_id);
    // DM: hacer sonar al otro si aún no está en la llamada
    if room.kind == RoomKind::Dm && was_empty {
        if let Some(other) = room.members.iter().find(|m| *m != uid).cloned() {
            ring(state, uid, &other, room_id, f.video);
        }
    }
    Ok(())
}

fn ring(state: &AppState, from: &str, to: &str, room_id: &str, video: bool) {
    let name = state.store.users.get(from).map(|u| u.display_name.clone()).unwrap_or_default();
    let avatar = state.store.users.get(from).and_then(|u| u.avatar_url.clone());
    state.hub.send_to_user(to, &json!({ "type": "call_ring", "room": room_id, "from": from, "video": video }));
    let prefs = state.store.users.get(to).map(|u| u.prefs.clone()).unwrap_or_default();
    if prefs.get("notify").and_then(|v| v.as_str()) == Some("off") {
        return;
    }
    let payload = json!({
        "title": format!("📞 {name} te está llamando"),
        "body": if video { "Videollamada · toca para contestar" } else { "Llamada de voz · toca para contestar" },
        "tag": format!("call:{room_id}"),
        "url": format!("/?room={room_id}&call=1"),
        "room": room_id,
        "icon": avatar,
        "kind": "call",
        "call": true,
        "from_name": name,
        "video": video,
    });
    let state = state.clone();
    let to = to.to_string();
    tokio::spawn(async move { state.push.notify(&state.store, &to, &payload).await });
}

pub fn leave(state: &AppState, uid: &str, vid: &str) {
    let rooms = remove_vid(state, vid, None);
    for r in rooms {
        broadcast(state, &r);
        finish_if_empty(state, &r);
        // DM vacío: que deje de sonar en el otro lado
        if let Some(room) = state.store.rooms.get(&r).map(|x| x.clone()) {
            if room.kind == RoomKind::Dm && members(state, &r).is_empty() {
                for m in room.members.iter().filter(|m| *m != uid) {
                    state.hub.send_to_user(m, &json!({ "type": "call_ended", "room": r }));
                }
            }
        }
    }
}

pub fn update(state: &AppState, uid: &str, vid: &str, f: Flags) {
    let mut rooms = vec![];
    for mut e in state.hub.voice.iter_mut() {
        if let Some(m) = e.iter_mut().find(|m| m.vid == vid && m.user_id == uid) {
            m.muted = f.muted;
            m.deaf = f.deaf;
            m.video = f.video;
            m.screen = f.screen;
            m.rec = f.rec;
            rooms.push(e.key().clone());
        }
    }
    for r in rooms {
        track(state, &r, uid, f);
        broadcast(state, &r);
    }
}

/// Lleva la cuenta de la llamada (quién entró, si hubo video, si se grabó).
fn track(state: &AppState, room_id: &str, uid: &str, f: Flags) {
    let now = util::now_ms();
    let mut s = state.hub.calls.entry(room_id.to_string()).or_insert_with(|| CallSession { started: now, by: uid.to_string(), ..Default::default() });
    if !s.participants.iter().any(|p| p == uid) {
        s.participants.push(uid.to_string());
        crate::native::enqueue(uid, &json!({ "kind": "call_end", "room": room_id }));
    }
    if s.answered_at.is_none() && s.participants.len() > 1 {
        s.answered_at = Some(now);
    }
    s.video |= f.video;
    s.recorded |= f.rec;
}

/// La llamada quedó vacía: publicar en el chat "📞 Llamada · 5:23" (o perdida / rechazada).
/// En los canales de voz no se registra (se entra y se sale todo el tiempo).
fn finish_if_empty(state: &AppState, room_id: &str) {
    if !members(state, room_id).is_empty() {
        return;
    }
    let Some((_, s)) = state.hub.calls.remove(room_id) else { return };
    let Some(room) = state.store.rooms.get(room_id).map(|r| r.clone()) else { return };
    if room.voice {
        return;
    }
    let ended = util::now_ms();
    let duration = s.answered_at.map(|a| ended - a).unwrap_or(0);
    let missed = s.answered_at.is_none();
    // dejar de sonar en los Android con la app cerrada
    for u in &room.members {
        crate::native::enqueue(u, &json!({ "kind": "call_end", "room": room_id, "missed": missed }));
    }
    if !missed && room.kind == RoomKind::Dm {
        crate::routes::bonds::on_call(state, &room, duration);
    }
    let label = if s.video { "Videollamada" } else { "Llamada de voz" };
    let text = if missed {
        if s.declined { format!("📞 {label} rechazada") } else { format!("📞 {label} sin respuesta") }
    } else {
        let secs = duration / 1000;
        let dur = if secs >= 3600 { format!("{}:{:02}:{:02}", secs / 3600, secs / 60 % 60, secs % 60) } else { format!("{}:{:02}", secs / 60, secs % 60) };
        format!("📞 {label} · {dur}")
    };
    let card = json!({
        "type": "call",
        "video": s.video,
        "started": s.started,
        "ended": ended,
        "duration_ms": duration,
        "by": s.by,
        "participants": s.participants,
        "missed": missed,
        "declined": s.declined,
        "recorded": s.recorded,
    });
    let state = state.clone();
    tokio::spawn(async move {
        let html = crate::sanitize::rich(&text, 200);
        if let Err(e) = crate::routes::rooms::post_message(&state, &room, &s.by, html, None, vec![], false, Some(card), None, None).await {
            tracing::warn!("registro de llamada no publicado: {e}");
        }
    });
}

/// Rechazar una llamada entrante: avisa a quienes están en ella.
pub fn decline(state: &AppState, uid: &str, room_id: &str) {
    let Some(room) = state.store.rooms.get(room_id).map(|r| r.clone()) else { return };
    if !state.can_access(&room, uid) {
        return;
    }
    if let Some(mut s) = state.hub.calls.get_mut(room_id) {
        s.declined = true;
    }
    let ev = json!({ "type": "call_declined", "room": room_id, "by": uid });
    for m in members(state, room_id) {
        state.hub.send_to_user(&m.user_id, &ev);
    }
    // mis otros dispositivos dejan de sonar
    state.hub.send_to_user(uid, &json!({ "type": "call_ended", "room": room_id }));
    crate::native::enqueue(uid, &json!({ "kind": "call_end", "room": room_id }));
}

/// El WebSocket se cortó: se guarda el puesto 20 s por si vuelve (la media P2P sigue fluyendo).
pub fn on_disconnect(state: &AppState, uid: &str, conn: &str) {
    let mut rooms = vec![];
    for mut e in state.hub.voice.iter_mut() {
        let mut hit = false;
        for m in e.iter_mut().filter(|m| m.conn == conn && m.user_id == uid) {
            m.away = true;
            hit = true;
        }
        if hit {
            rooms.push(e.key().clone());
        }
    }
    if rooms.is_empty() {
        return;
    }
    for r in &rooms {
        broadcast(state, r);
    }
    let state = state.clone();
    let (uid, conn) = (uid.to_string(), conn.to_string());
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(GRACE_MS)).await;
        let mut gone = vec![];
        for mut e in state.hub.voice.iter_mut() {
            let before = e.len();
            e.retain(|m| !(m.away && m.conn == conn && m.user_id == uid));
            if e.len() != before {
                gone.push(e.key().clone());
            }
        }
        state.hub.voice.retain(|_, v| !v.is_empty());
        for r in gone {
            broadcast(&state, &r);
            finish_if_empty(&state, &r);
            if let Some(room) = state.store.rooms.get(&r).map(|x| x.clone()) {
                if room.kind == RoomKind::Dm && members(&state, &r).is_empty() {
                    for m in room.members.iter().filter(|m| **m != uid) {
                        state.hub.send_to_user(m, &json!({ "type": "call_ended", "room": r }));
                    }
                }
            }
        }
    });
}

/// Llamadas activas que este usuario puede ver (al conectar).
pub fn snapshot(state: &AppState, uid: &str) -> Value {
    let mut out = serde_json::Map::new();
    for e in state.hub.voice.iter() {
        if e.is_empty() {
            continue;
        }
        if let Some(room) = state.store.rooms.get(e.key()) {
            if state.can_access(&room, uid) {
                out.insert(e.key().clone(), json!(e.value()));
            }
        }
    }
    Value::Object(out)
}

/// Servidores ICE para WebRTC: STUN públicos gratuitos y, si se configura, un TURN propio
/// (TURN_URLS / TURN_USERNAME / TURN_CREDENTIAL) para redes que bloquean la conexión directa.
pub fn ice_servers(state: &AppState) -> Value {
    let mut list = vec![
        json!({ "urls": ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] }),
        json!({ "urls": "stun:stun.cloudflare.com:3478" }),
    ];
    if let Some(urls) = &state.cfg.turn_urls {
        let urls: Vec<&str> = urls.split(',').map(|s| s.trim()).filter(|s| s.starts_with("turn:") || s.starts_with("turns:")).collect();
        if !urls.is_empty() {
            list.push(json!({ "urls": urls, "username": state.cfg.turn_username, "credential": state.cfg.turn_credential }));
        }
    }
    json!(list)
}
