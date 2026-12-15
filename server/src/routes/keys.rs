//! E2EE — el servidor solo guarda material público o ya cifrado:
//! - llaves públicas X25519/Ed25519 de cada usuario,
//! - la bóveda de llaves privadas cifrada con PBKDF2(contraseña) (el servidor no conoce la contraseña),
//! - las llaves de sala envueltas (ECIES + firma) para cada miembro, por época.
//! El servidor decide QUIÉN puede recibir una llave (miembros actuales), nunca la ve en claro.
use crate::{
    auth::{self, AuthUser},
    error::{bad, AppError, AppResult},
    models::*,
    state::AppState,
    util,
};
use axum::{
    extract::{Path, State},
    Json,
};
use once_cell::sync::Lazy;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;

/// Serializa las operaciones de llaves (rotaciones concurrentes de varios clientes).
static KEY_LOCK: Lazy<tokio::sync::Mutex<()>> = Lazy::new(|| tokio::sync::Mutex::new(()));
const MAX_EPOCHS: usize = 300;

pub fn valid_enc(e: &Enc, max_ct: usize) -> AppResult<()> {
    let ok = e.v == 1 && e.e >= 1 && util::b64_len_ok(&e.n, 12, 12) && util::b64_len_ok(&e.c, 17, max_ct + 16) && util::b64_len_ok(&e.s, 64, 64);
    if !ok {
        return Err(bad("payload cifrado inválido"));
    }
    Ok(())
}

fn valid_wrapped(w: &Wrapped) -> bool {
    util::b64_len_ok(&w.epk, 32, 32) && util::b64_len_ok(&w.n, 12, 12) && util::b64_len_ok(&w.c, 48, 48) && util::b64_len_ok(&w.s, 64, 64) && w.by.len() <= 64
}

#[derive(Deserialize)]
pub struct VaultReq {
    pub v: u8,
    pub kdf: String,
    pub iter: u32,
    pub salt: String,
    pub n: String,
    pub c: String,
}

pub async fn store_vault(state: &AppState, uid: &str, v: VaultReq) -> AppResult<()> {
    let ok = v.v == 1 && v.kdf == "pbkdf2-sha256" && (100_000..=5_000_000).contains(&v.iter) && util::b64_len_ok(&v.salt, 16, 32) && util::b64_len_ok(&v.n, 12, 12) && util::b64_len_ok(&v.c, 64, 4096);
    if !ok {
        return Err(bad("bóveda inválida"));
    }
    state
        .store
        .save_vault(Vault { user_id: uid.to_string(), v: v.v, kdf: v.kdf, iter: v.iter, salt: v.salt, n: v.n, c: v.c, updated_at: util::now_ms() })
        .await?;
    Ok(())
}

pub async fn get_vault(State(state): State<AppState>, a: AuthUser) -> Json<Value> {
    Json(json!({ "vault": state.store.vaults.get(&a.user.id).map(|v| v.clone()), "keys": a.user.keys }))
}

