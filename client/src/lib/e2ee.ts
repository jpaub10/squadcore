// Puente entre el cifrado E2EE y el estado de la app: todo se descifra al llegar
// (carga, WebSocket) y todo se cifra antes de salir del dispositivo.
import { isLocked } from "./lockmsg";
import { decryptFileBytes, decryptFileUrl, decryptMessage, decryptRaffle, decryptReminder, encryptFile, encryptMessage, encryptRaffle, encryptReminder, newMessageId, type Enc, type EncAttachment, type MsgPayload } from "../crypto/messages";
import { fetchP2P, fetchVerified, getLocal, hashOf, mailboxStash, prefetchP2P, putLocal, type P2PStatus } from "./p2p";
import { b64 } from "../crypto/core";
import { currentKey, ensureRoomKey, identity } from "../crypto/keyring";
import { api, mediaUrl } from "./api";
import { prepareImage } from "./image-prep";
import { plainText, renderRich } from "./markdown";
import { stripTags } from "./sanitize";
import type { Attachment, Message, Reminder, Room } from "./types";

type Users = Record<string, { keys?: { x: string; ed: string } | null; key_history?: { x: string; ed: string }[] }>;

/** Llaves Ed25519 con las que pudo firmar el autor: la vigente y las anteriores (regeneraciones). */
function edOf(uid: string, users: Users): string[] {
  const me = identity();
  const u = users[uid];
  const list = [u?.keys?.ed, ...(u?.key_history || []).map((k) => k.ed).reverse()];
  if (me && uid === me.uid) list.unshift(b64(me.edPk));
  return [...new Set(list.filter((x): x is string => !!x))];
}

/** Descifra un mensaje del servidor (si viene cifrado) y lo deja listo para la UI. */
export async function openMessage(m: Message, users: Users): Promise<Message> {
  let out: Message = { ...m };
  if (m.enc) {
    const r = await decryptMessage(m.room_id, m.author_id, m.id, m.enc, edOf(m.author_id, users));
    out.sec = r.status;
    if (r.data) {
      out.raw = r.data.text;
      out.text = r.data.text ? renderRich(r.data.text) : "";
      // 🔐 mensaje con clave: el contenido real solo se ve al abrirlo con la clave propia
      if (isLocked(r.data.text)) {
        out.lock = r.data.text;
        out.raw = "🔐 Mensaje con clave";
        out.text = "";
      }
      out.attachments = (r.data.att || []).map((a) => ({ url: a.url, kind: a.kind, width: a.w, height: a.h, enc: { k: a.k, n: a.n, mime: a.mime, h: a.fh, t: typeof a.t === "string" && a.t.startsWith("data:image/jpeg;base64,") && a.t.length <= 4096 ? a.t : undefined } }));
      if (out.reply_to && r.data.reply) out.reply_to = { ...out.reply_to, excerpt: r.data.reply.excerpt };
    } else {
      out.text = "";
      out.attachments = [];
    }
  } else if (!m.deleted) {
    // registros de llamada: mensaje del sistema (sin candado)
    out.sec = m.card?.type === "call" || m.card?.type === "raffle" || m.card?.type === "raffle_result" || (m.card?.type === "reminder" && m.card.enc) ? undefined : "plain";
    out.raw = stripTags(m.text);
  }
  if ((m.card?.type === "raffle" || m.card?.type === "raffle_result") && m.card.enc) {
    const r = await decryptRaffle(m.room_id, m.card.by, m.card.enc as Enc, edOf(m.card.by, users));
    out = { ...out, card: { ...m.card, title: r.data?.title ?? "🔒 Rifa", prize: r.data?.prize ?? "" } as typeof m.card };
  }
  if (m.card?.type === "reminder" && m.card.enc) {
    const r = await decryptReminder(m.room_id, m.author_id, m.card.enc as Enc, edOf(m.author_id, users));
    out = { ...out, sec: r.status, card: { ...m.card, title: r.data?.title ?? "🔒 (no se pudo descifrar)", notes: r.data?.notes ?? "" } };
  }
  return out;
}

export function openMessages(list: Message[], users: Users) {
  return Promise.all(list.map((m) => openMessage(m, users)));
}

/** Preview descifrado del último mensaje de una sala (lista de chats). */
export async function openPreview(room: Room, users: Users): Promise<string> {
  const lm = room.last_msg;
  if (!lm) return room.last_preview;
  const r = await decryptMessage(room.id, lm.author_id, lm.id, lm.enc as Enc, edOf(lm.author_id, users));
  if (!r.data) return r.status === "nokey" ? "🔒 Mensaje cifrado" : "⚠️ Mensaje no verificable";
  const t = isLocked(r.data.text) ? "🔐 Mensaje con clave" : plainText(r.data.text) || (r.data.att?.length ? "📎 imagen" : "");
  return (lm.bot ? "🤖 " : "") + t.slice(0, 80);
}

/**
 * Prepara (redimensiona/comprime), cifra y deja los adjuntos en este dispositivo. Viajan primero P2P
 * (dispositivo a dispositivo; quien ya lo descargó también lo comparte). De respaldo queda una copia
 * YA CIFRADA en el buzón del servidor (sin la llave, no puede verla), que se borra sola al entregarse.
 */
