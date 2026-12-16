//! Web Push gratuito en Rust puro (sin OpenSSL):
//! - Cifrado de payload RFC 8291 (aes128gcm) con ECDH P-256 + HKDF-SHA256 + AES-128-GCM.
//! - Autenticación VAPID RFC 8292 (JWT ES256).
//! Las llaves VAPID se generan solas la primera vez y se guardan en la DB.
use crate::store::{Store, PUSH_SUBS};
use aes_gcm::{aead::Aead, Aes128Gcm, KeyInit, Nonce};
use base64::{
    engine::general_purpose::{URL_SAFE, URL_SAFE_NO_PAD},
    Engine,
};
use hkdf::Hkdf;
use p256::{
    ecdsa::{signature::Signer, Signature, SigningKey},
    elliptic_curve::sec1::ToEncodedPoint,
    PublicKey, SecretKey,
};
use rand::{rngs::OsRng, RngCore};
use serde_json::{json, Value};
use sha2::Sha256;

pub struct Push {
    signing: SigningKey,
    pub public_b64: String,
    subject: String,
    http: reqwest::Client,
}

fn b64d(s: &str) -> anyhow::Result<Vec<u8>> {
    let t = s.trim().trim_end_matches('=');
    URL_SAFE_NO_PAD
        .decode(t)
        .or_else(|_| URL_SAFE.decode(s.trim()))
        .map_err(|e| anyhow::anyhow!("base64: {e}"))
}

impl Push {
    pub async fn init(store: &Store, subject: String, http: reqwest::Client) -> anyhow::Result<Self> {
        let env_priv = std::env::var("VAPID_PRIVATE_KEY").ok().filter(|s| !s.trim().is_empty());
        let private_b64 = match env_priv {
            Some(p) => p.trim().to_string(),
            None => {
                let existing = store.system.read().vapid_private.clone();
                if existing.is_empty() {
                    let sk = SecretKey::random(&mut OsRng);
                    let b64 = URL_SAFE_NO_PAD.encode(sk.to_bytes());
                    store.system.write().vapid_private = b64.clone();
                    tracing::info!("llaves VAPID generadas automáticamente");
                    b64
                } else {
                    existing
                }
            }
        };
        let sk = SecretKey::from_slice(&b64d(&private_b64)?).map_err(|_| anyhow::anyhow!("VAPID_PRIVATE_KEY inválida"))?;
        let public_b64 = URL_SAFE_NO_PAD.encode(sk.public_key().to_encoded_point(false).as_bytes());
        store.system.write().vapid_public = public_b64.clone();
        store.save_system().await?;
        Ok(Self { signing: SigningKey::from(sk), public_b64, subject, http })
    }

    fn vapid_jwt(&self, endpoint: &str) -> anyhow::Result<String> {
        let u = url::Url::parse(endpoint)?;
        let aud = format!("{}://{}", u.scheme(), u.host_str().unwrap_or_default());
        let header = URL_SAFE_NO_PAD.encode(json!({"typ":"JWT","alg":"ES256"}).to_string());
        let exp = chrono::Utc::now().timestamp() + 12 * 3600;
        let claims = URL_SAFE_NO_PAD.encode(json!({"aud": aud, "exp": exp, "sub": self.subject}).to_string());
        let input = format!("{header}.{claims}");
        let sig: Signature = self.signing.sign(input.as_bytes());
        Ok(format!("{input}.{}", URL_SAFE_NO_PAD.encode(sig.to_bytes())))
    }

    /// Envía a todos los dispositivos suscritos del usuario. Devuelve (aceptados, total).
    pub async fn notify(&self, store: &Store, user_id: &str, payload: &Value) -> (usize, usize) {
        // 🔕 "No molestar": sin notificaciones (salvo la de prueba)
        if payload["test"].as_bool() != Some(true) && store.users.get(user_id).map(|u| u.presence.dnd()).unwrap_or(false) {
            return (0, 0);
        }
        crate::native::enqueue(user_id, payload);
        let subs: Vec<_> = store.push_subs.iter().filter(|s| s.user_id == user_id).map(|s| s.clone()).collect();
        let body = payload.to_string();
        let total = subs.len();
        let mut ok = 0;
        for sub in subs {
            match self.send_one(&sub.endpoint, &sub.p256dh, &sub.auth, body.as_bytes()).await {
                Ok(404) | Ok(410) => {
                    store.push_subs.remove(&sub.id);
                    let _ = store.remove(PUSH_SUBS, &sub.id).await;
                }
                Ok(s) if s >= 400 => tracing::debug!("web push respondió {s}"),
                Ok(_) => ok += 1,
                Err(e) => tracing::debug!("web push falló: {e:#}"),
            }
        }
        (ok, total)
    }

