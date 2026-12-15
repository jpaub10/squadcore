// Llavero E2EE: llaves de sala por época + distribución segura entre miembros.
//
// Cada sala (grupo, DM o Yo a Yo) tiene una llave simétrica AES-256 por "época". Para cada miembro
// se envuelve con ECIES: X25519 efímero × X25519 del destinatario → HKDF-SHA256 → AES-256-GCM,
// y el paquete se firma con Ed25519 de quien lo comparte. El servidor solo guarda paquetes opacos.
// - Rotación: si cambia la membresía (suspensión/baja) o alguien regenera llaves, el servidor
//   marca `rekey` y el primer cliente conectado crea una época nueva sin el miembro saliente.
// - Curación: los miembros conectados comparten automáticamente las épocas con quien le falten
//   (p. ej. alguien que acaba de unirse o que regeneró su identidad), solo si confían en su llave.
// - TOFU: se fija la huella de la llave de cada amigo la primera vez; si cambia, se avisa y no se
//   le comparte nada hasta que el usuario confirme (protege contra un servidor que suplante llaves).
import { api } from "../lib/api";
import { Ed, X, b64, fingerprint, hkdf32, open, rand, seal, unb64, type Bytes } from "./core";
import type { Identity } from "./identity";

export interface Wrapped {
  by: string;
  epk: string;
  n: string;
  c: string;
  s: string;
}

interface RoomKeyInfo {
  room_id: string;
  epoch: number;
  e2ee: boolean;
  rekey: boolean;
  mine: Record<string, Wrapped>;
  missing: Record<string, number[]>;
  members: string[];
}

export interface PeerKeys {
  x: string;
  ed: string;
}

type UserLookup = (uid: string) => { keys?: PeerKeys | null; display_name?: string } | undefined;

let me: Identity | null = null;
let lookup: UserLookup = () => undefined;
const keys = new Map<string, Map<number, Bytes>>();
const info = new Map<string, RoomKeyInfo>();
const listeners = new Set<() => void>();
let syncing: Promise<void> | null = null;

export function onKeysChanged(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
const emit = () => listeners.forEach((f) => f());

export function setIdentity(id: Identity | null) {
  me = id;
  keys.clear();
  info.clear();
}
export function identity() {
  return me;
}
export function setUserLookup(fn: UserLookup) {
  lookup = fn;
}

// ---------------- TOFU (confianza en la primera llave vista) ----------------

const pinKey = () => `sc_pins_${me?.uid || "x"}`;
function pins(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(pinKey()) || "{}");
  } catch {
    return {};
  }
}
function savePins(p: Record<string, string>) {
  localStorage.setItem(pinKey(), JSON.stringify(p));
}

export type Trust = "self" | "trusted" | "new" | "changed" | "nokeys";

export function trustOf(uid: string): Trust {
  if (uid === me?.uid) return "self";
  const k = lookup(uid)?.keys;
  if (!k) return "nokeys";
  const fp = fingerprint(k.x, k.ed);
  const pinned = pins()[uid];
  if (!pinned) return "new";
  return pinned === fp ? "trusted" : "changed";
}

/** Primera vez que vemos la llave: la fijamos (TOFU). Devuelve si se puede confiar. */
function ensureTrusted(uid: string): boolean {
  const t = trustOf(uid);
  if (t === "self" || t === "trusted") return true;
  if (t === "new") {
    const k = lookup(uid)!.keys!;
    savePins({ ...pins(), [uid]: fingerprint(k.x, k.ed) });
    return true;
  }
  return false;
}

/** El usuario verificó la nueva huella (en persona / por otro canal). */
export async function trustNewKey(uid: string) {
  const k = lookup(uid)?.keys;
  if (!k) return;
  savePins({ ...pins(), [uid]: fingerprint(k.x, k.ed) });
  await sync();
}

export function changedKeys(uids: string[]): string[] {
  return uids.filter((u) => trustOf(u) === "changed");
}

