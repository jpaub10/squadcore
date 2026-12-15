use crate::{
    error::{AppError, AppResult},
    models::*,
    state::AppState,
    util,
};
use argon2::{
    password_hash::{rand_core::OsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Algorithm, Argon2, Params, Version,
};
use axum::{
    extract::FromRequestParts,
    http::{header, request::Parts, HeaderMap, HeaderValue},
};
use jsonwebtoken::{decode, encode, DecodingKey, EncodingKey, Header, Validation};
use serde::{Deserialize, Serialize};

pub const COOKIE: &str = "sc_session";

fn argon() -> Argon2<'static> {
    // Argon2id, 19 MiB, t=2 (recomendación OWASP)
    Argon2::new(Algorithm::Argon2id, Version::V0x13, Params::new(19 * 1024, 2, 1, None).unwrap())
}

pub fn hash_password(pw: &str) -> anyhow::Result<String> {
    let salt = SaltString::generate(&mut OsRng);
    argon()
        .hash_password(pw.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|e| anyhow::anyhow!("argon2: {e}"))
}

pub fn verify_password(pw: &str, hash: &str) -> bool {
    PasswordHash::new(hash).map(|h| argon().verify_password(pw.as_bytes(), &h).is_ok()).unwrap_or(false)
}

/// Hash señuelo para igualar tiempos cuando el usuario no existe.
pub fn dummy_verify(pw: &str) {
    static DUMMY: once_cell::sync::Lazy<String> = once_cell::sync::Lazy::new(|| hash_password("dummy-password-x").unwrap());
    let _ = verify_password(pw, &DUMMY);
}

pub fn validate_password(pw: &str) -> AppResult<()> {
    if pw.chars().count() < 8 || pw.len() > 256 {
        return Err(AppError::BadRequest("la contraseña debe tener entre 8 y 256 caracteres".into()));
    }
    Ok(())
}

#[derive(Serialize, Deserialize)]
pub struct Claims {
    pub sub: String,
    pub sid: String,
    pub iat: i64,
    pub exp: i64,
}

pub async fn issue_session(state: &AppState, user: &User, ua: &str) -> AppResult<(String, Session)> {
    let now = util::now_ms();
    let exp = now + state.cfg.session_days * 86_400_000;
    let s = Session {
        id: util::new_id(),
        user_id: user.id.clone(),
        created_at: now,
        expires_at: exp,
        revoked: false,
        user_agent: util::clamp_str(ua, 200),
        last_used: now,
    };
    state.store.save_session(s.clone()).await?;
    let claims = Claims { sub: user.id.clone(), sid: s.id.clone(), iat: now / 1000, exp: exp / 1000 };
    let token = encode(&Header::default(), &claims, &EncodingKey::from_secret(state.cfg.jwt_secret.as_bytes()))
        .map_err(|e| anyhow::anyhow!(e))?;
    Ok((token, s))
}

pub fn session_cookie(state: &AppState, token: &str, max_age_secs: i64) -> HeaderValue {
    let same = state.cfg.cookie_samesite.as_str();
    // SameSite=None solo es válido con Secure
    let secure = if state.cfg.cookie_secure || same == "None" { "; Secure" } else { "" };
    HeaderValue::from_str(&format!(
        "{COOKIE}={token}; HttpOnly; SameSite={same}; Path=/; Max-Age={max_age_secs}{secure}"
    ))
    .unwrap()
}

pub fn token_from_headers(h: &HeaderMap) -> Option<String> {
    if let Some(v) = h.get(header::AUTHORIZATION).and_then(|v| v.to_str().ok()) {
        if let Some(t) = v.strip_prefix("Bearer ") {
            return Some(t.trim().to_string());
        }
    }
    h.get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .find_map(|kv| kv.trim().strip_prefix(&format!("{COOKIE}=")).map(|s| s.to_string()))
}

/// Valida JWT + sesión en DB (revocación) + estado de la cuenta.
pub fn authenticate(state: &AppState, token: &str) -> AppResult<(User, Session)> {
    let data = decode::<Claims>(
        token,
        &DecodingKey::from_secret(state.cfg.jwt_secret.as_bytes()),
        &Validation::default(),
    )
    .map_err(|_| AppError::Unauthorized)?;
    let c = data.claims;
    let sess = state.store.sessions.get(&c.sid).map(|s| s.clone()).ok_or(AppError::Unauthorized)?;
    let now = util::now_ms();
    if sess.revoked || sess.expires_at < now || sess.user_id != c.sub {
        return Err(AppError::Unauthorized);
    }
    let user = state.store.users.get(&c.sub).map(|u| u.clone()).ok_or(AppError::Unauthorized)?;
    if user.status != UserStatus::Active {
        return Err(AppError::Unauthorized);
    }
    if now - sess.last_used > 10 * 60_000 {
        if let Some(mut s) = state.store.sessions.get_mut(&sess.id) {
            s.last_used = now;
        }
        state.store.mark_dirty(crate::store::SESSIONS, &sess.id);
    }
    Ok((user, sess))
}

pub async fn revoke_user_sessions(state: &AppState, user_id: &str, except: Option<&str>) -> anyhow::Result<usize> {
    let ids: Vec<String> = state
        .store
        .sessions
        .iter()
        .filter(|s| s.user_id == user_id && !s.revoked && Some(s.id.as_str()) != except)
        .map(|s| s.id.clone())
        .collect();
    for id in &ids {
        if let Some(mut s) = state.store.sessions.get(id).map(|s| s.clone()) {
            s.revoked = true;
            state.store.save_session(s).await?;
        }
        state.hub.kick_session(id);
    }
    Ok(ids.len())
}

/// Extractor Zero-Trust: cualquier usuario autenticado y activo.
pub struct AuthUser {
    pub user: User,
    pub session: Session,
}

impl FromRequestParts<AppState> for AuthUser {
    type Rejection = AppError;
    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, Self::Rejection> {
        let token = token_from_headers(&parts.headers).ok_or(AppError::Unauthorized)?;
        let (user, session) = authenticate(state, &token)?;
        Ok(AuthUser { user, session })
    }
}

/// Extractor Zero-Trust: solo el ADMIN.
pub struct AdminUser(pub AuthUser);

impl FromRequestParts<AppState> for AdminUser {
    type Rejection = AppError;
    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, Self::Rejection> {
        let a = AuthUser::from_request_parts(parts, state).await?;
        if a.user.role != Role::Admin {
            return Err(AppError::Forbidden("solo administrador".into()));
        }
        Ok(AdminUser(a))
    }
}

pub fn sha1_hex(s: &str) -> String {
    use sha1::{Digest, Sha1};
    hex::encode(Sha1::digest(s.as_bytes()))
}
