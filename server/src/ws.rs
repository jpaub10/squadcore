use crate::{auth, models::*, state::AppState, util};
use axum::{
    extract::{
        ws::{Message as WsMsg, WebSocket, WebSocketUpgrade},
        Query, State,
    },
    http::HeaderMap,
    response::{IntoResponse, Response},
};
use dashmap::DashMap;
use futures::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::{json, Value};
use std::time::Duration;
use tokio::sync::mpsc;

pub enum Out {
    Text(String),
    Close,
}

struct Conn {
    id: String,
    session_id: String,
    tx: mpsc::UnboundedSender<Out>,
}

#[derive(Default)]
pub struct Hub {
    conns: DashMap<String, Vec<Conn>>,
    /// sala → participantes de su llamada de voz/video (ver voice.rs)
    pub voice: DashMap<String, Vec<crate::voice::VoiceMember>>,
    /// sala → llamada en curso (para el registro "📞 Llamada · 5:23" en el chat)
    pub calls: DashMap<String, crate::voice::CallSession>,
    /// usuario → actividad actual (🎮/🎵), solo en memoria
    pub activities: DashMap<String, serde_json::Value>,
}

impl Hub {
    pub fn is_online(&self, uid: &str) -> bool {
        self.conns.get(uid).map(|v| !v.is_empty()).unwrap_or(false)
    }

    pub fn online_ids(&self) -> Vec<String> {
        self.conns.iter().filter(|e| !e.value().is_empty()).map(|e| e.key().clone()).collect()
    }

    pub fn send_to_user(&self, uid: &str, ev: &Value) {
        if let Some(conns) = self.conns.get(uid) {
            let s = ev.to_string();
            for c in conns.iter() {
                let _ = c.tx.send(Out::Text(s.clone()));
            }
        }
    }

    /// Envía a una conexión concreta (señalización WebRTC punto a punto).
    pub fn send_to_conn(&self, uid: &str, conn_id: &str, ev: &Value) {
        if let Some(conns) = self.conns.get(uid) {
            if let Some(c) = conns.iter().find(|c| c.id == conn_id) {
                let _ = c.tx.send(Out::Text(ev.to_string()));
            }
        }
    }

    /// Envía a todas las conexiones del usuario salvo `except` (otra pestaña/dispositivo mío).
    pub fn send_to_user_except(&self, uid: &str, except: &str, ev: &Value) {
        if let Some(conns) = self.conns.get(uid) {
            let s = ev.to_string();
            for c in conns.iter().filter(|c| c.id != except) {
                let _ = c.tx.send(Out::Text(s.clone()));
            }
        }
    }

    pub fn send_to_users(&self, uids: &[String], ev: &Value) {
        for u in uids {
            self.send_to_user(u, ev);
        }
    }

    pub fn broadcast(&self, ev: &Value) {
        let s = ev.to_string();
        for e in self.conns.iter() {
            for c in e.value() {
                let _ = c.tx.send(Out::Text(s.clone()));
            }
        }
    }

    pub fn kick_session(&self, sid: &str) {
        for e in self.conns.iter() {
            for c in e.value().iter().filter(|c| c.session_id == sid) {
                let _ = c.tx.send(Out::Text(json!({"type":"session.revoked"}).to_string()));
                let _ = c.tx.send(Out::Close);
            }
        }
    }

    pub fn kick_user(&self, uid: &str) {
        if let Some(conns) = self.conns.get(uid) {
            for c in conns.iter() {
                let _ = c.tx.send(Out::Text(json!({"type":"session.revoked"}).to_string()));
                let _ = c.tx.send(Out::Close);
            }
        }
    }

    fn add(&self, uid: &str, c: Conn) -> bool {
        let mut e = self.conns.entry(uid.to_string()).or_default();
        let first = e.is_empty();
        e.push(c);
        first
    }

    fn remove(&self, uid: &str, conn_id: &str) -> bool {
        let mut gone = false;
        if let Some(mut e) = self.conns.get_mut(uid) {
            e.retain(|c| c.id != conn_id);
            gone = e.is_empty();
        }
        if gone {
            self.conns.remove_if(uid, |_, v| v.is_empty());
        }
        gone
    }
}

#[derive(Deserialize)]
pub struct WsQuery {
    token: Option<String>,
}