    async fn send_one(&self, endpoint: &str, p256dh: &str, auth: &str, payload: &[u8]) -> anyhow::Result<u16> {
        let body = encrypt(&b64d(p256dh)?, &b64d(auth)?, payload)?;
        let jwt = self.vapid_jwt(endpoint)?;
        let res = self
            .http
            .post(endpoint)
            .header("TTL", "43200")
            .header("Urgency", "high")
            .header("Content-Encoding", "aes128gcm")
            .header("Content-Type", "application/octet-stream")
            .header("Authorization", format!("vapid t={jwt}, k={}", self.public_b64))
            .body(body)
            .send()
            .await?;
        Ok(res.status().as_u16())
    }
}

/// RFC 8291 — un solo registro aes128gcm.
pub fn encrypt(ua_public: &[u8], auth_secret: &[u8], plaintext: &[u8]) -> anyhow::Result<Vec<u8>> {
    anyhow::ensure!(auth_secret.len() == 16, "auth secret debe ser de 16 bytes");
    anyhow::ensure!(plaintext.len() <= 3800, "payload demasiado grande");
    let ua_pk = PublicKey::from_sec1_bytes(ua_public).map_err(|_| anyhow::anyhow!("p256dh inválida"))?;
    let as_sk = p256::ecdh::EphemeralSecret::random(&mut OsRng);
    let as_pub = as_sk.public_key().to_encoded_point(false);
    let as_pub = as_pub.as_bytes();
    let shared = as_sk.diffie_hellman(&ua_pk);

    // IKM = HKDF(auth_secret, ecdh_secret, "WebPush: info\0" || ua_public || as_public, 32)
    let mut key_info = b"WebPush: info\0".to_vec();
    key_info.extend_from_slice(ua_public);
    key_info.extend_from_slice(as_pub);
    let mut ikm = [0u8; 32];
    Hkdf::<Sha256>::new(Some(auth_secret), shared.raw_secret_bytes().as_slice())
        .expand(&key_info, &mut ikm)
        .map_err(|_| anyhow::anyhow!("hkdf"))?;

    let mut salt = [0u8; 16];
    OsRng.fill_bytes(&mut salt);
    let hk = Hkdf::<Sha256>::new(Some(&salt), &ikm);
    let mut cek = [0u8; 16];
    let mut nonce = [0u8; 12];
    hk.expand(b"Content-Encoding: aes128gcm\0", &mut cek).map_err(|_| anyhow::anyhow!("hkdf"))?;
    hk.expand(b"Content-Encoding: nonce\0", &mut nonce).map_err(|_| anyhow::anyhow!("hkdf"))?;

    let mut padded = plaintext.to_vec();
    padded.push(0x02); // delimitador de último registro
    let cipher = Aes128Gcm::new_from_slice(&cek).map_err(|_| anyhow::anyhow!("aes"))?;
    let ct = cipher.encrypt(Nonce::from_slice(&nonce), padded.as_slice()).map_err(|_| anyhow::anyhow!("aes-gcm"))?;

    let mut out = Vec::with_capacity(16 + 4 + 1 + 65 + ct.len());
    out.extend_from_slice(&salt);
    out.extend_from_slice(&4096u32.to_be_bytes());
    out.push(as_pub.len() as u8);
    out.extend_from_slice(as_pub);
    out.extend_from_slice(&ct);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use aes_gcm::aead::Aead;

    /// Descifra como lo haría el navegador para verificar el esquema completo.
    #[test]
    fn roundtrip_rfc8291() {
        let ua_sk = SecretKey::random(&mut OsRng);
        let ua_pub = ua_sk.public_key().to_encoded_point(false).as_bytes().to_vec();
        let mut auth = [0u8; 16];
        OsRng.fill_bytes(&mut auth);
        let msg = br#"{"title":"hola"}"#;
        let body = encrypt(&ua_pub, &auth, msg).unwrap();

        let salt = &body[0..16];
        let idlen = body[20] as usize;
        let as_pub = &body[21..21 + idlen];
        let ct = &body[21 + idlen..];
        let shared = p256::ecdh::diffie_hellman(ua_sk.to_nonzero_scalar(), PublicKey::from_sec1_bytes(as_pub).unwrap().as_affine());
        let mut info = b"WebPush: info\0".to_vec();
        info.extend_from_slice(&ua_pub);
        info.extend_from_slice(as_pub);
        let mut ikm = [0u8; 32];
        Hkdf::<Sha256>::new(Some(&auth), shared.raw_secret_bytes().as_slice()).expand(&info, &mut ikm).unwrap();
        let hk = Hkdf::<Sha256>::new(Some(salt), &ikm);
        let (mut cek, mut nonce) = ([0u8; 16], [0u8; 12]);
        hk.expand(b"Content-Encoding: aes128gcm\0", &mut cek).unwrap();
        hk.expand(b"Content-Encoding: nonce\0", &mut nonce).unwrap();
        let pt = Aes128Gcm::new_from_slice(&cek).unwrap().decrypt(Nonce::from_slice(&nonce), ct).unwrap();
        assert_eq!(&pt[..pt.len() - 1], msg);
        assert_eq!(*pt.last().unwrap(), 0x02);
    }
}
