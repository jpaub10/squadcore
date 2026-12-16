//! 🎟️ Rifas en los chats.
//!
//! Quien la crea pone título y premio (cifrados E2EE en su dispositivo), cuántos ganadores y,
//! si quiere, una hora de sorteo automático. Los miembros del chat se apuntan con un toque.
//! Sorteo verificable: al crearla el servidor genera un secreto y publica solo su hash
//! (SHA-256); al sortear revela el secreto y los ganadores son los `n` participantes con menor
//! SHA-256(secreto:id). Cualquiera puede comprobarlo en su app y nadie puede elegir al ganador.
use crate::{
    auth::AuthUser,
    error::{bad, AppError, AppResult},
    models::*,
    routes::rooms::{post_message, room_for},
    state::AppState,
    store::RAFFLES,
    util,
};
use axum::{
    extract::{Path, State},
    Json,
};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

static LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

fn sha_hex(s: &str) -> String {
    hex::encode(Sha256::digest(s.as_bytes()))
}

/// Orden del sorteo (el mismo cálculo se repite en la app para verificar).
pub fn pick(seed: &str, entrants: &[String], n: usize) -> Vec<String> {
    let mut v: Vec<(String, String)> = entrants.iter().map(|u| (sha_hex(&format!("{seed}:{u}")), u.clone())).collect();
    v.sort();
    v.into_iter().take(n).map(|(_, u)| u).collect()
}

#[derive(Deserialize)]
pub struct CreateReq {
    pub enc: Enc,
    #[serde(default = "one")]
    pub winners: i64,
    #[serde(default)]
    pub ends_at: Option<i64>,
}
fn one() -> i64 {
    1
}

pub async fn create(State(state): State<AppState>, a: AuthUser, Path(room_id): Path<String>, Json(req): Json<CreateReq>) -> AppResult<Json<Value>> {
    let room = room_for(&state, &room_id, &a.user.id)?;
    if !(1..=20).contains(&req.winners) {
        return Err(bad("entre 1 y 20 ganadores"));
    }
    if req.enc.c.len() > 6000 || req.enc.n.len() > 40 || req.enc.s.len() > 200 {
        return Err(bad("rifa demasiado larga"));
    }
    let now = util::now_ms();
    if let Some(t) = req.ends_at {
        if t < now + 30_000 || t > now + 90 * 86_400_000 {
            return Err(bad("la hora del sorteo debe ser futura (máx. 90 días)"));
        }
    }
    let seed = util::random_token(32);
    let id = util::new_id();
    let card = json!({
        "type": "raffle",
        "by": a.user.id,
        "enc": req.enc,
        "winners": req.winners,
        "ends_at": req.ends_at,
        "entrants": [],
        "status": "open",
        "picked": [],
        "commit": sha_hex(&seed),
        "seed": null,
        "drawn_at": null,
    });
    let r = Raffle { id: id.clone(), room_id: room.id.clone(), by: a.user.id.clone(), seed, ends_at: req.ends_at, open: true };
    state.store.persist(RAFFLES, &id, &r).await?;
    state.store.raffles.insert(id.clone(), r);
    let html = crate::sanitize::rich("🎟️ Rifa", 50);
    let m = post_message(&state, &room, &a.user.id, html, None, vec![], false, Some(card), None, Some(id)).await?;
    Ok(Json(json!(m)))
}

async fn update_card(state: &AppState, room: &Room, id: &str, f: impl FnOnce(&mut Value, &mut Message) -> AppResult<()>) -> AppResult<Message> {
    let mut m = state.store.find_message(&room.id, id).await?.ok_or(AppError::NotFound)?;
    let mut card = m.card.clone().filter(|c| c["type"] == "raffle").ok_or(AppError::NotFound)?;
    f(&mut card, &mut m)?;
    m.card = Some(card);
    state.store.update_message(&m).await?;
    state.hub.send_to_users(&state.room_audience(room), &json!({ "type": "message.update", "message": m }));
    Ok(m)
}

/// Apuntarse / salirse.
pub async fn join(State(state): State<AppState>, a: AuthUser, Path((room_id, id)): Path<(String, String)>) -> AppResult<Json<Value>> {
    let room = room_for(&state, &room_id, &a.user.id)?;
    let _g = LOCK.lock().await;
    let uid = a.user.id.clone();
    let m = update_card(&state, &room, &id, |c, _| {
        if c["status"] != "open" {
            return Err(bad("esta rifa ya terminó"));
        }
        let mut list: Vec<String> = serde_json::from_value(c["entrants"].clone()).unwrap_or_default();
        if let Some(p) = list.iter().position(|u| *u == uid) {
            list.remove(p);
        } else {
            if list.len() >= 500 {
                return Err(bad("la rifa está llena"));
            }
            list.push(uid.clone());
        }
        c["entrants"] = json!(list);
        Ok(())
    })
    .await?;
    Ok(Json(json!(m)))
}

