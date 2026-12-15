// Ciclo de vida de la identidad E2EE en este dispositivo.
//
// Regla de oro: UNA identidad por usuario, compartida por todos sus dispositivos a través de la
// bóveda cifrada con su contraseña. Un login normal nunca crea llaves nuevas si ya hay bóveda.
import { api } from "../lib/api";
import { Ed, b64 } from "./core";
import { authKey, clearDevice, decryptVault, encryptVault, loadDevice, newIdentity, publicKeys, saveDevice, type Identity, type VaultBlob } from "./identity";
import { rewrapAllForSelf, setIdentity, snapshotKeys, sync } from "./keyring";

/** La contraseña NO abre la bóveda (el AES-GCM falló). Solo en ese caso se ofrece regenerar. */
export class VaultMismatch extends Error {
  constructor() {
    super("Tu bóveda de llaves está cifrada con otra contraseña (¿la cambiaste o el admin la restableció?)");
  }
}

type PubKeys = { x: string; ed: string } | null | undefined;
const same = (id: Identity, k: PubKeys) => !!k && publicKeys(id).x === k.x && publicKeys(id).ed === k.ed;

/** Guarda en el dispositivo si se puede; si IndexedDB falla (p. ej. algún WebView), sigue en memoria. */
async function activate(id: Identity) {
  setIdentity(id);
  try {
    await saveDevice(id);
  } catch (e) {
    console.warn("[e2ee] no se pudo guardar la identidad en este dispositivo; se pedirá la contraseña al reabrir", e);
  }
}

/**
 * Al abrir la app con sesión iniciada: usa la identidad guardada SOLO si coincide con la publicada.
 * Si otro dispositivo cambió las llaves, esta copia está desactualizada: se pide la contraseña
 * (y la copia vieja se conserva hasta entonces para traspasar las llaves de chat que tenga).
 */
export async function resumeFromDevice(uid: string, published: PubKeys): Promise<boolean> {
  const id = await loadDevice(uid);
  if (!id || !published || !same(id, published)) return false;
  setIdentity(id);
  return true;
}

/**
 * Traspaso: una identidad local antigua (de antes de que otro dispositivo regenerara las llaves)
 * todavía puede abrir llaves de chat que nadie más tiene. Se re-envuelven para la identidad
 * vigente (firmadas por ella) y se publica la llave antigua como histórica para verificar
 * las firmas de los mensajes viejos.
 */
async function handover(stale: Identity, current: Identity) {
  try {
    setIdentity(stale);
    await sync({ readOnly: true });
    const held = snapshotKeys();
    const pk = publicKeys(stale);
    await api("/api/keys/history", { body: { ...pk, s: b64(Ed.sign(`sc-keyhist-v1|${stale.uid}|${pk.x}|${pk.ed}`, stale.edSk)) } }).catch(() => {});
    await rewrapAllForSelf(current, held);
  } catch (e) {
    console.warn("[e2ee] traspaso de llaves antiguas incompleto", e);
  }
}

/**
 * Tras login/unlock con contraseña:
 *  - hay bóveda → se descifra y se usa ESA identidad (nunca se generan llaves nuevas);
 *  - no hay bóveda (primera vez) → se crea la identidad y se sube su bóveda.
 */
export async function unlockWithPassword(uid: string, handle: string, password: string): Promise<void> {
  const { vault, keys } = await api<{ vault: VaultBlob | null; keys: PubKeys }>("/api/keys/vault");
  const local = await loadDevice(uid);
  if (vault && keys) {
    let id: Identity;
    try {
      id = await decryptVault(vault, password, uid);
    } catch {
      if (local && same(local, keys)) {
        // la contraseña cambió pero este dispositivo conserva la identidad vigente: re-cifrar la bóveda
        await api("/api/keys/vault", { method: "PUT", body: await encryptVault(local, password) });
        await activate(local);
        return;
      }
      throw new VaultMismatch();
    }
    if (!same(id, keys)) throw new Error("La bóveda no coincide con tus llaves publicadas. Vuelve a intentarlo o avisa al admin.");
    if (local && !same(local, keys)) await handover(local, id);
    await activate(id);
    return;
  }
  // primera vez (o cuenta sin bóveda): crear identidad
  const id = local ?? newIdentity(uid);
  await api("/api/keys/identity", {
    method: "PUT",
    body: { ...publicKeys(id), vault: await encryptVault(id, password), auth: await authKey(password, handle) },
  });
  await activate(id);
}

let changingKeys = false;
/** Este dispositivo está publicando llaves nuevas: el aviso "tus llaves cambiaron" es nuestro. */
export const isChangingKeys = () => changingKeys;

/** Genera una identidad nueva conservando el acceso al historial que este dispositivo puede descifrar. */
export async function regenerateKeys(uid: string, handle: string, password: string): Promise<void> {
  changingKeys = true;
  try {
    await doRegenerate(uid, handle, password);
  } finally {
    changingKeys = false;
  }
}

async function doRegenerate(uid: string, handle: string, password: string): Promise<void> {
  await sync({ readOnly: true }).catch(() => {});
  const held = snapshotKeys();
  const id = newIdentity(uid);
  await api("/api/keys/identity", {
    method: "PUT",
    body: { ...publicKeys(id), vault: await encryptVault(id, password), auth: await authKey(password, handle) },
  });
  await rewrapAllForSelf(id, held);
  await activate(id);
  await sync();
}

export async function vaultFor(id: Identity, password: string) {
  return encryptVault(id, password);
}

export async function forgetDevice() {
  setIdentity(null);
  await clearDevice();
}
