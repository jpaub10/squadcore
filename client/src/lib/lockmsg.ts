// 🔐 Mensajes con clave.
//
// Cada usuario crea UNA vez su "clave de mensajes secretos" (distinta de la de su cuenta y de la
// de los demás). Con ella se cifra en su dispositivo una llave X25519 propia; el servidor solo
// guarda la pública y la privada ya cifrada (bóveda), para que funcione en todos sus dispositivos.
//
// Al enviar un mensaje con clave:
//   K = 32 bytes al azar → texto cifrado con K (AES-256-GCM)
//   K se "envuelve" para cada destinatario (y para mí) con su llave pública (X25519 + HKDF + AES-GCM)
// Para leerlo, cada quien pone SU propia clave → abre su privada → desenvuelve K → lee el mensaje.
// El mensaje vuelve a cerrarse al salir; se puede abrir de nuevo cuando se quiera.
// Además todo viaja dentro del cifrado E2EE normal del chat (doble capa).
import { api } from "./api";
import { b64, concat, hkdf32, open, pbkdf2, rand, seal, td, te, unb64, X } from "../crypto/core";
import { getState, setState } from "./store";

export const LOCK_PREFIX = "SCLOCK1:";
const ITER = 310_000;
const KEEP_MS = 5 * 60_000;

let unlocked: { sk: Uint8Array; until: number } | null = null;
let lockTimer = 0;
const opened = new Map<string, string>(); // id de mensaje → texto (mientras la clave está abierta)
const subs = new Set<() => void>();
export const onLockChange = (f: () => void) => (subs.add(f), () => void subs.delete(f));
const emit = () => subs.forEach((f) => f());

export const hasLockKey = () => !!getState().me?.lock_pub;
export const isUnlocked = () => !!unlocked && unlocked.until > Date.now();

/** Crea (o cambia) mi clave de mensajes secretos. */
export async function setupLockKey(pin: string, oldPin?: string) {
  if (pin.length < 4) throw new Error("La clave debe tener al menos 4 caracteres");
  // si ya tenía una, se conserva la MISMA llave (los mensajes viejos siguen abriéndose): solo se re-cifra
  let sk: Uint8Array;
  if (hasLockKey()) {
    if (!oldPin && !isUnlocked()) throw new Error("Pon tu clave actual");
    sk = oldPin ? await openVault(oldPin) : unlocked!.sk;
  } else sk = X.secret();
  const salt = rand(16);
  const k = await pbkdf2(pin, salt, ITER);
  const { n, c } = await seal(k, sk, "sc-lock-vault");
  const vault = b64(concat(new Uint8Array([1]), salt, n, c));
  const pub_key = b64(X.pub(sk));
  await api("/api/me/lock", { method: "PUT", body: { pub_key, vault } });
  const me = getState().me;
  if (me) setState({ me: { ...me, lock_pub: pub_key, lock_vault: vault } });
  remember(sk);
}

async function openVault(pin: string): Promise<Uint8Array> {
  const v = getState().me?.lock_vault;
  if (!v) throw new Error("Aún no creaste tu clave de mensajes secretos");
  const raw = unb64(v);
  const salt = raw.slice(1, 17);
  const n = raw.slice(17, 29);
  const c = raw.slice(29);
  try {
    return await open(await pbkdf2(pin, salt, ITER), n, c, "sc-lock-vault");
  } catch {
    throw new Error("Clave incorrecta");
  }
}

function remember(sk: Uint8Array) {
  unlocked = { sk, until: Date.now() + KEEP_MS };
  window.clearTimeout(lockTimer);
  lockTimer = window.setTimeout(lockNow, KEEP_MS);
  emit();
}
export async function unlock(pin: string) {
  remember(await openVault(pin));
}
/** Cierra todos los mensajes abiertos ya. */
export function lockNow() {
  unlocked = null;
  opened.clear();
  window.clearTimeout(lockTimer);
  emit();
}
document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && unlocked && window.setTimeout(() => document.visibilityState === "hidden" && lockNow(), 30_000));

/** Cifra el texto para quienes tienen llave. Devuelve el texto a enviar y quiénes NO podrán abrirlo. */
export async function sealLocked(text: string, memberIds: string[]): Promise<{ wire: string; missing: string[] }> {
  const st = getState();
  const me = st.me!;
  const ids = [...new Set([me.id, ...memberIds])];
  const missing = ids.filter((u) => !(u === me.id ? me.lock_pub : st.users[u]?.lock_pub));
  const K = rand(32);
  const body = await seal(K, te.encode(text), "sc-lock-msg");
  const w: Record<string, string> = {};
  for (const u of ids) {
    const pk = u === me.id ? me.lock_pub : st.users[u]?.lock_pub;
    if (!pk) continue;
    const esk = X.secret();
    const epk = X.pub(esk);
    const wk = hkdf32(X.shared(esk, unb64(pk)), epk, `sc-lock-wrap:${u}`);
    const wr = await seal(wk, K, "sc-lock-k");
    w[u] = b64(concat(epk, wr.n, wr.c));
  }
  const payload = JSON.stringify({ v: 1, n: b64(body.n), c: b64(body.c), w });
  return { wire: LOCK_PREFIX + btoa(payload), missing: missing.filter((u) => u !== me.id) };
}

export function isLocked(raw?: string) {
  return !!raw && raw.startsWith(LOCK_PREFIX);
}
export function openedText(id: string) {
  return isUnlocked() ? opened.get(id) : undefined;
}

/** Abre un mensaje con clave (requiere haber puesto la clave). */
export async function openLocked(id: string, raw: string): Promise<string> {
  if (!isUnlocked()) throw new Error("Pon tu clave");
  const meId = getState().me!.id;
  const p = JSON.parse(atob(raw.slice(LOCK_PREFIX.length)));
  const mine = p.w?.[meId];
  if (!mine) throw new Error("Este mensaje no se cifró para tu clave (la creaste después de recibirlo)");
  const wb = unb64(mine);
  const epk = wb.slice(0, 32);
  const wk = hkdf32(X.shared(unlocked!.sk, epk), epk, `sc-lock-wrap:${meId}`);
  const K = await open(wk, wb.slice(32, 44), wb.slice(44), "sc-lock-k").catch(() => {
    throw new Error("No se pudo abrir con tu clave");
  });
  const text = td.decode(await open(K, unb64(p.n), unb64(p.c), "sc-lock-msg"));
  opened.set(id, text);
  unlocked!.until = Date.now() + KEEP_MS;
  emit();
  return text;
}
