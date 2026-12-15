// Primitivas criptográficas de SquadCore.
// - X25519 / Ed25519: @noble/curves (auditada, JS puro → igual en navegador, Tauri y Android WebView)
// - AES-256-GCM y PBKDF2-SHA256: Web Crypto nativa
// - HKDF-SHA256: @noble/hashes
import { ed25519, x25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";

export type Bytes = Uint8Array<ArrayBuffer>;

export const te = new TextEncoder();
export const td = new TextDecoder();

export function bytes(u: Uint8Array): Bytes {
  return new Uint8Array(u) as Bytes;
}

export function rand(n: number): Bytes {
  return crypto.getRandomValues(new Uint8Array(n)) as Bytes;
}

export function concat(...parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out as Bytes;
}

export function b64(u: Uint8Array): string {
  let s = "";
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function unb64(s: string): Bytes {
  const t = s.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(t + "===".slice((t.length + 3) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out as Bytes;
}

export function equal(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i]! ^ b[i]!;
  return d === 0;
}

// ---------------- AES-256-GCM ----------------

const keyCache = new WeakMap<Uint8Array, CryptoKey>();

export async function aesKey(raw: Uint8Array): Promise<CryptoKey> {
  const hit = keyCache.get(raw);
  if (hit) return hit;
  const k = await crypto.subtle.importKey("raw", bytes(raw), "AES-GCM", false, ["encrypt", "decrypt"]);
  keyCache.set(raw, k);
  return k;
}

export async function seal(key: Uint8Array | CryptoKey, plain: Uint8Array, aad: string): Promise<{ n: Bytes; c: Bytes }> {
  const k = key instanceof Uint8Array ? await aesKey(key) : key;
  const n = rand(12);
  const c = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: n, additionalData: te.encode(aad) }, k, bytes(plain))) as Bytes;
  return { n, c };
}

export async function open(key: Uint8Array | CryptoKey, n: Uint8Array, c: Uint8Array, aad: string): Promise<Bytes> {
  const k = key instanceof Uint8Array ? await aesKey(key) : key;
  return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes(n), additionalData: te.encode(aad) }, k, bytes(c))) as Bytes;
}

// ---------------- derivación ----------------

export async function pbkdf2(password: string, salt: Uint8Array, iter: number): Promise<Bytes> {
  const base = await crypto.subtle.importKey("raw", te.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: bytes(salt), iterations: iter }, base, 256);
  return new Uint8Array(bits) as Bytes;
}

export function hkdf32(ikm: Uint8Array, salt: Uint8Array, info: string): Bytes {
  return bytes(hkdf(sha256, ikm, salt, te.encode(info), 32));
}

export function sha256b(data: Uint8Array): Bytes {
  return bytes(sha256(data));
}

// ---------------- curvas ----------------

export const X = {
  secret: (): Bytes => bytes(x25519.utils.randomSecretKey()),
  pub: (sk: Uint8Array): Bytes => bytes(x25519.getPublicKey(sk)),
  shared: (sk: Uint8Array, pk: Uint8Array): Bytes => bytes(x25519.getSharedSecret(sk, pk)),
};

export const Ed = {
  secret: (): Bytes => bytes(ed25519.utils.randomSecretKey()),
  pub: (sk: Uint8Array): Bytes => bytes(ed25519.getPublicKey(sk)),
  sign: (msg: string, sk: Uint8Array): Bytes => bytes(ed25519.sign(te.encode(msg), sk)),
  verify: (sig: Uint8Array, msg: string, pk: Uint8Array): boolean => {
    try {
      return ed25519.verify(sig, te.encode(msg), pk);
    } catch {
      return false;
    }
  },
};

/** Huella de seguridad legible (para verificar en persona que nadie suplantó las llaves). */
export function fingerprint(x: string, ed: string): string {
  const h = sha256b(concat(te.encode("sc-fp-v1"), unb64(x), unb64(ed)));
  const groups: string[] = [];
  for (let i = 0; i < 12; i++) groups.push((((h[i * 2]! << 8) | h[i * 2 + 1]!) % 100000).toString().padStart(5, "0"));
  return groups.join(" ");
}
