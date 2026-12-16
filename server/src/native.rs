//! 📱 Avisos para la app de Android con la app CERRADA (sin Firebase / FCM, gratis).
//!
//! La app nativa (servicio en primer plano `ScListen`) hace "long polling" a
//! GET /api/native/wait?after=N: la petición queda abierta hasta ~25 s y vuelve en cuanto hay
//! un aviso (llamada entrante, llamada terminada, mensaje nuevo). Lo mismo que se manda por
//! Web Push se encola aquí, solo para usuarios con un dispositivo Android escuchando.
use crate::{auth::AuthUser, state::AppState, util};
use axum::{
    extract::{Query, State},
    Json,
};
use dashmap::DashMap;
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::VecDeque,
    sync::{Arc, OnceLock},
    time::Duration,
};
use tokio::sync::Notify;

struct Inbox {
    events: VecDeque<(u64, i64, Value)>,
    next: u64,
    last_poll: i64,
    notify: Arc<Notify>,
}

fn q() -> &'static DashMap<String, Inbox> {
    static Q: OnceLock<DashMap<String, Inbox>> = OnceLock::new();
    Q.get_or_init(DashMap::new)
}

/// Encola un aviso (solo si ese usuario tiene un Android escuchando en los últimos 15 min).
pub fn enqueue(user_id: &str, payload: &Value) {
    let now = util::now_ms();
    if let Some(mut ib) = q().get_mut(user_id) {
        if now - ib.last_poll > 15 * 60_000 {
            return;
        }
        ib.next += 1;
        let id = ib.next;
        ib.events.push_back((id, now, payload.clone()));
        // solo lo reciente (un teléfono que estuvo sin red no recibe 200 avisos viejos)
        while ib.events.len() > 40 || ib.events.front().is_some_and(|e| now - e.1 > 10 * 60_000) {
            ib.events.pop_front();
        }
        ib.notify.notify_waiters();
    }
}

#[derive(Deserialize)]
pub struct WaitQ {
    #[serde(default)]
    after: u64,
}

pub async fn wait(State(_state): State<AppState>, a: AuthUser, Query(w): Query<WaitQ>) -> Json<Value> {
    let uid = a.user.id.clone();
    let now = util::now_ms();
    let notify = {
        let mut ib = q().entry(uid.clone()).or_insert_with(|| Inbox { events: VecDeque::new(), next: now as u64, last_poll: now, notify: Arc::new(Notify::new()) });
        ib.last_poll = now;
        ib.notify.clone()
    };
    let collect = |after: u64| -> (Vec<Value>, u64) {
        let ib = q().get(&uid);
        let Some(ib) = ib else { return (vec![], after) };
        // after=0 (recién arrancado) o de otra "vida" del servidor: no se repite lo viejo
        let after = if after == 0 || after > ib.next { ib.next } else { after };
        let ev: Vec<Value> = ib.events.iter().filter(|e| e.0 > after).map(|e| json!({ "id": e.0, "ts": e.1, "p": e.2 })).collect();
        (ev, ib.next)
    };
    let (ev, next) = collect(w.after);
    if !ev.is_empty() || w.after == 0 {
        return Json(json!({ "events": ev, "next": next }));
    }
    let waiter = notify.notified();
    let _ = tokio::time::timeout(Duration::from_secs(25), waiter).await;
    if let Some(mut ib) = q().get_mut(&uid) {
        ib.last_poll = util::now_ms();
    }
    let (ev, next) = collect(w.after);
    Json(json!({ "events": ev, "next": next }))
}