pub async fn ws_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<WsQuery>,
    ws: WebSocketUpgrade,
) -> Response {
    // Cookie HttpOnly (web/PWA) o token en query (Tauri, donde no hay cabeceras en WS del navegador)
    let token = auth::token_from_headers(&headers).or(q.token);
    let Some(token) = token else { return crate::error::AppError::Unauthorized.into_response() };
    let (user, session) = match auth::authenticate(&state, &token) {
        Ok(x) => x,
        Err(e) => return e.into_response(),
    };
    ws.max_message_size(64 * 1024)
        .on_upgrade(move |socket| run(socket, state, user, session))
}

async fn run(socket: WebSocket, state: AppState, user: User, session: Session) {
    let (mut sink, mut stream) = socket.split();
    let (tx, mut rx) = mpsc::unbounded_channel::<Out>();
    let conn_id = util::new_id();
    let uid = user.id.clone();
    let first = state.hub.add(&uid, Conn { id: conn_id.clone(), session_id: session.id.clone(), tx: tx.clone() });

    let _ = tx.send(Out::Text(
        json!({ "type": "hello", "user_id": uid, "conn": conn_id, "online": visible_online(&state, &user), "voice": crate::voice::snapshot(&state, &uid), "version": env!("CARGO_PKG_VERSION") }).to_string(),
    ));
    if first && !user.presence.invisible() {
        state.hub.send_to_users(&state.user_audience(&uid), &json!({ "type": "presence", "user_id": uid, "online": true }));
    }

    // límite de señalización WebRTC por conexión (ventana de 10 s)
    let mut rtc_window = (util::now_ms(), 0u32);
    let mut voice_window = (util::now_ms(), 0u32);

    let mut writer = tokio::spawn(async move {
        let mut ping = tokio::time::interval(Duration::from_secs(25));
        loop {
            tokio::select! {
                m = rx.recv() => match m {
                    Some(Out::Text(s)) => if sink.send(WsMsg::Text(s.into())).await.is_err() { break },
                    Some(Out::Close) | None => {
                        // código explícito: algunos proxies (Render/Cloudflare) no reenvían Close vacíos
                        let frame = axum::extract::ws::CloseFrame { code: 4001, reason: "session revoked".into() };
                        let _ = sink.send(WsMsg::Close(Some(frame))).await;
                        let _ = sink.flush().await;
                        break;
                    }
                },
                _ = ping.tick() => if sink.send(WsMsg::Ping(Vec::new().into())).await.is_err() { break },
            }
        }
    });

    loop {
        // si el escritor termina (Close por revocación/kick), cerramos también la lectura
        // para soltar el socket sin esperar a que el cliente responda (proxies como Render).
        let msg = tokio::select! {
            m = stream.next() => match m { Some(Ok(m)) => m, _ => break },
            _ = &mut writer => {
                // margen breve para que el cliente complete el handshake de cierre
                let _ = tokio::time::timeout(Duration::from_secs(3), async {
                    while let Some(Ok(m)) = stream.next().await {
                        if matches!(m, WsMsg::Close(_)) { break }
                    }
                }).await;
                break;
            }
        };
        let text = match msg {
            WsMsg::Text(t) => t.to_string(),
            WsMsg::Close(_) => break,
            _ => continue,
        };
        // revalidar sesión en cada evento (revocación inmediata)
        let still_valid = state
            .store
            .sessions
            .get(&session.id)
            .map(|s| !s.revoked && s.expires_at > util::now_ms())
            .unwrap_or(false);
        if !still_valid {
            break;
        }
        let Ok(ev) = serde_json::from_str::<Value>(&text) else { continue };
        match ev["type"].as_str() {
            Some("ping") => {
                let _ = tx.send(Out::Text(json!({"type":"pong","ts":util::now_ms()}).to_string()));
            }
            Some("rtc") => {
                // Señalización P2P (WebRTC) para transferir adjuntos cifrados entre dispositivos.
                // El servidor solo reenvía SDP/ICE/avisos pequeños entre miembros de la misma sala;
                // el archivo nunca pasa por aquí.
                let now = util::now_ms();
                if now - rtc_window.0 > 10_000 {
                    rtc_window = (now, 0);
                }
                rtc_window.1 += 1;
                // llamadas en malla: SDP + ICE con varios participantes a la vez
                if rtc_window.1 > 800 || text.len() > 24 * 1024 {
                    continue;
                }
                let Some(room_id) = ev["room"].as_str() else { continue };
                let Some(room) = state.store.rooms.get(room_id).map(|r| r.clone()) else { continue };
                if !state.can_access(&room, &uid) {
                    continue;
                }
                let out = json!({ "type": "rtc", "room": room_id, "from": uid, "from_conn": conn_id, "data": ev["data"] });
                match (ev["to"].as_str(), ev["to_conn"].as_str()) {
                    (Some(to), Some(tc)) => {
                        if state.can_access(&room, to) {
                            state.hub.send_to_conn(to, tc, &out);
                        }
                    }
                    (Some(to), None) => {
                        if state.can_access(&room, to) {
                            state.hub.send_to_user_except(to, &conn_id, &out);
                        }
                    }
                    _ => {
                        // a toda la sala (incluidos mis otros dispositivos), menos esta conexión
                        for u in state.room_audience(&room) {
                            state.hub.send_to_user_except(&u, &conn_id, &out);
                        }
                    }
                }
            }
            Some(t @ ("voice_join" | "voice_leave" | "voice_update" | "call_decline")) => {
                let now = util::now_ms();
                if now - voice_window.0 > 10_000 {
                    voice_window = (now, 0);
                }
                voice_window.1 += 1;
                if voice_window.1 > 60 {
                    continue;
                }
                let vid = ev["vid"].as_str().unwrap_or_default();
                let room_id = ev["room"].as_str().unwrap_or_default();
                match t {
                    "voice_join" if crate::voice::valid_vid(vid) => {
                        let res = crate::voice::join(&state, &uid, &conn_id, room_id, vid, crate::voice::Flags::from(&ev)).await;
                        let reply = match res {
                            Ok(()) => json!({ "type": "voice_joined", "room": room_id, "vid": vid }),
                            Err(e) => json!({ "type": "voice_error", "room": room_id, "vid": vid, "error": e }),
                        };
                        let _ = tx.send(Out::Text(reply.to_string()));
                    }
                    "voice_leave" if crate::voice::valid_vid(vid) => crate::voice::leave(&state, &uid, vid),
                    "voice_update" if crate::voice::valid_vid(vid) => crate::voice::update(&state, &uid, vid, crate::voice::Flags::from(&ev)),
                    "call_decline" => crate::voice::decline(&state, &uid, room_id),
                    _ => {}
                }
            }
            Some("cinema") => {
                let now = util::now_ms();
                if now - voice_window.0 > 10_000 {
                    voice_window = (now, 0);
                }
                voice_window.1 += 1;
                if voice_window.1 > 60 {
                    continue;
                }
                crate::routes::cinema::on_ws(&state, &uid, &ev);
            }
            Some("disco") => {
                let now = util::now_ms();
                if now - voice_window.0 > 10_000 {
                    voice_window = (now, 0);
                }
                voice_window.1 += 1;
                if voice_window.1 > 60 {
                    continue;
                }
                crate::routes::disco::on_ws(&state, &uid, &ev);
            }
            Some("typing") => {
                let Some(room_id) = ev["room"].as_str() else { continue };
                let Some(room) = state.store.rooms.get(room_id).map(|r| r.clone()) else { continue };
                if !state.can_access(&room, &uid) {
                    continue;
                }
                let audience: Vec<String> = state.room_audience(&room).into_iter().filter(|u| *u != uid).collect();
                state.hub.send_to_users(
                    &audience,
                    &json!({ "type": "typing", "room": room_id, "user_id": uid, "active": ev["active"].as_bool().unwrap_or(true) }),
                );
            }
            _ => {}
        }
    }

    writer.abort();
    crate::voice::on_disconnect(&state, &uid, &conn_id);
    if state.hub.remove(&uid, &conn_id) {
        let now = util::now_ms();
        if let Some(mut u) = state.store.users.get_mut(&uid) {
            u.last_seen = now;
        }
        state.store.mark_dirty(crate::store::USERS, &uid);
        state.hub.activities.remove(&uid);
        let invisible = state.store.users.get(&uid).map(|u| u.presence.invisible()).unwrap_or(false);
        if !invisible {
            state.hub.send_to_users(&state.user_audience(&uid), &json!({ "type": "presence", "user_id": uid, "online": false, "last_seen": now }));
        }
    }
}

/// Presencia filtrada por la matriz de visibilidad.
fn visible_online(state: &AppState, me: &crate::models::User) -> Vec<String> {
    state
        .hub
        .online_ids()
        .into_iter()
        .filter(|id| state.store.users.get(id).map(|u| state.can_see(me, &u) && (u.id == me.id || !u.presence.invisible())).unwrap_or(false))
        .collect()
}