// ---------------- envoltura ECIES ----------------

const wrapInfo = (room: string, epoch: number, to: string) => `sc-wrap-v1|${room}|${epoch}|${to}`;
const wrapSigMsg = (room: string, epoch: number, to: string, w: Omit<Wrapped, "s" | "by">) =>
  `${wrapInfo(room, epoch, to)}|${w.epk}|${w.n}|${w.c}`;

async function wrapFor(room: string, epoch: number, to: string, toX: Uint8Array, raw: Uint8Array): Promise<Wrapped> {
  if (!me) throw new Error("sin identidad");
  const eSk = X.secret();
  const ePk = X.pub(eSk);
  const kek = hkdf32(X.shared(eSk, toX), new Uint8Array([...ePk, ...toX]), wrapInfo(room, epoch, to));
  const { n, c } = await seal(kek, raw, wrapInfo(room, epoch, to));
  const w = { epk: b64(ePk), n: b64(n), c: b64(c) };
  return { by: me.uid, ...w, s: b64(Ed.sign(wrapSigMsg(room, epoch, to, w), me.edSk)) };
}

async function unwrap(room: string, epoch: number, w: Wrapped): Promise<Bytes | null> {
  if (!me) return null;
  const signer = w.by === me.uid ? { x: b64(me.xPk), ed: b64(me.edPk) } : lookup(w.by)?.keys;
  if (!signer) return null;
  if (!Ed.verify(unb64(w.s), wrapSigMsg(room, epoch, me.uid, w), unb64(signer.ed))) return null;
  try {
    const ePk = unb64(w.epk);
    const kek = hkdf32(X.shared(me.xSk, ePk), new Uint8Array([...ePk, ...me.xPk]), wrapInfo(room, epoch, me.uid));
    return await open(kek, unb64(w.n), unb64(w.c), wrapInfo(room, epoch, me.uid));
  } catch {
    return null;
  }
}

// ---------------- sincronización ----------------

export function roomInfo(roomId: string) {
  return info.get(roomId);
}

export function keyFor(roomId: string, epoch: number): Bytes | undefined {
  return keys.get(roomId)?.get(epoch);
}

export function currentKey(roomId: string): { epoch: number; key: Bytes } | null {
  const i = info.get(roomId);
  if (!i || i.epoch < 1) return null;
  const k = keyFor(roomId, i.epoch);
  return k ? { epoch: i.epoch, key: k } : null;
}

/** Descarga las llaves, las desenvuelve, rota las salas marcadas y comparte con quien falte. */
export function sync(): Promise<void> {
  if (!me) return Promise.resolve();
  if (syncing) return syncing;
  syncing = (async () => {
    try {
      const list = await api<RoomKeyInfo[]>("/api/keys/rooms");
      for (const r of list) {
        info.set(r.room_id, r);
        const m = keys.get(r.room_id) || new Map<number, Bytes>();
        for (const [e, w] of Object.entries(r.mine)) {
          const ep = Number(e);
          if (m.has(ep)) continue;
          const raw = await unwrap(r.room_id, ep, w);
          if (raw) m.set(ep, raw);
        }
        keys.set(r.room_id, m);
      }
      for (const r of list) {
        if (r.rekey || (r.e2ee && !currentKey(r.room_id))) await rotate(r.room_id).catch(() => {});
        else await heal(r).catch(() => {});
      }
    } finally {
      syncing = null;
      emit();
    }
  })();
  return syncing;
}

