// Cifrado de mensajes, recordatorios y adjuntos.
// Cada payload: AES-256-GCM con la llave de sala (nonce aleatorio de 96 bits) y AAD que ata
// sala + autor + id del mensaje + época; además va firmado con Ed25519 del autor. Así:
// - el servidor no puede leerlo ni modificarlo (GCM),
// - un miembro no puede hacerse pasar por otro (firma),
// - un mensaje no se puede "reinyectar" en otra sala ni con otro id (anti-replay por AAD + firma).
import { Ed, b64, concat, keyFor, open, rand, seal, td, te, unb64 } from "./index";
import { identity } from "./keyring";

export interface Enc {
  v: 1;
  e: number;
  n: string;
  c: string;
  s: string;
}

export interface EncAttachment {
  url: string;
  kind: "gif" | "image";
  w?: number;
  h?: number;
  /** llave AES del archivo (solo viaja dentro del mensaje cifrado) */
  k: string;
  n: string;
  mime: string;
  /** SHA-256 del archivo CIFRADO (id para la transferencia P2P y verificación de integridad) */
  fh?: string;
  /** miniatura borrosa diminuta (data:image/jpeg, ~1 KB) para mostrar al instante mientras llega */
  t?: string;
}

export interface MsgPayload {
  v: 1;
  text: string;
  att?: EncAttachment[];
  reply?: { id: string; excerpt: string };
  ts: number;
}

export type SecStatus = "e2ee" | "plain" | "nokey" | "bad";

const msgAad = (room: string, author: string, id: string, epoch: number) => `sc-msg-v1|${room}|${author}|${id}|${epoch}`;
const remAad = (room: string, owner: string, epoch: number) => `sc-rem-v1|${room}|${owner}|${epoch}`;
const rafAad = (room: string, owner: string, epoch: number) => `sc-raffle-v1|${room}|${owner}|${epoch}`;

async function encryptJson(aad: string, epoch: number, key: Uint8Array, obj: unknown): Promise<Enc> {
  const me = identity();
  if (!me) throw new Error("Desbloquea tu cifrado primero");
  const { n, c } = await seal(key, te.encode(JSON.stringify(obj)), aad);
  const nb = b64(n);
  const cb = b64(c);
  return { v: 1, e: epoch, n: nb, c: cb, s: b64(Ed.sign(`${aad}|${nb}|${cb}`, me.edSk)) };
}

/** `signerEd`: llave Ed25519 vigente del autor, o lista [vigente, …anteriores] para mensajes antiguos. */
export type SignerEd = string | (string | undefined)[] | undefined;

async function decryptJson<T>(aad: (epoch: number) => string, roomId: string, enc: Enc, signerEd: SignerEd): Promise<{ data?: T; status: SecStatus }> {
  const key = keyFor(roomId, enc.e);
  if (!key) return { status: "nokey" };
  const a = aad(enc.e);
  const cands = (Array.isArray(signerEd) ? signerEd : [signerEd]).filter((x): x is string => !!x);
  const signed = `${a}|${enc.n}|${enc.c}`;
  if (!cands.some((ed) => { try { return Ed.verify(unb64(enc.s), signed, unb64(ed)); } catch { return false; } })) return { status: "bad" };
  try {
    return { data: JSON.parse(td.decode(await open(key, unb64(enc.n), unb64(enc.c), a))) as T, status: "e2ee" };
  } catch {
    return { status: "bad" };
  }
}

