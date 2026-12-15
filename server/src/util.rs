use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use rand::{Rng, RngCore};

pub fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

pub fn new_id() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}

/// Token criptográfico (CSPRNG del SO) codificado base64url.
pub fn random_token(bytes: usize) -> String {
    let mut buf = vec![0u8; bytes];
    rand::rngs::OsRng.fill_bytes(&mut buf);
    URL_SAFE_NO_PAD.encode(buf)
}

/// Código de amigo SC#XXXX (sin caracteres ambiguos).
pub fn friend_code() -> String {
    const CH: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let mut rng = rand::thread_rng();
    let s: String = (0..4).map(|_| CH[rng.gen_range(0..CH.len())] as char).collect();
    format!("SC#{s}")
}

pub fn valid_handle(h: &str) -> bool {
    let len = h.chars().count();
    (3..=20).contains(&len) && h.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '.')
}

pub fn clamp_str(s: &str, max: usize) -> String {
    s.chars().take(max).collect()
}

/// ¿Es `s` base64url (sin padding) que decodifica a una longitud en [min, max]?
pub fn b64_len_ok(s: &str, min: usize, max: usize) -> bool {
    use base64::Engine;
    if s.len() > max * 4 / 3 + 4 {
        return false;
    }
    base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(s)
        .map(|b| b.len() >= min && b.len() <= max)
        .unwrap_or(false)
}
