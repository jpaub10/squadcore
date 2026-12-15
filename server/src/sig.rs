//! Verificación Ed25519 en el servidor: el servidor no puede leer los mensajes, pero sí comprobar
//! que vienen firmados con la llave PUBLICADA del autor. Así un dispositivo con una identidad
//! desactualizada no puede seguir escribiendo cosas que nadie más podrá verificar.
use base64::Engine;
use ed25519_dalek::{Signature, Verifier, VerifyingKey};

fn b64(s: &str) -> Option<Vec<u8>> {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(s).ok()
}

/// ¿`sig` (base64url) es una firma válida de `msg` con la llave `ed` (base64url, 32 bytes)?
pub fn verify(ed: &str, msg: &str, sig: &str) -> bool {
    let (Some(pk), Some(sg)) = (b64(ed), b64(sig)) else { return false };
    let (Ok(pk), Ok(sg)) = (<[u8; 32]>::try_from(pk.as_slice()), <[u8; 64]>::try_from(sg.as_slice())) else { return false };
    let Ok(vk) = VerifyingKey::from_bytes(&pk) else { return false };
    vk.verify(msg.as_bytes(), &Signature::from_bytes(&sg)).is_ok()
}

pub fn msg_signed(room: &str, author: &str, id: &str, e: &crate::models::Enc) -> String {
    format!("sc-msg-v1|{room}|{author}|{id}|{}|{}|{}", e.e, e.n, e.c)
}

pub fn reminder_signed(room: &str, owner: &str, e: &crate::models::Enc) -> String {
    format!("sc-rem-v1|{room}|{owner}|{}|{}|{}", e.e, e.n, e.c)
}

pub fn wrap_signed(room: &str, epoch: i64, to: &str, w: &crate::models::Wrapped) -> String {
    format!("sc-wrap-v1|{room}|{epoch}|{to}|{}|{}|{}", w.epk, w.n, w.c)
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};

    #[test]
    fn verifies_ed25519() {
        let sk = SigningKey::from_bytes(&[7u8; 32]);
        let enc = base64::engine::general_purpose::URL_SAFE_NO_PAD;
        let ed = enc.encode(sk.verifying_key().to_bytes());
        let sig = enc.encode(sk.sign(b"hola").to_bytes());
        assert!(verify(&ed, "hola", &sig));
        assert!(!verify(&ed, "hola!", &sig));
        let other = enc.encode(SigningKey::from_bytes(&[8u8; 32]).verifying_key().to_bytes());
        assert!(!verify(&other, "hola", &sig));
        assert!(!verify("x", "hola", &sig));
    }
}