async function heal(r: RoomKeyInfo) {
  const m = keys.get(r.room_id);
  if (!m) return;
  const byEpoch = new Map<number, Record<string, Wrapped>>();
  for (const [uid, epochs] of Object.entries(r.missing)) {
    if (uid === me?.uid || !ensureTrusted(uid)) continue;
    const pk = lookup(uid)?.keys;
    if (!pk) continue;
    for (const ep of epochs) {
      const raw = m.get(ep);
      if (!raw) continue;
      const batch = byEpoch.get(ep) || {};
      batch[uid] = await wrapFor(r.room_id, ep, uid, unb64(pk.x), raw);
      byEpoch.set(ep, batch);
    }
  }
  for (const [ep, wrapped] of byEpoch) {
    await api(`/api/keys/rooms/${r.room_id}`, { body: { epoch: ep, wrapped } });
  }
}

/** Crea una época nueva para los miembros actuales (en quienes confío). */
export async function rotate(roomId: string): Promise<void> {
  if (!me) throw new Error("Desbloquea tu cifrado primero");
  const i = info.get(roomId);
  const members = i?.members || [me.uid];
  const raw = rand(32);
  const next = (i?.epoch || 0) + 1;
  const wrapped: Record<string, Wrapped> = {};
  wrapped[me.uid] = await wrapFor(roomId, next, me.uid, me.xPk, raw);
  for (const uid of members) {
    if (uid === me.uid || !ensureTrusted(uid)) continue;
    const pk = lookup(uid)?.keys;
    if (pk) wrapped[uid] = await wrapFor(roomId, next, uid, unb64(pk.x), raw);
  }
  try {
    await api(`/api/keys/rooms/${roomId}`, { body: { epoch: next, wrapped } });
  } catch (e) {
    // otro miembro rotó a la vez: tomamos la suya
    await refreshRoom(roomId);
    if (currentKey(roomId)) return;
    throw e;
  }
  const m = keys.get(roomId) || new Map<number, Bytes>();
  m.set(next, raw);
  keys.set(roomId, m);
  info.set(roomId, { room_id: roomId, epoch: next, e2ee: true, rekey: false, mine: {}, missing: {}, members });
}

async function refreshRoom(roomId: string) {
  const list = await api<RoomKeyInfo[]>("/api/keys/rooms");
  const r = list.find((x) => x.room_id === roomId);
  if (!r) return;
  info.set(roomId, r);
  const m = keys.get(roomId) || new Map<number, Bytes>();
  for (const [e, w] of Object.entries(r.mine)) {
    const raw = m.has(Number(e)) ? null : await unwrap(roomId, Number(e), w);
    if (raw) m.set(Number(e), raw);
  }
  keys.set(roomId, m);
}

/** Garantiza una llave vigente antes de escribir (crea la primera época si hace falta). */
export async function ensureRoomKey(roomId: string): Promise<{ epoch: number; key: Bytes }> {
  let cur = currentKey(roomId);
  if (cur && !info.get(roomId)?.rekey) return cur;
  await rotate(roomId);
  cur = currentKey(roomId);
  if (!cur) throw new Error("No se pudo obtener la llave de cifrado de este chat");
  emit();
  return cur;
}

/** Tras regenerar la identidad: vuelve a envolver para mí todas las épocas que conozco. */
export async function rewrapAllForSelf(newId: Identity, held: Map<string, Map<number, Bytes>>) {
  const old = me;
  me = newId;
  try {
    for (const [roomId, m] of held) {
      for (const [ep, raw] of m) {
        const w = await wrapFor(roomId, ep, newId.uid, newId.xPk, raw);
        await api(`/api/keys/rooms/${roomId}`, { body: { epoch: ep, wrapped: { [newId.uid]: w } } }).catch(() => {});
      }
    }
  } catch (e) {
    me = old;
    throw e;
  }
}

export function snapshotKeys(): Map<string, Map<number, Bytes>> {
  return new Map([...keys].map(([r, m]) => [r, new Map(m)]));
}

/** Solo para pruebas automatizadas (tests/crypto.test.ts). */
export const __test = {
  wrapFor,
  unwrap,
  putKey: (room: string, epoch: number, k: Bytes) => {
    if (!keys.has(room)) keys.set(room, new Map());
    keys.get(room)!.set(epoch, k);
  },
};