export function newMessageId(): string {
  return [...rand(16)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function encryptMessage(roomId: string, msgId: string, epoch: number, key: Uint8Array, p: MsgPayload): Promise<Enc> {
  return encryptJson(msgAad(roomId, identity()!.uid, msgId, epoch), epoch, key, p);
}

export function decryptMessage(roomId: string, authorId: string, msgId: string, enc: Enc, authorEd: SignerEd) {
  return decryptJson<MsgPayload>((e) => msgAad(roomId, authorId, msgId, e), roomId, enc, authorEd);
}

export interface ReminderPayload {
  title: string;
  notes: string;
}

export function encryptReminder(roomId: string, epoch: number, key: Uint8Array, p: ReminderPayload): Promise<Enc> {
  return encryptJson(remAad(roomId, identity()!.uid, epoch), epoch, key, p);
}

export function decryptReminder(roomId: string, ownerId: string, enc: Enc, ownerEd: SignerEd) {
  return decryptJson<ReminderPayload>((e) => remAad(roomId, ownerId, e), roomId, enc, ownerEd);
}

export interface RafflePayload {
  title: string;
  prize: string;
}
export function encryptRaffle(roomId: string, epoch: number, key: Uint8Array, p: RafflePayload): Promise<Enc> {
  return encryptJson(rafAad(roomId, identity()!.uid, epoch), epoch, key, p);
}
export function decryptRaffle(roomId: string, ownerId: string, enc: Enc, ownerEd: SignerEd) {
  return decryptJson<RafflePayload>((e) => rafAad(roomId, ownerId, e), roomId, enc, ownerEd);
}

// ---------------- datos personales (solo yo): perfil del clon ----------------

export async function sealPersonal(label: string, obj: unknown): Promise<{ n: string; c: string }> {
  const me = identity();
  if (!me) throw new Error("sin identidad");
  const { n, c } = await seal(me.personal, te.encode(JSON.stringify(obj)), `sc-personal-v1|${me.uid}|${label}`);
  return { n: b64(n), c: b64(c) };
}

export async function openPersonal<T>(label: string, blob: { n: string; c: string }): Promise<T | null> {
  const me = identity();
  if (!me) return null;
  try {
    return JSON.parse(td.decode(await open(me.personal, unb64(blob.n), unb64(blob.c), `sc-personal-v1|${me.uid}|${label}`))) as T;
  } catch {
    return null;
  }
}

// ---------------- adjuntos cifrados ----------------

const MAGIC = te.encode("SCE1");

/** Magic bytes de imágenes permitidas (se validan antes de cifrar y después de descifrar). */
export function sniffImage(b: Uint8Array): { mime: string; kind: "gif" | "image" } | null {
  const h = (i: number) => b[i];
  if (h(0) === 0x47 && h(1) === 0x49 && h(2) === 0x46 && h(3) === 0x38) return { mime: "image/gif", kind: "gif" };
  if (h(0) === 0x89 && h(1) === 0x50 && h(2) === 0x4e && h(3) === 0x47) return { mime: "image/png", kind: "image" };
  if (h(0) === 0xff && h(1) === 0xd8 && h(2) === 0xff) return { mime: "image/jpeg", kind: "image" };
  if (h(0) === 0x52 && h(1) === 0x49 && h(2) === 0x46 && h(3) === 0x46 && h(8) === 0x57 && h(9) === 0x45 && h(10) === 0x42 && h(11) === 0x50)
    return { mime: "image/webp", kind: "image" };
  return null;
}

export async function encryptFile(file: Blob): Promise<{ blob: Blob; meta: Omit<EncAttachment, "url"> }> {
  const plain = new Uint8Array(await file.arrayBuffer());
  const t = sniffImage(plain);
  if (!t) throw new Error("Solo se permiten imágenes GIF, PNG, JPG o WEBP");
  const dims = await imageSize(file).catch(() => null);
  const thumb = await thumbnail(file).catch(() => undefined);
  const key = rand(32);
  const { n, c } = await seal(key, plain, "sc-file-v1");
  return {
    blob: new Blob([concat(MAGIC, n, c)], { type: "application/octet-stream" }),
    meta: { kind: t.kind, mime: t.mime, k: b64(key), n: b64(n), w: dims?.w, h: dims?.h, ...(thumb ? { t: thumb } : {}) },
  };
}

/** Miniatura de ≤ 24 px de lado en JPEG (se muestra difuminada): ~0.5–1.5 KB dentro del mensaje cifrado. */
async function thumbnail(file: Blob): Promise<string | undefined> {
  const bmp = await createImageBitmap(file);
  const s = 24 / Math.max(bmp.width, bmp.height);
  const w = Math.max(1, Math.round(bmp.width * s));
  const h = Math.max(1, Math.round(bmp.height * s));
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  c.getContext("2d")!.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  const url = c.toDataURL("image/jpeg", 0.6);
  return url.length <= 2048 ? url : undefined;
}

async function imageSize(file: Blob): Promise<{ w: number; h: number }> {
  const bmp = await createImageBitmap(file);
  const r = { w: bmp.width, h: bmp.height };
  bmp.close();
  return r;
}

const fileCache = new Map<string, Promise<string>>();

/** Descifra y valida un adjunto ya descargado (formato SCE1) → blob: URL. */
export async function decryptFileBytes(buf: Uint8Array, a: Pick<EncAttachment, "k" | "mime">): Promise<string> {
  if (buf.length < 4 + 12 + 16 || td.decode(buf.subarray(0, 4)) !== "SCE1") throw new Error("archivo inválido");
  const plain = await open(unb64(a.k), buf.subarray(4, 16), buf.subarray(16), "sc-file-v1");
  const t = sniffImage(plain);
  if (!t || t.mime !== a.mime) throw new Error("el contenido no coincide con el tipo declarado");
  return URL.createObjectURL(new Blob([plain], { type: t.mime }));
}

/** Descarga, descifra y valida un adjunto; devuelve un blob: URL para <img>. */
export function decryptFileUrl(src: string, a: EncAttachment): Promise<string> {
  const key = `${src}#${a.n}`;
  let p = fileCache.get(key);
  if (!p) {
    p = (async () => {
      const res = await fetch(src, { credentials: "omit", referrerPolicy: "no-referrer" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = new Uint8Array(await res.arrayBuffer());
      if (buf.length < 4 + 12 + 16 || td.decode(buf.subarray(0, 4)) !== "SCE1") throw new Error("archivo inválido");
      const plain = await open(unb64(a.k), buf.subarray(4, 16), buf.subarray(16), "sc-file-v1");
      const t = sniffImage(plain);
      if (!t || t.mime !== a.mime) throw new Error("el contenido no coincide con el tipo declarado");
      return URL.createObjectURL(new Blob([plain], { type: t.mime }));
    })();
    p.catch(() => fileCache.delete(key));
    fileCache.set(key, p);
  }
  return p;
}
