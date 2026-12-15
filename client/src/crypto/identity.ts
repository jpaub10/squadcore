// Identidad E2EE del usuario + bóveda cifrada con la contraseña.
//
// Contraseña ──PBKDF2(210k, "squadcore-auth-v1:"+handle)──▶ auth  (se envía al servidor, que la re-hashea con Argon2id)
//           └─PBKDF2(600k, salt aleatorio)─────────────────▶ llave de la bóveda (NUNCA sale del dispositivo)
// Son derivaciones independientes: conocer `auth` no permite abrir la bóveda.
import { Ed, X, b64, open, pbkdf2, rand, seal, td, te, unb64, type Bytes } from "./core";

export const AUTH_ITER = 210_000;
export const VAULT_ITER = 600_000;

export interface Identity {
  uid: string;
  xSk: Bytes;
  xPk: Bytes;
  edSk: Bytes;
  edPk: Bytes;
  /** llave simétrica personal (perfil del clon, datos solo-míos) */
  personal: Bytes;
}

export interface VaultBlob {
  v: 1;
  kdf: "pbkdf2-sha256";
  iter: number;
  salt: string;
  n: string;
  c: string;
}

/** Lo que se envía al servidor en lugar de la contraseña. */
export async function authKey(password: string, handle: string): Promise<string> {
  return b64(await pbkdf2(password, te.encode(`squadcore-auth-v1:${handle.trim().toLowerCase()}`), AUTH_ITER));
}

export function newIdentity(uid: string): Identity {
  const xSk = X.secret();
  const edSk = Ed.secret();
  return { uid, xSk, xPk: X.pub(xSk), edSk, edPk: Ed.pub(edSk), personal: rand(32) };
}

function serialize(id: Identity): Bytes {
  return te.encode(JSON.stringify({ x: b64(id.xSk), e: b64(id.edSk), p: b64(id.personal) })) as Bytes;
}

function deserialize(uid: string, raw: Uint8Array): Identity {
  const j = JSON.parse(td.decode(raw));
  const xSk = unb64(j.x);
  const edSk = unb64(j.e);
  return { uid, xSk, xPk: X.pub(xSk), edSk, edPk: Ed.pub(edSk), personal: unb64(j.p) };
}

export async function encryptVault(id: Identity, password: string): Promise<VaultBlob> {
  const salt = rand(16);
  const key = await pbkdf2(password, salt, VAULT_ITER);
  const { n, c } = await seal(key, serialize(id), `sc-vault-v1|${id.uid}`);
  return { v: 1, kdf: "pbkdf2-sha256", iter: VAULT_ITER, salt: b64(salt), n: b64(n), c: b64(c) };
}

export async function decryptVault(v: VaultBlob, password: string, uid: string): Promise<Identity> {
  const key = await pbkdf2(password, unb64(v.salt), v.iter);
  try {
    return deserialize(uid, await open(key, unb64(v.n), unb64(v.c), `sc-vault-v1|${uid}`));
  } catch {
    throw new Error("No se pudo abrir tu bóveda de llaves con esta contraseña");
  }
}

export function publicKeys(id: Identity) {
  return { x: b64(id.xPk), ed: b64(id.edPk) };
}

// ---------------- almacenamiento en el dispositivo (IndexedDB) ----------------
// La identidad se guarda cifrada con una llave AES NO extraíble generada en este dispositivo:
// ni siquiera un script con acceso a IndexedDB puede exportar la llave en bruto.

const DB = "squadcore-e2ee";
const STORE = "kv";

function idb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

async function kv<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await idb();
  return new Promise<T>((res, rej) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => {
      db.close();
      res(req.result as T);
    };
    tx.onerror = () => rej(tx.error);
  });
}

async function deviceKey(): Promise<CryptoKey> {
  const existing = await kv<CryptoKey | undefined>("readonly", (s) => s.get("device-key"));
  if (existing) return existing;
  const k = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  await kv("readwrite", (s) => s.put(k, "device-key"));
  return k;
}

export async function saveDevice(id: Identity): Promise<void> {
  const k = await deviceKey();
  const { n, c } = await seal(k, serialize(id), `sc-device-v1|${id.uid}`);
  await kv("readwrite", (s) => s.put({ uid: id.uid, n, c }, "identity"));
}

export async function loadDevice(uid: string): Promise<Identity | null> {
  try {
    const rec = await kv<{ uid: string; n: Uint8Array; c: Uint8Array } | undefined>("readonly", (s) => s.get("identity"));
    if (!rec || rec.uid !== uid) return null;
    const k = await deviceKey();
    return deserialize(uid, await open(k, rec.n, rec.c, `sc-device-v1|${uid}`));
  } catch {
    return null;
  }
}

export async function clearDevice(): Promise<void> {
  try {
    await kv("readwrite", (s) => s.delete("identity"));
  } catch {
    /* sin IndexedDB */
  }
}