async function encryptAttachments(roomId: string, files: File[]): Promise<EncAttachment[]> {
  const out: EncAttachment[] = [];
  for (const f of files.slice(0, 6)) {
    const { blob, meta } = await encryptFile(await prepareImage(f));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const h = await hashOf(bytes);
    await putLocal(h, bytes);
    mailboxStash(roomId, h); // copia cifrada de respaldo (llega aunque cierres la app)
    out.push({ url: `p2p:${h}`, ...meta, fh: h });
  }
  return out;
}

export interface SendOpts {
  text: string;
  replyTo?: Message | null;
  files?: File[];
  bot?: boolean;
}

/** Cifra y envía un mensaje. Nunca envía texto en claro. */
export async function sendMessage(roomId: string, o: SendOpts, users: Users): Promise<Message> {
  if (!identity()) throw new Error("🔒 Desbloquea tu cifrado para enviar mensajes");
  const { epoch, key } = await ensureRoomKey(roomId);
  const att = o.files?.length ? await encryptAttachments(roomId, o.files) : undefined;
  const payload: MsgPayload = {
    v: 1,
    text: o.text,
    att,
    reply: o.replyTo ? { id: o.replyTo.id, excerpt: (o.replyTo.raw ?? stripTags(o.replyTo.text)).slice(0, 100) || "📎" } : undefined,
    ts: Date.now(),
  };
  const id = newMessageId();
  const enc = await encryptMessage(roomId, id, epoch, key, payload);
  const m = await api<Message>(`/api/rooms/${roomId}/messages`, { body: { id, enc, reply_to: o.replyTo?.id, bot: !!o.bot } });
  return openMessage(m, users);
}

export async function editMessage(m: Message, text: string, users: Users): Promise<Message> {
  if (!m.enc) {
    // mensaje antiguo en claro: se puede editar en claro solo si la sala aún no está cifrada
    return api<Message>(`/api/rooms/${m.room_id}/messages/${m.id}`, { method: "PATCH", body: { text } }).then((x) => openMessage(x, users));
  }
  const { epoch, key } = currentKey(m.room_id) ?? (await ensureRoomKey(m.room_id));
  const att = m.attachments
    .filter((a) => a.enc)
    .map((a) => ({ url: a.url, kind: a.kind, w: a.width ?? undefined, h: a.height ?? undefined, k: a.enc!.k, n: a.enc!.n, mime: a.enc!.mime, ...(a.enc!.h ? { fh: a.enc!.h } : {}), ...(a.enc!.t ? { t: a.enc!.t } : {}) }));
  const payload: MsgPayload = { v: 1, text, att: att.length ? att : undefined, reply: m.reply_to ? { id: m.reply_to.id, excerpt: m.reply_to.excerpt } : undefined, ts: Date.now() };
  const enc = await encryptMessage(m.room_id, m.id, epoch, key, payload);
  const res = await api<Message>(`/api/rooms/${m.room_id}/messages/${m.id}`, { method: "PATCH", body: { enc } });
  return openMessage(res, users);
}

const srcCache = new Map<string, Promise<string>>();

/**
 * URL mostrable de un adjunto (descifra los E2EE a un blob: local).
 * Orden: copia local → P2P desde quien lo tenga (si hay alguien) → servidor (si hay copia) .
 */
/** Al llegar un mensaje con adjuntos solo-P2P, traerlos ya en segundo plano (≠ esperar a abrir el chat). */
export function prefetchAttachments(m: Message) {
  for (const a of m.attachments || []) if (a.enc?.h && a.url.startsWith("p2p:")) prefetchP2P(m.room_id, a.enc.h);
}

export function attachmentSrc(a: Attachment, roomId?: string, peerOnline = false, onStatus?: (s: P2PStatus, pct?: number) => void): Promise<string> {
  if (!a.enc) return Promise.resolve(mediaUrl(a.url));
  const enc = a.enc;
  if (!enc.h || !roomId) return decryptFileUrl(mediaUrl(a.url), { url: a.url, kind: a.kind, k: enc.k, n: enc.n, mime: enc.mime });
  const key = `${enc.h}#${enc.n}`;
  let p = srcCache.get(key);
  if (!p) {
    p = (async () => {
      const onServer = !a.url.startsWith("p2p:");
      let bytes = await getLocal(enc.h!);
      if (!bytes && (!onServer || peerOnline)) {
        try {
          bytes = await fetchP2P(roomId, enc.h!, onStatus);
        } catch (e) {
          if (!onServer) throw e;
        }
      }
      if (!bytes) bytes = await fetchVerified(a.url, enc.h); // copia de respaldo en el servidor (y queda en caché local)
      return decryptFileBytes(bytes, enc);
    })();
    p.catch(() => srcCache.delete(key));
    srcCache.set(key, p);
  }
  return p;
}

// ---------------- recordatorios ----------------

export async function sealRaffle(roomId: string, title: string, prize: string) {
  const { epoch, key } = await ensureRoomKey(roomId);
  return encryptRaffle(roomId, epoch, key, { title, prize });
}

export async function sealReminder(roomId: string, title: string, notes: string) {
  const { epoch, key } = await ensureRoomKey(roomId);
  return encryptReminder(roomId, epoch, key, { title, notes });
}

export async function openReminders(list: Reminder[], users: Users): Promise<Reminder[]> {
  return Promise.all(
    list.map(async (r) => {
      if (!r.enc) return r;
      const d = await decryptReminder(r.room_id, r.owner_id, r.enc as Enc, edOf(r.owner_id, users));
      return { ...r, title: d.data?.title ?? "🔒 Recordatorio cifrado", notes: d.data?.notes ?? "", sec: d.status };
    }),
  );
}