/// Sortear ahora (solo quien la creó).
pub async fn draw(State(state): State<AppState>, a: AuthUser, Path((room_id, id)): Path<(String, String)>) -> AppResult<Json<Value>> {
    let room = room_for(&state, &room_id, &a.user.id)?;
    let r = state.store.raffles.get(&id).map(|r| r.clone()).ok_or(AppError::NotFound)?;
    if r.by != a.user.id {
        return Err(AppError::Forbidden("solo quien creó la rifa puede sortearla".into()));
    }
    Ok(Json(json!(do_draw(&state, &room, r).await?)))
}

pub async fn do_draw(state: &AppState, room: &Room, r: Raffle) -> AppResult<Message> {
    let _g = LOCK.lock().await;
    let seed = r.seed.clone();
    let mut result: Option<(Vec<String>, Value)> = None;
    let m = update_card(state, room, &r.id, |c, _| {
        if c["status"] != "open" {
            return Err(bad("esta rifa ya terminó"));
        }
        let list: Vec<String> = serde_json::from_value(c["entrants"].clone()).unwrap_or_default();
        if list.is_empty() {
            return Err(bad("nadie se ha apuntado todavía"));
        }
        let n = c["winners"].as_i64().unwrap_or(1).max(1) as usize;
        let picked = pick(&seed, &list, n);
        c["status"] = json!("drawn");
        c["picked"] = json!(picked);
        c["seed"] = json!(seed);
        c["drawn_at"] = json!(util::now_ms());
        result = Some((picked, c["enc"].clone()));
        Ok(())
    })
    .await?;
    let mut r2 = r.clone();
    r2.open = false;
    state.store.persist(RAFFLES, &r2.id, &r2).await?;
    state.store.raffles.insert(r2.id.clone(), r2);
    if let Some((picked, enc)) = result {
        // anuncio en el chat (sube la conversación y avisa a todos)
        let card = json!({ "type": "raffle_result", "raffle": r.id, "by": r.by, "enc": enc, "picked": picked });
        let names: Vec<String> = picked.iter().map(|u| state.store.users.get(u).map(|x| x.display_name.clone()).unwrap_or_default()).collect();
        let html = crate::sanitize::rich(&format!("🎉 Ganó la rifa: {}", names.join(", ")), 300);
        let _ = post_message(state, room, &r.by, html, None, vec![], false, Some(card), None, None).await;
        state.hub.send_to_users(&state.room_audience(room), &json!({ "type": "raffle.drawn", "room": room.id, "raffle": r.id, "picked": picked }));
    }
    Ok(m)
}

/// Cancelar (solo quien la creó).
pub async fn cancel(State(state): State<AppState>, a: AuthUser, Path((room_id, id)): Path<(String, String)>) -> AppResult<Json<Value>> {
    let room = room_for(&state, &room_id, &a.user.id)?;
    let r = state.store.raffles.get(&id).map(|r| r.clone()).ok_or(AppError::NotFound)?;
    if r.by != a.user.id {
        return Err(AppError::Forbidden("solo quien creó la rifa puede cancelarla".into()));
    }
    let _g = LOCK.lock().await;
    let m = update_card(&state, &room, &id, |c, _| {
        if c["status"] != "open" {
            return Err(bad("esta rifa ya terminó"));
        }
        c["status"] = json!("cancelled");
        Ok(())
    })
    .await?;
    let mut r2 = r;
    r2.open = false;
    state.store.persist(RAFFLES, &r2.id, &r2).await?;
    state.store.raffles.insert(r2.id.clone(), r2);
    Ok(Json(json!(m)))
}

/// Sorteos automáticos vencidos (lo llama el worker).
pub async fn run_due(state: &AppState) {
    let now = util::now_ms();
    let due: Vec<Raffle> = state.store.raffles.iter().filter(|r| r.open && r.ends_at.is_some_and(|t| t <= now)).map(|r| r.clone()).collect();
    for r in due {
        let Some(room) = state.store.rooms.get(&r.room_id).map(|x| x.clone()) else { continue };
        if let Err(e) = do_draw(state, &room, r.clone()).await {
            // sin participantes o ya terminada: se cierra igual
            tracing::info!("rifa {} sin sortear: {e:?}", r.id);
            let _g = LOCK.lock().await;
            let _ = update_card(state, &room, &r.id, |c, _| {
                if c["status"] == "open" {
                    c["status"] = json!("cancelled");
                }
                Ok(())
            })
            .await;
            let mut r2 = r;
            r2.open = false;
            let _ = state.store.persist(RAFFLES, &r2.id, &r2).await;
            state.store.raffles.insert(r2.id.clone(), r2);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pick_is_deterministic_and_unique() {
        let e: Vec<String> = (0..10).map(|i| format!("u{i}")).collect();
        let a = pick("abc", &e, 3);
        assert_eq!(a, pick("abc", &e, 3));
        assert_eq!(a.len(), 3);
        let mut s = a.clone();
        s.sort();
        s.dedup();
        assert_eq!(s.len(), 3);
        assert_ne!(a, pick("abd", &e, 3));
        assert_eq!(pick("x", &e, 50).len(), 10);
    }
}
