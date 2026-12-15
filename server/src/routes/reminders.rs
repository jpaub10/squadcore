use crate::{
    auth::AuthUser,
    error::{bad, AppError, AppResult},
    models::*,
    sanitize,
    state::AppState,
    store::REMINDERS,
    util,
};
use axum::{
    extract::{Path, State},
    Json,
};
use serde::Deserialize;
use serde_json::{json, Value};

fn mine(state: &AppState, id: &str, uid: &str) -> AppResult<Reminder> {
    let r = state.store.reminders.get(id).map(|r| r.clone()).ok_or(AppError::NotFound)?;
    if r.owner_id != uid {
        return Err(AppError::NotFound);
    }
    Ok(r)
}

pub async fn list(State(state): State<AppState>, a: AuthUser) -> Json<Value> {
    let mut v: Vec<Reminder> = state.store.reminders.iter().filter(|r| r.owner_id == a.user.id).map(|r| r.clone()).collect();
    v.sort_by_key(|r| r.due_at);
    Json(json!(v))
}

#[derive(Deserialize)]
pub struct UpsertReq {
    pub title: String,
    #[serde(default)]
    pub notes: String,
    pub room_id: String,
    pub due_at: i64,
    #[serde(default)]
    pub lead_minutes: i64,
    #[serde(default)]
    pub repeat_minutes: i64,
    #[serde(default)]
    pub max_alerts: Option<i64>,
    pub dnd_start: Option<i64>,
    pub dnd_end: Option<i64>,
    #[serde(default)]
    pub tz_offset_min: i64,
    /// título + notas cifrados con la llave de la sala destino (el servidor solo ve la programación)
    pub enc: Option<Enc>,
}

fn validate(state: &AppState, uid: &str, req: &UpsertReq) -> AppResult<()> {
    let room = state.store.rooms.get(&req.room_id).map(|r| r.clone()).ok_or_else(|| bad("chat destino no existe"))?;
    if !state.can_access(&room, uid) {
        return Err(bad("chat destino no existe"));
    }
    if let Some(e) = &req.enc {
        super::keys::valid_enc(e, 8 * 1024)?;
        if !room.e2ee || e.e > room.key_epoch {
            return Err(bad("época de llave desconocida"));
        }
        let ed = super::keys::current_ed(state, uid).ok_or_else(super::keys::stale_keys)?;
        if !crate::sig::verify(&ed, &crate::sig::reminder_signed(&room.id, uid, e), &e.s) {
            return Err(super::keys::stale_keys());
        }
    } else if room.e2ee {
        return Err(bad("este chat está cifrado: actualiza SquadCore"));
    } else if req.title.trim().is_empty() {
        return Err(bad("título requerido"));
    }
    if !(0..=60 * 24 * 30).contains(&req.lead_minutes) || !(0..=60 * 24 * 365).contains(&req.repeat_minutes) {
        return Err(bad("anticipación/frecuencia fuera de rango"));
    }
    for m in [req.dnd_start, req.dnd_end].into_iter().flatten() {
        if !(0..1440).contains(&m) {
            return Err(bad("ventana No Molestar inválida"));
        }
    }
    if !(-14 * 60..=14 * 60).contains(&req.tz_offset_min) {
        return Err(bad("zona horaria inválida"));
    }
    Ok(())
}

fn apply(r: &mut Reminder, req: UpsertReq) {
    if req.enc.is_some() {
        r.title = String::new();
        r.notes = String::new();
    } else {
        r.title = sanitize::plain(req.title.trim(), 120);
        r.notes = sanitize::plain(&req.notes, 1000);
    }
    r.enc = req.enc;
    r.room_id = req.room_id;
    r.due_at = req.due_at;
    r.lead_minutes = req.lead_minutes;
    r.repeat_minutes = req.repeat_minutes;
    r.max_alerts = req.max_alerts.unwrap_or(if req.repeat_minutes > 0 { 3 } else { 1 }).clamp(1, 100);
    r.dnd_start = req.dnd_start;
    r.dnd_end = req.dnd_end;
    r.tz_offset_min = req.tz_offset_min;
    r.sent_count = 0;
    r.done = false;
    r.next_fire_at = (r.due_at - r.lead_minutes * 60_000).max(util::now_ms());
}

pub async fn create(State(state): State<AppState>, a: AuthUser, Json(req): Json<UpsertReq>) -> AppResult<Json<Value>> {
    validate(&state, &a.user.id, &req)?;
    if state.store.reminders.iter().filter(|r| r.owner_id == a.user.id).count() >= 500 {
        return Err(bad("máximo 500 recordatorios"));
    }
    let now = util::now_ms();
    let mut r = Reminder {
        id: util::new_id(),
        owner_id: a.user.id.clone(),
        title: String::new(),
        notes: String::new(),
        room_id: String::new(),
        due_at: 0,
        lead_minutes: 0,
        repeat_minutes: 0,
        max_alerts: 1,
        sent_count: 0,
        dnd_start: None,
        dnd_end: None,
        tz_offset_min: 0,
        next_fire_at: 0,
        done: false,
        created_at: now,
        enc: None,
    };
    apply(&mut r, req);
    state.store.save_reminder(r.clone()).await?;
    Ok(Json(json!(r)))
}

pub async fn update(State(state): State<AppState>, a: AuthUser, Path(id): Path<String>, Json(req): Json<UpsertReq>) -> AppResult<Json<Value>> {
    let mut r = mine(&state, &id, &a.user.id)?;
    validate(&state, &a.user.id, &req)?;
    apply(&mut r, req);
    state.store.save_reminder(r.clone()).await?;
    Ok(Json(json!(r)))
}

pub async fn delete(State(state): State<AppState>, a: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    mine(&state, &id, &a.user.id)?;
    state.store.remove(REMINDERS, &id).await?;
    state.store.reminders.remove(&id);
    Ok(Json(json!({ "ok": true })))
}

pub async fn complete(State(state): State<AppState>, a: AuthUser, Path(id): Path<String>) -> AppResult<Json<Value>> {
    let mut r = mine(&state, &id, &a.user.id)?;
    r.done = !r.done;
    if r.done {
        r.next_fire_at = i64::MAX;
    }
    state.store.save_reminder(r.clone()).await?;
    state.hub.send_to_user(&a.user.id, &json!({ "type": "reminder.update", "reminder": r }));
    Ok(Json(json!(r)))
}

#[derive(Deserialize)]
pub struct Snooze {
    #[serde(default = "ten")]
    pub minutes: i64,
}
fn ten() -> i64 {
    10
}

pub async fn snooze(State(state): State<AppState>, a: AuthUser, Path(id): Path<String>, Json(req): Json<Snooze>) -> AppResult<Json<Value>> {
    let mut r = mine(&state, &id, &a.user.id)?;
    let m = req.minutes.clamp(1, 60 * 24 * 7);
    r.done = false;
    r.next_fire_at = util::now_ms() + m * 60_000;
    r.max_alerts = r.max_alerts.max(r.sent_count + 1);
    state.store.save_reminder(r.clone()).await?;
    state.hub.send_to_user(&a.user.id, &json!({ "type": "reminder.update", "reminder": r }));
    Ok(Json(json!(r)))
}
