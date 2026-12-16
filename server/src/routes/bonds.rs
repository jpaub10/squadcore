//! 🏅 Amistad: mientras más chatean dos personas (en su chat directo) y más hablan por llamada,
//! más sube su nivel de amistad y más medallas ganan. El servidor solo cuenta (nunca lee los
//! mensajes, que van cifrados); las medallas y niveles los calcula la app con estas cifras.
use crate::{auth::AuthUser, models::*, state::AppState, store::BONDS};
use axum::{extract::State, Json};
use serde_json::{json, Value};

/// Día local (Colombia, UTC−5) para las rachas.
fn day(ts: i64) -> i64 {
    (ts - 5 * 3_600_000).div_euclid(86_400_000)
}

fn pair(room: &Room) -> Option<(String, String)> {
    if room.kind != RoomKind::Dm || room.members.len() != 2 || room.members[0] == room.members[1] {
        return None;
    }
    let (x, y) = (room.members[0].clone(), room.members[1].clone());
    Some(if x < y { (x, y) } else { (y, x) })
}

fn with_bond(state: &AppState, room: &Room, f: impl FnOnce(&mut Bond)) {
    let Some((a, b)) = pair(room) else { return };
    let id = format!("{a}|{b}");
    let snapshot = {
        let mut e = state.store.bonds.entry(id.clone()).or_insert_with(|| Bond {
            id: id.clone(),
            a: a.clone(),
            b: b.clone(),
            // lo ya conversado antes de existir el sistema cuenta
            msgs: (room.seq - 1).max(0),
            first_ts: room.created_at,
            ..Default::default()
        });
        f(&mut e);
        e.clone()
    };
    state.store.mark_dirty(BONDS, &id);
    let ev = json!({ "type": "bond", "bond": snapshot });
    state.hub.send_to_user(&a, &ev);
    state.hub.send_to_user(&b, &ev);
}

/// Un mensaje nuevo en un chat directo.
pub fn on_message(state: &AppState, room: &Room, author: &str, ts: i64) {
    with_bond(state, room, |b| {
        b.msgs += 1;
        let d = day(ts);
        if author == b.a {
            b.msgs_a += 1;
            b.last_day_a = d;
        } else {
            b.msgs_b += 1;
            b.last_day_b = d;
        }
        if b.last_day_a == d && b.last_day_b == d && b.last_both_day != d {
            b.days += 1;
            b.streak = if b.last_both_day == d - 1 { b.streak + 1 } else { 1 };
            b.best_streak = b.best_streak.max(b.streak);
            b.last_both_day = d;
        }
        if b.first_ts == 0 {
            b.first_ts = ts;
        }
        b.last_ts = ts;
    });
}

/// Una llamada contestada en un chat directo.
pub fn on_call(state: &AppState, room: &Room, ms: i64) {
    with_bond(state, room, |b| {
        b.calls += 1;
        b.call_ms += ms.max(0);
    });
}

/// Mis amistades.
pub async fn list(State(state): State<AppState>, a: AuthUser) -> Json<Value> {
    let me = &a.user.id;
    let v: Vec<Bond> = state.store.bonds.iter().filter(|b| &b.a == me || &b.b == me).map(|b| b.clone()).collect();
    Json(json!(v))
}