pub async fn put_vault(State(state): State<AppState>, a: AuthUser, Json(v): Json<VaultReq>) -> AppResult<Json<Value>> {
    if a.user.keys.is_none() {
        return Err(bad("primero registra tus llaves"));
    }
    store_vault(&state, &a.user.id, v).await?;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
pub struct IdentityReq {
    pub x: String,
    pub ed: String,
    pub vault: VaultReq,
    /// requerido para REEMPLAZAR llaves existentes (regenerar): PBKDF2(contraseña)
    #[serde(default)]
    pub auth: String,
}

/// Registra o regenera la identidad E2EE del usuario.
pub async fn put_identity(State(state): State<AppState>, a: AuthUser, Json(req): Json<IdentityReq>) -> AppResult<Json<Value>> {
    if !util::b64_len_ok(&req.x, 32, 32) || !util::b64_len_ok(&req.ed, 32, 32) {
        return Err(bad("llaves públicas inválidas"));
    }
    let _g = KEY_LOCK.lock().await;
    let mut user = state.store.users.get(&a.user.id).map(|u| u.clone()).ok_or(AppError::Unauthorized)?;
    let replacing = user.keys.as_ref().map(|k| k.x != req.x || k.ed != req.ed).unwrap_or(false);
    if replacing {
        // una sesión robada no puede cambiar las llaves en silencio: exige la contraseña
        let ok = !req.auth.is_empty() && user.password_hash.as_deref().map(|h| auth::verify_password(&req.auth, h)).unwrap_or(false);
        if !ok {
            return Err(AppError::Forbidden("confirma tu contraseña para regenerar las llaves".into()));
        }
    }
    store_vault(&state, &user.id, req.vault).await?;
    if replacing {
        // se conserva la llave anterior para que los demás puedan seguir verificando tus mensajes viejos
        if let Some(old) = user.keys.take() {
            user.key_history.retain(|k| k.ed != old.ed);
            user.key_history.push(old);
            let n = user.key_history.len();
            if n > 20 {
                user.key_history.drain(..n - 20);
            }
        }
    }
    user.keys = Some(PubKeys { x: req.x, ed: req.ed, at: util::now_ms() });
    state.store.save_user(user.clone()).await?;

    let rooms: Vec<Room> = state.store.rooms.iter().filter(|r| state.can_access(r, &user.id)).map(|r| r.clone()).collect();
    if replacing {
        // las llaves envueltas para la identidad anterior ya no sirven: se borran para que los
        // demás miembros se las vuelvan a compartir, y las salas rotan (la llave vieja pudo filtrarse)
        for r in &rooms {
            if let Some(mut k) = state.store.room_keys.get(&r.id).map(|k| k.clone()) {
                for ep in k.epochs.values_mut() {
                    ep.wrapped.remove(&user.id);
                }
                state.store.save_room_keys(k).await?;
            }
            if r.e2ee {
                if let Some(mut x) = state.store.rooms.get_mut(&r.id) {
                    x.rekey = true;
                }
                state.store.mark_dirty(crate::store::ROOMS, &r.id);
            }
        }
    }
    state.hub.broadcast(&json!({ "type": "user.update", "user": state.public_user(&user) }));
    state.hub.broadcast(&json!({ "type": "keys.update", "user_id": user.id }));
    Ok(Json(json!({ "ok": true, "replaced": replacing })))
}

/// Error que el cliente reconoce: este dispositivo usa una identidad que ya no es la publicada.
pub fn stale_keys() -> AppError {
    AppError::Conflict("__stale_keys__".into())
}

/// Ed25519 publicada actualmente por el usuario.
pub fn current_ed(state: &AppState, uid: &str) -> Option<String> {
    state.store.users.get(uid).and_then(|u| u.keys.as_ref().map(|k| k.ed.clone()))
}

/// ¿La llave envuelta está firmada por la identidad ACTUAL de quien la compartió? (para escribir)
fn wrap_ok(state: &AppState, room: &str, epoch: i64, to: &str, w: &Wrapped) -> bool {
    current_ed(state, &w.by).map(|ed| crate::sig::verify(&ed, &crate::sig::wrap_signed(room, epoch, to, w), &w.s)).unwrap_or(false)
}

/// ¿Firmada por la identidad actual O por una anterior del mismo usuario? (para leer: un sobre que
/// era válido cuando se creó lo sigue siendo aunque quien lo compartió regenerara sus llaves)
fn wrap_valid(state: &AppState, room: &str, epoch: i64, to: &str, w: &Wrapped) -> bool {
    let Some(u) = state.store.users.get(&w.by) else { return false };
    let msg = crate::sig::wrap_signed(room, epoch, to, w);
    u.keys.iter().chain(u.key_history.iter()).any(|k| crate::sig::verify(&k.ed, &msg, &w.s))
}

#[derive(Deserialize)]
pub struct HistoryReq {
    pub x: String,
    pub ed: String,
    /// firma con la llave ANTIGUA de "sc-keyhist-v1|uid|x|ed" (prueba de posesión)
    pub s: String,
}

/// Un dispositivo con la identidad anterior la publica como histórica (para verificar mensajes viejos).
pub async fn add_history(State(state): State<AppState>, a: AuthUser, Json(req): Json<HistoryReq>) -> AppResult<Json<Value>> {
    if !util::b64_len_ok(&req.x, 32, 32) || !util::b64_len_ok(&req.ed, 32, 32) {
        return Err(bad("llaves públicas inválidas"));
    }
    if !crate::sig::verify(&req.ed, &format!("sc-keyhist-v1|{}|{}|{}", a.user.id, req.x, req.ed), &req.s) {
        return Err(AppError::Forbidden("firma inválida".into()));
    }
    let _g = KEY_LOCK.lock().await;
    let mut user = state.store.users.get(&a.user.id).map(|u| u.clone()).ok_or(AppError::Unauthorized)?;
    let known = user.keys.as_ref().map(|k| k.ed == req.ed).unwrap_or(false) || user.key_history.iter().any(|k| k.ed == req.ed);
    if !known {
        user.key_history.push(PubKeys { x: req.x, ed: req.ed, at: util::now_ms() });
        let n = user.key_history.len();
        if n > 20 {
            user.key_history.drain(..n - 20);
        }
        state.store.save_user(user.clone()).await?;
        state.hub.broadcast(&json!({ "type": "user.update", "user": state.public_user(&user) }));
    }
    Ok(Json(json!({ "ok": true, "added": !known })))
}

/// Llaves de todas las salas accesibles: mis llaves envueltas + quién necesita que se las compartan.
pub async fn room_keys(State(state): State<AppState>, a: AuthUser) -> Json<Value> {
    let me = &a.user.id;
    let list: Vec<Value> = state
        .store
        .rooms
        .iter()
        .filter(|r| state.can_access(r, me))
        .map(|r| {
            let keys = state.store.room_keys.get(&r.id).map(|k| k.clone()).unwrap_or_default();
            let audience: Vec<String> = state
                .room_audience(&r)
                .into_iter()
                .filter(|u| state.store.users.get(u).map(|x| x.keys.is_some()).unwrap_or(false))
                .collect();
            let has = |ep: &KeyEpoch, e: i64, u: &str| ep.wrapped.get(u).map(|w| wrap_valid(&state, &r.id, e, u, w)).unwrap_or(false);
            let mine: HashMap<i64, &Wrapped> = keys.epochs.iter().filter(|(e, ep)| has(ep, **e, me)).filter_map(|(e, ep)| ep.wrapped.get(me).map(|w| (*e, w))).collect();
            let mut missing: HashMap<&str, Vec<i64>> = HashMap::new();
            for (e, ep) in &keys.epochs {
                if !has(ep, *e, me) {
                    continue; // solo puedo compartir épocas que tengo
                }
                for u in &audience {
                    if !has(ep, *e, u) {
                        missing.entry(u.as_str()).or_default().push(*e);
                    }
                }
            }
            json!({ "room_id": r.id, "epoch": r.key_epoch, "e2ee": r.e2ee, "rekey": r.rekey, "mine": mine, "missing": missing, "members": audience })
        })
        .collect();
    Json(json!(list))
}

#[derive(Deserialize)]
pub struct PutKeys {
    pub epoch: i64,
    pub wrapped: HashMap<String, Wrapped>,
}

/// Crea una época nueva (rotación) o comparte épocas existentes con miembros que no las tienen.
pub async fn put_room_keys(State(state): State<AppState>, a: AuthUser, Path(id): Path<String>, Json(req): Json<PutKeys>) -> AppResult<Json<Value>> {
    let room = state.store.rooms.get(&id).map(|r| r.clone()).ok_or(AppError::NotFound)?;
    if !state.can_access(&room, &a.user.id) {
        return Err(AppError::NotFound);
    }
    if a.user.keys.is_none() {
        return Err(bad("registra tus llaves E2EE primero"));
    }
    if req.wrapped.is_empty() || req.wrapped.len() > 500 {
        return Err(bad("lista de llaves inválida"));
    }
    let audience = state.room_audience(&room);
    for (uid, w) in &req.wrapped {
        if !valid_wrapped(w) || w.by != a.user.id {
            return Err(bad("llave envuelta inválida"));
        }
        // firmada con mi identidad publicada: un dispositivo desactualizado no puede repartir llaves inútiles
        if !wrap_ok(&state, &id, req.epoch, uid, w) {
            return Err(stale_keys());
        }
        // anti-IDOR: solo miembros actuales con llaves pueden recibir la llave de sala
        let ok = audience.contains(uid) && state.store.users.get(uid).map(|u| u.keys.is_some()).unwrap_or(false);
        if !ok {
            return Err(AppError::Forbidden("solo se puede compartir la llave con miembros de la sala".into()));
        }
    }

    let _g = KEY_LOCK.lock().await;
    let current = state.store.rooms.get(&id).map(|r| r.key_epoch).unwrap_or(0);
    let mut keys = state.store.room_keys.get(&id).map(|k| k.clone()).unwrap_or(RoomKeys { room_id: id.clone(), ..Default::default() });
    let added;
    if req.epoch == current + 1 {
        if !req.wrapped.contains_key(&a.user.id) {
            return Err(bad("la nueva llave debe incluirte"));
        }
        if keys.epochs.len() >= MAX_EPOCHS {
            return Err(bad("esta sala alcanzó el máximo de rotaciones de llave"));
        }
        added = req.wrapped.len();
        keys.epochs.insert(req.epoch, KeyEpoch { created_by: a.user.id.clone(), created_at: util::now_ms(), wrapped: req.wrapped });
        state.store.save_room_keys(keys).await?;
        let snapshot = {
            let mut r = state.store.rooms.get_mut(&id).ok_or(AppError::NotFound)?;
            r.key_epoch = req.epoch;
            r.e2ee = true;
            r.rekey = false;
            r.clone()
        };
        state.store.save_room(snapshot).await?;
    } else if req.epoch >= 1 && req.epoch <= current {
        let ep = keys.epochs.get_mut(&req.epoch).ok_or_else(|| bad("época inexistente"))?;
        // compartir con otros exige tener la época; re-envolverla solo para uno mismo (tras regenerar
        // la identidad) se permite: solo puede ocupar TU hueco vacío, nunca el de otro miembro
        let only_self = req.wrapped.len() == 1 && req.wrapped.contains_key(&a.user.id);
        let holds = ep.wrapped.get(&a.user.id).map(|w| wrap_valid(&state, &id, req.epoch, &a.user.id, w)).unwrap_or(false);
        if !holds && !only_self {
            return Err(AppError::Forbidden("no tienes esa época".into()));
        }
        // carrera de rotación: dos dispositivos crean "la época N" a la vez y el segundo cae aquí con
        // SU propia llave. Si ya tengo un sobre válido, intentar poner otro mío es una rotación perdida.
        if holds && req.wrapped.contains_key(&a.user.id) {
            return Err(AppError::Conflict(format!("época desactualizada (actual: {current})")));
        }
        // nunca se sobrescribe una llave válida que otro miembro ya tiene; sí se reemplazan las
        // "muertas" (firmadas por una identidad que ya no es la publicada: no se pueden verificar)
        let mut n = 0;
        for (uid, w) in req.wrapped {
            let dead = ep.wrapped.get(&uid).map(|old| !wrap_valid(&state, &id, req.epoch, &uid, old)).unwrap_or(true);
            if dead {
                ep.wrapped.insert(uid, w);
                n += 1;
            }
        }
        added = n;
        if n > 0 {
            state.store.save_room_keys(keys).await?;
        }
    } else {
        return Err(AppError::Conflict(format!("época desactualizada (actual: {current})")));
    }
    state.hub.send_to_users(&audience, &json!({ "type": "keys.update", "room_id": id }));
    Ok(Json(json!({ "ok": true, "epoch": req.epoch.max(current), "added": added })))
}

/// Marca para rotación todas las salas de grupo (cambió la membresía: suspensión o baja).
pub fn rekey_groups(state: &AppState) {
    let ids: Vec<String> = state.store.rooms.iter().filter(|r| r.kind == RoomKind::Group && r.e2ee).map(|r| r.id.clone()).collect();
    for id in ids {
        if let Some(mut r) = state.store.rooms.get_mut(&id) {
            r.rekey = true;
        }
        state.store.mark_dirty(crate::store::ROOMS, &id);
    }
    state.hub.broadcast(&json!({ "type": "keys.update" }));
}
