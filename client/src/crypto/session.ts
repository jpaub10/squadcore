// Ciclo de vida de la identidad E2EE en este dispositivo.
import { api } from "../lib/api";
import { authKey, clearDevice, decryptVault, encryptVault, loadDevice, newIdentity, publicKeys, saveDevice, type Identity, type VaultBlob } from "./identity";
import { rewrapAllForSelf, setIdentity, snapshotKeys, sync } from "./keyring";

export class VaultMismatch extends Error {
  constructor() {
    super("Tu bóveda de llaves está cifrada con otra contraseña (¿la cambiaste o el admin la restableció?)");
  }
}

async function activate(id: Identity) {
  await saveDevice(id);
  setIdentity(id);
}

/** Al abrir la app con sesión ya iniciada: intenta usar la identidad guardada en el dispositivo. */
export async function resumeFromDevice(uid: string): Promise<boolean> {
  const id = await loadDevice(uid);
  if (!id) return false;
  setIdentity(id);
  return true;
}

/**
 * Tras login/unlock con contraseña: abre la bóveda del servidor o crea la identidad la primera vez.
 * Si hay identidad local (p. ej. tras un reset del admin), se re-cifra la bóveda con la nueva contraseña.
 */
export async function unlockWithPassword(uid: string, handle: string, password: string): Promise<void> {
  const { vault, keys } = await api<{ vault: VaultBlob | null; keys: { x: string; ed: string } | null }>("/api/keys/vault");
  const local = await loadDevice(uid);
  if (vault && keys) {
    try {
      await activate(await decryptVault(vault, password, uid));
      return;
    } catch {
      const pk = local && publicKeys(local);
      if (local && pk && pk.x === keys.x && pk.ed === keys.ed) {
        // la contraseña cambió pero este dispositivo conserva la identidad: re-cifrar la bóveda
        await api("/api/keys/vault", { method: "PUT", body: await encryptVault(local, password) });
        await activate(local);
        return;
      }
      throw new VaultMismatch();
    }
  }
  const id = local ?? newIdentity(uid);
  await api("/api/keys/identity", {
    method: "PUT",
    body: { ...publicKeys(id), vault: await encryptVault(id, password), auth: await authKey(password, handle) },
  });
  await activate(id);
}

/** Genera una identidad nueva conservando el acceso al historial que este dispositivo puede descifrar. */
export async function regenerateKeys(uid: string, handle: string, password: string): Promise<void> {
  await sync().catch(() => {});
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
