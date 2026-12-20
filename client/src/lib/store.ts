import { useSyncExternalStore } from "react";
import { dismissRoomNotif, initNotify, notifyMessage, setUnreadTitle } from "./notify";
import { api, isTauri, setBearer, setStaleKeysHandler, setUnauthorizedHandler } from "./api";
import { socket } from "./ws";
import { identity, onKeysChanged, reloadRoomKeys, setIdentity, setUserLookup, sync as syncKeys } from "../crypto/keyring";
import { b64 } from "../crypto/core";
import { forgetDevice, isChangingKeys, resumeFromDevice } from "../crypto/session";
import { editMessage, openMessage, openMessages, openPreview, openReminders, prefetchAttachments, sendMessage } from "./e2ee";
import { generateReply, isAway, learn as cloneLearn, learnBatch, loadClone, noteSent, peerKey, settings as cloneSettings, type Ctx } from "./clone";
import { plainText } from "./markdown";
import { stripTags } from "./sanitize";
import { messageChoice, playChatSound, playSfx, setChatRings, setSoundDnd, soundPrefs } from "./sounds";
import { shouldPrefetch } from "./perf";
import { setAliases } from "./util";
import { onServerVersion } from "./updates";
import { loadTheme, type UiState } from "./theme-engine";
import { DEFAULT_PREFS, type Message, type Prefs, type Reminder, type Role, type Room, type User } from "./types";

export type View = "chat" | "wall" | "calendar" | "admin" | "settings" | "friends" | "downloads" | "studio";

export interface FriendsState {
  friends: string[];
  incoming: { id: string; from: string; created_at: number; intro?: string[]; intro_names?: string[]; include_me?: boolean }[];
  outgoing: { id: string; to: string; created_at: number }[];
}

export interface AppState {
  booting: boolean;
  me: User | null;
  role: Role | null;
  vapid: string;
  users: Record<string, User>;
  rooms: Record<string, Room>;
  messages: Record<string, Message[]>;
  hasMore: Record<string, boolean>;
  typing: Record<string, Record<string, number>>;
  activeRoom: string | null;
  view: View;
  wallUser: string | null;
  /** chat desde el que se abrió el muro (para que «←» vuelva a él); wall = muro abierto desde ese chat */
  wallFrom: { room: string; wall: string } | null;
  prefs: Prefs;
  friends: FriendsState;
  reminders: Reminder[];
  connected: boolean;
  toast: { text: string; id: number } | null;
  paletteOpen: boolean;
  mobileMain: boolean;
  replyTo: Message | null;
  /** sesión iniciada pero la identidad E2EE no está en este dispositivo: pedir contraseña */
  locked: boolean;
  /** tema efectivo (presets + JSON + overrides) calculado por el Theme Engine */
  ui: UiState;
  themeErrors: string[];
  /** cambia cuando se sincronizan llaves (re-render de avisos de seguridad) */
  keysRev: number;
}

const initial: AppState = {
  booting: true,
  me: null,
  role: null,
  vapid: "",
  users: {},
  rooms: {},
  messages: {},
  hasMore: {},
  typing: {},
  activeRoom: null,
  view: "chat",
  wallUser: null,
  wallFrom: null,
  prefs: loadLocalPrefs(),
  friends: { friends: [], incoming: [], outgoing: [] },
  reminders: [],
  connected: false,
  toast: null,
  paletteOpen: false,
  mobileMain: false,
  replyTo: null,
  locked: false,
  keysRev: 0,
  ui: { preset: "wa-night", bubble: "whatsapp", sidebar: "left", density: "cozy", avatar: "circle", times: true, align: "split" },
  themeErrors: [],
};

function loadLocalPrefs(): Prefs {
  try {
    const p = JSON.parse(localStorage.getItem("sc_prefs") || "null");
    return p ? { ...DEFAULT_PREFS, ...p } : DEFAULT_PREFS;
  } catch {
    return DEFAULT_PREFS;
  }
}

let state = initial;
const listeners = new Set<() => void>();

export function getState() {
  return state;
}
export function setState(patch: Partial<AppState> | ((s: AppState) => Partial<AppState>)) {
  const p = typeof patch === "function" ? patch(state) : patch;
  if (p.prefs && p.prefs.alias !== state.prefs.alias) setAliases(p.prefs.alias);
  if (p.prefs && p.prefs.chat !== state.prefs.chat) setChatRings(p.prefs.chat);
  state = { ...state, ...p };
  listeners.forEach((l) => l());
}
setAliases(state.prefs.alias);
setChatRings(state.prefs.chat);
function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}
export function useApp<T>(sel: (s: AppState) => T): T {
  return useSyncExternalStore(subscribe, () => sel(state));
}

// ---------------- acciones ----------------

let toastId = 0;
export function toast(text: string) {
  const id = ++toastId;
  setState({ toast: { text, id } });
  window.setTimeout(() => getState().toast?.id === id && setState({ toast: null }), 3200);
}

export function errMsg(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}

/** 🗑️ Borra (para siempre) uno de tus chats Yo a Yo, con todas sus notas. Pide confirmación. */
export async function deleteSelfChat(room: Room): Promise<boolean> {
  if (room.kind !== "self") return false;
  if (!confirm(`¿Borrar el chat Yo a Yo «${room.name}» y todas sus notas?\nNo se puede deshacer.`)) return false;
  try {
    await api(`/api/rooms/${room.id}`, { method: "DELETE" });
  } catch (e) {
    toast(errMsg(e));
    return false;
  }
  const s = getState();
  const rooms = { ...s.rooms };
  delete rooms[room.id];
  const messages = { ...s.messages };
  delete messages[room.id];
  const gone = s.activeRoom === room.id;
  setState({ rooms, messages, ...(gone ? { activeRoom: null, mobileMain: false } : {}) });
  const p = s.prefs;
  if (p.archived.includes(room.id) || p.roomOrder?.includes(room.id) || p.chatTransitions?.[room.id] || p.chat?.[room.id]) {
    const chatTransitions = { ...(p.chatTransitions || {}) };
    delete chatTransitions[room.id];
    const chat = { ...(p.chat || {}) };
    delete chat[room.id];
    updatePrefs({ archived: p.archived.filter((x) => x !== room.id), roomOrder: (p.roomOrder || []).filter((x) => x !== room.id), chatTransitions, chat });
  }
  toast("🗑️ Chat Yo a Yo borrado");
  return true;
}

setUnauthorizedHandler(() => {
  if (getState().me) resetSession();
});

function resetSession() {
  socket.close();
  setBearer(null);
  (window as any).SCCall?.unlisten?.();
  forgetDevice();
  window.clearInterval(refreshTimer);
  localStorage.removeItem("sc_theme_cache");
  setState({ ...initial, booting: false, prefs: getState().prefs });
}

/**
 * Este dispositivo tiene una identidad E2EE vieja (otro dispositivo regeneró las llaves): se deja de
 * usar —en memoria; la copia local se conserva para traspasar llaves antiguas— y se pide la contraseña
 * para descargar la bóveda vigente. Así móvil y PC SIEMPRE comparten la misma identidad.
 */
function lockStaleDevice() {
  const s = getState();
  if (!s.me || s.locked || isChangingKeys()) return;
  setIdentity(null);
  pendingLogin = { user: s.me, role: s.role!, prefs: s.prefs, vapid: s.vapid };
  setState({ locked: true });
}
setStaleKeysHandler(lockStaleDevice);

// el llavero consulta las llaves públicas del estado global
setUserLookup((uid) => getState().users[uid]);
// cada vez que el llavero cambia, reintentar lo que quedó sin llave o sin verificar
let retryTimer: number | undefined;
onKeysChanged(() => {
  setState((s) => ({ keysRev: s.keysRev + 1 }));
  const pending = Object.values(getState().messages).some((l) => l.some((m) => m.sec === "nokey" || m.sec === "bad"));
  if (!pending) return;
  window.clearTimeout(retryTimer);
  retryTimer = window.setTimeout(() => void retryPending(), 150);
});

let pendingLogin: { user: User; role: Role; prefs: Prefs | null; vapid: string } | null = null;

export async function bootstrap() {
  let me: { user: User; role: Role; prefs: Prefs | null; vapid_public: string };
  try {
    me = await api("/api/auth/me");
  } catch {
    return setState({ booting: false });
  }
  await refreshToken();
  if (await resumeFromDevice(me.user.id, me.user.keys)) return afterLogin(me.user, me.role, me.prefs, me.vapid_public);
  // sesión válida pero este dispositivo no tiene las llaves: pedir la contraseña para abrir la bóveda
  pendingLogin = { user: me.user, role: me.role, prefs: me.prefs, vapid: me.vapid_public };
  setState({ me: me.user, role: me.role, booting: false, locked: true });
}

/** Tras desbloquear la bóveda en la pantalla de candado. */
export async function finishUnlock() {
  const p = pendingLogin;
  pendingLogin = null;
  setState({ locked: false });
  if (p) await afterLogin(p.user, p.role, p.prefs, p.vapid);
}

// ---- rotación del token de sesión (detección de robo por reutilización) ----
let refreshTimer: number | undefined;
export async function refreshToken() {
  try {
    const r = await api<{ token: string }>("/api/auth/refresh", { method: "POST" });
    if (isTauri) setBearer(r.token);
  } catch {
    /* la siguiente petición decidirá */
  }
}

export async function afterLogin(user: User, role: Role, prefs: Prefs | null, vapid = "") {
  const merged = prefs && typeof prefs === "object" && Object.keys(prefs).length ? { ...DEFAULT_PREFS, ...prefs } : getState().prefs;
  setState({ me: user, role, prefs: merged, vapid, booting: false, locked: false });
  if (!notifyReady) {
    notifyReady = true;
    // acciones rápidas de la notificación: responder (se cifra aquí, como un envío normal) y marcar como leído
    initNotify(openRoom, { reply: (room, text) => sendChat(room, text, null), read: markRead }).catch(() => {});
    // 15. PermissionsManager: en Android pide una sola vez los permisos que faltan
    void import("./permissions").then((p) => p.autoPermissionsOnLogin()).catch(() => {});
  }
  localStorage.setItem("sc_prefs", JSON.stringify(merged));
  window.clearInterval(refreshTimer);
  refreshTimer = window.setInterval(refreshToken, 6 * 3_600_000);
  if (!vapid) api<{ public_key: string }>("/api/push/vapid").then((v) => setState({ vapid: v.public_key })).catch(() => {});
  await loadUsers();
  await syncKeys().catch(() => {});
  await Promise.all([loadRooms(), loadFriends(), loadReminders(), loadClone(), loadTheme()]);
  socket.onStatus = (c) => {
    setState({ connected: c });
    if (c) {
      // re-sincronizar tras reconexión: usuarios (llaves nuevas), llaves de chat, salas y mensajes
      // perdidos mientras la conexión estaba caída (p. ej. enviados desde el otro dispositivo)
      (async () => {
        await loadUsers().catch(() => {});
        await syncKeys().catch(() => {});
        await loadRooms().catch(() => {});
        const r = getState().activeRoom;
        if (r) await loadMessages(r).catch(() => {});
        retryPending();
      })();
    }
  };
  socket.connect();
  const params = new URLSearchParams(location.search);
  const room = params.get("room");
  const wall = params.get("wall");
  if (room && getState().rooms[room]) openRoom(room);
  else if (wall) openWall(wall);
  else if (params.get("panel") === "friends") setView("friends");
  else if (!getState().activeRoom && getState().view === "chat") {
    // solo si el usuario no abrió ya otro chat mientras cargaba (no "secuestrar" su vista)
    const general = Object.values(getState().rooms).find((r) => r.kind === "group" && r.name === "general");
    if (general && window.innerWidth >= 768) openRoom(general.id);
  }
  if (params.toString()) history.replaceState(null, "", "/");
}

export async function logout() {
  try {
    await api("/api/auth/logout", { method: "POST" });
  } catch {
    /* sesión ya inválida */
  }
  resetSession();
}

export async function loadUsers() {
  const list = await api<User[]>("/api/users");
  setState({ users: Object.fromEntries(list.map((u) => [u.id, u])) });
}

export async function loadRooms() {
  const list = await api<Room[]>("/api/rooms");
  const users = getState().users;
  const withPreviews = await Promise.all(list.map(async (r) => ({ ...r, last_preview: await openPreview(r, users).catch(() => r.last_preview) })));
  setState({ rooms: Object.fromEntries(withPreviews.map((r) => [r.id, r])) });
}

export async function loadFriends() {
  setState({ friends: await api<FriendsState>("/api/friends") });
}

export async function loadReminders() {
  const list = await api<Reminder[]>("/api/reminders");
  setState({ reminders: await openReminders(list, getState().users) });
}

export async function loadMessages(roomId: string, before?: number) {
  const q = before ? `?before=${before}&limit=50` : "?limit=50";
  const res = await api<{ messages: Message[]; reads: Record<string, number>; has_more: boolean }>(
    `/api/rooms/${roomId}/messages${q}`,
  );
  res.messages = await openMessages(res.messages, getState().users);
  if (res.messages.some((m) => m.sec === "bad" || m.sec === "nokey")) healRoom(roomId);
  // empezar a traer P2P las imágenes del historial que aún no están en este dispositivo
  const meId = getState().me?.id;
  if (shouldPrefetch()) for (const m of res.messages.slice(-25)) if (m.author_id !== meId) prefetchAttachments(m);
  setState((s) => {
    const prev = before ? s.messages[roomId] || [] : [];
    const seen = new Set(prev.map((m) => m.id));
    const merged = [...res.messages.filter((m) => !seen.has(m.id)), ...prev].sort((a, b) => a.ts - b.ts);
    const room = s.rooms[roomId];
    return {
      messages: { ...s.messages, [roomId]: merged },
      hasMore: { ...s.hasMore, [roomId]: res.has_more },
      rooms: room ? { ...s.rooms, [roomId]: { ...room, reads: res.reads } } : s.rooms,
    };
  });
}

export function openRoom(id: string) {
  setState({ activeRoom: id, view: "chat", mobileMain: true, replyTo: null, paletteOpen: false });
  loadMessages(id).then(() => markRead(id));
}

export function openWall(userId: string) {
  setState((s) => ({
    view: "wall",
    wallUser: userId,
    mobileMain: true,
    paletteOpen: false,
    // se recuerda el chat de origen; de muro en muro (Top Amigos, firmas) se conserva ese mismo chat
    wallFrom: s.view === "chat" && s.activeRoom ? { room: s.activeRoom, wall: userId } : s.view === "wall" && s.wallFrom ? { ...s.wallFrom, wall: userId } : null,
  }));
}

/** ¿Este muro se abrió desde un chat que sigue existiendo? */
export function wallBackTarget(s: AppState = getState()): string | null {
  const f = s.wallFrom;
  return s.view === "wall" && f && f.wall === s.wallUser && s.rooms[f.room] ? f.room : null;
}

/** «←» en el muro: vuelve al chat de origen (true) o no hay a dónde (false → lista de chats). */
export function wallBack(): boolean {
  const room = wallBackTarget();
  if (!room) return false;
  setState({ wallFrom: null });
  openRoom(room);
  return true;
}

export function setView(view: View) {
  setState({ view, mobileMain: true, paletteOpen: false });
}

export async function markRead(roomId: string) {
  const r = getState().rooms[roomId];
  const me = getState().me;
  if (!r || !me) return;
  void dismissRoomNotif(roomId);
  if ((r.reads[me.id] || 0) >= r.seq && r.unread === 0) return;
  try {
    const res = await api<{ seq: number }>(`/api/rooms/${roomId}/read`, { method: "POST" });
    setState((s) => {
      const room = s.rooms[roomId];
      if (!room) return {};
      return { rooms: { ...s.rooms, [roomId]: { ...room, unread: 0, reads: { ...room.reads, [me.id]: res.seq } } } };
    });
  } catch {
    /* ignorar */
  }
}

export async function openDm(userId: string) {
  try {
    const room = await api<Room>("/api/rooms/dm", { body: { user_id: userId } });
    setState((s) => ({ rooms: { ...s.rooms, [room.id]: room } }));
    openRoom(room.id);
  } catch (e) {
    toast(errMsg(e));
  }
}

let prefsTimer: number | undefined;
export function updatePrefs(patch: Partial<Prefs>) {
  const prefs = { ...getState().prefs, ...patch };
  setState({ prefs });
  localStorage.setItem("sc_prefs", JSON.stringify(prefs));
  window.clearTimeout(prefsTimer);
  prefsTimer = window.setTimeout(() => {
    api("/api/me/prefs", { method: "PUT", body: prefs }).catch(() => {});
  }, 800);
}

// ---------------- mensajes cifrados ----------------

/** Envía (cifrado E2EE) un mensaje desde este dispositivo. */
export async function sendChat(roomId: string, text: string, replyTo: Message | null, files: File[] = []) {
  const m = await sendMessage(roomId, { text, replyTo, files }, getState().users);
  upsertMessage(m);
  if (soundPrefs().chat) playSfx("send");
  const room = getState().rooms[roomId];
  const me = getState().me;
  if (room && me && room.kind !== "self" && text && !m.lock) {
    // aprende cómo respondes EN ESTE CHAT: tu mensaje + lo último que te escribieron antes
    const list = getState().messages[roomId] || [];
    const prev = [...list].reverse().find((x) => x.id !== m.id && x.author_id !== me.id && !x.bot && x.raw);
    const fresh = prev && Date.now() - prev.ts < 30 * 60_000;
    const before = fresh ? list[list.indexOf(prev) - 1] : undefined;
    // ¿ráfaga? (tu mensaje anterior en este chat fue tuyo y hace menos de 90 s)
    const mi = list.findIndex((x) => x.id === m.id);
    const lastBefore = (mi > 0 ? list.slice(0, mi) : list.filter((x) => x.id !== m.id)).at(-1);
    const burst = !!lastBefore && lastBefore.author_id === me.id && !lastBefore.bot && m.ts - lastBefore.ts < 90_000;
    cloneLearn(plainText(text), peerKey(room, me.id), fresh ? plainText(prev.raw || "") : undefined, before?.raw ? plainText(before.raw) : undefined, burst);
  }
  return m;
}

/** "📚 Aprender de mis chats": recorre el historial descifrado y aprende tu estilo por interlocutor. */
export async function learnFromHistory(onProgress?: (done: number, total: number) => void): Promise<number> {
  const s = getState();
  const me = s.me;
  if (!me) return 0;
  const rooms = Object.values(s.rooms).filter((r) => r.kind !== "self");
  let learned = 0;
  for (const [i, r] of rooms.entries()) {
    onProgress?.(i, rooms.length);
    let before: number | undefined;
    const all: Message[] = [];
    for (let page = 0; page < 6; page++) {
      const q = before ? `?before=${before}&limit=50` : "?limit=50";
      const res = await api<{ messages: Message[]; has_more: boolean }>(`/api/rooms/${r.id}/messages${q}`).catch(() => null);
      if (!res?.messages.length) break;
      all.unshift(...(await openMessages(res.messages, getState().users)));
      before = res.messages[0]!.ts;
      if (!res.has_more) break;
    }
    all.sort((a, b) => a.ts - b.ts);
    const items: { text: string; peer: string; prompt?: string; ctx?: string; ts?: number; burst?: boolean }[] = [];
    let lastOther: Message | undefined;
    let beforeOther: Message | undefined;
    let prevMsg: Message | undefined;
    for (const m of all) {
      if (!m.raw || m.deleted || m.lock) continue;
      if (m.author_id === me.id && !m.bot) {
        const fresh = lastOther && m.ts - lastOther.ts < 30 * 60_000;
        items.push({
          text: plainText(m.raw),
          peer: peerKey(r, me.id),
          prompt: fresh ? plainText(lastOther!.raw || "") : undefined,
          ctx: fresh && beforeOther?.raw ? plainText(beforeOther.raw) : undefined,
          ts: m.ts,
          burst: !!prevMsg && prevMsg.author_id === me.id && !prevMsg.bot && m.ts - prevMsg.ts < 90_000,
        });
        lastOther = undefined;
      } else if (m.author_id !== me.id && !m.bot) {
        beforeOther = prevMsg;
        lastOther = m;
      }
      prevMsg = m;
    }
    learnBatch(items);
    learned += items.length;
  }
  onProgress?.(rooms.length, rooms.length);
  return learned;
}

/** Contexto para el gemelo: últimos 30 mensajes descifrados del chat (con hace cuánto se enviaron). */
export function cloneContext(roomId: string, incoming: string): Ctx | null {
  const s = getState();
  const me = s.me;
  const room = s.rooms[roomId];
  if (!me || !room) return null;
  const other = room.kind === "dm" ? room.members.find((u) => u !== me.id) : undefined;
  const history = (s.messages[roomId] || [])
    .filter((m) => m.raw && !m.deleted && !m.lock)
    .slice(-30)
    .map((m) => ({ author: s.users[m.author_id]?.display_name || "Alguien", mine: m.author_id === me.id, text: plainText(m.raw || ""), ago: Math.max(0, (Date.now() - m.ts) / 60_000) }));
  return {
    me: { id: me.id, name: me.display_name, handle: me.handle },
    peer: peerKey(room, me.id),
    peerName: other ? s.users[other]?.display_name || "tu amigo" : "",
    roomName: room.kind === "group" ? `#${room.name}` : "",
    isGroup: room.kind === "group",
    history,
    incoming,
  };
}

export async function editChat(m: Message, text: string) {
  upsertMessage(await editMessage(m, text, getState().users));
}

/** Vuelve a intentar descifrar lo que llegó sin llave (tras recibir/rotar llaves). */
async function retryPending() {
  const s = getState();
  for (const [roomId, list] of Object.entries(s.messages)) {
    if (!list.some((m) => m.sec === "nokey" || m.sec === "bad" || (m.card?.type === "reminder" && m.card.enc && m.sec !== "e2ee"))) continue;
    const fixed = await openMessages(list, getState().users);
    setState((st) => ({ messages: { ...st.messages, [roomId]: fixed } }));
  }
  loadRooms().catch(() => {});
  loadReminders().catch(() => {});
}

// 🤖 gemelo digital: responde en tu lugar cuando estás ausente (DMs y, si quieres, menciones en salas)
const cloneBusy = new Set<string>();
const cloneLog = new Map<string, number[]>();
function maybeCloneReply(m: Message) {
  const s = getState();
  const me = s.me;
  const room = s.rooms[m.room_id];
  if (!me?.clone_enabled || !room || m.author_id === me.id || m.bot || m.sec !== "e2ee" || !m.raw || m.lock) return;
  const mentioned = room.kind === "group" && cloneSettings().groups && m.raw.toLowerCase().includes(`@${me.handle.toLowerCase()}`);
  if (!(room.kind === "dm" || mentioned) || !isAway() || cloneBusy.has(room.id)) return;
  // anti-bucle: máx. 8 respuestas por chat cada 10 min (sigue la conversación, pero no sin fin)
  const now = Date.now();
  const recent = (cloneLog.get(room.id) || []).filter((t) => now - t < 10 * 60_000);
  if (recent.length >= 8) return;
  cloneBusy.add(room.id);
  const ctx = cloneContext(room.id, plainText(m.raw));
  if (!ctx) return void cloneBusy.delete(room.id);
  // retardo humano: leer (según lo que te escribieron) + escribir (según el largo de la respuesta), 2.5–8 s
  const humanDelay = (incoming: string, reply: string) => {
    const read = Math.min(2500, 600 + incoming.length * 25);
    const type = Math.min(5500, reply.length * 55);
    return Math.max(2500, Math.min(8000, (read + type) * (0.85 + Math.random() * 0.3)));
  };
  const t0 = Date.now();
  let typing: number | undefined;
  const sleep = (ms: number) => new Promise((r) => window.setTimeout(r, ms));
  const youAnswered = () => {
    // si mientras tanto respondiste tú (o llegó otro mensaje tuyo), no enviar
    const latest = (getState().messages[room.id] || []).at(-1);
    return !!latest && latest.author_id === me.id && !latest.bot && latest.id !== m.id;
  };
  (async () => {
    try {
      // primero decide (el motor local es instantáneo): si no sabe qué responderías, ni siquiera "escribe"
      const { parts } = await generateReply(ctx);
      if (!parts.length) return;
      typing = window.setTimeout(() => socket.send({ type: "typing", room: room.id, active: true }), Math.max(0, 700 - (Date.now() - t0)));
      await sleep(Math.max(0, humanDelay(ctx.incoming, parts[0]!) - (Date.now() - t0)));
      for (const [i, part] of parts.entries()) {
        if (youAnswered()) return;
        if (i > 0) {
          // ráfaga: segundo mensajito tras una pausa corta, "escribiendo…" otra vez
          socket.send({ type: "typing", room: room.id, active: true });
          await sleep(Math.max(1200, Math.min(4000, 900 + part.length * 50)));
          if (youAnswered()) return;
        }
        const sent = await sendMessage(room.id, { text: part, replyTo: i === 0 ? m : null, bot: true }, getState().users);
        upsertMessage(sent);
        noteSent(ctx.peer, part);
      }
      cloneLog.set(room.id, [...recent, Date.now()]);
    } catch {
      /* otro dispositivo tuyo ya respondió (409) o la sala rotó */
    } finally {
      if (typing !== undefined) {
        window.clearTimeout(typing);
        socket.send({ type: "typing", room: room.id, active: false });
      }
      cloneBusy.delete(room.id);
    }
  })();
}

export function upsertMessage(m: Message) {
  setState((s) => {
    const list = s.messages[m.room_id];
    if (!list) return {};
    const i = list.findIndex((x) => x.id === m.id);
    const next = i >= 0 ? list.map((x) => (x.id === m.id ? m : x)) : [...list, m];
    return { messages: { ...s.messages, [m.room_id]: next } };
  });
}


// eslint-disable-next-line @typescript-eslint/no-explicit-any
/** Un mensaje no verificó: refrescar llaves públicas y sobres de la sala, y reintentar (máx. 1 cada 15 s). */
const healing = new Map<string, number>();
function healRoom(roomId: string) {
  const last = healing.get(roomId) || 0;
  if (Date.now() - last < 15_000) return;
  healing.set(roomId, Date.now());
  (async () => {
    await loadUsers().catch(() => {});
    await reloadRoomKeys(roomId).catch(() => {});
    await retryPending();
  })();
}

async function onNewMessage(ev: any) {
  const s = getState();
  const m: Message = await openMessage(ev.message, s.users);
  upsertMessage(m);
  if ((m.author_id !== s.me?.id || m.bot) && shouldPrefetch()) prefetchAttachments(m); // las imágenes P2P empiezan a llegar ya
  if (m.sec === "bad" || m.sec === "nokey") healRoom(m.room_id);
  if (ev.room?.last_msg) ev.room.last_preview = await openPreview({ ...s.rooms[m.room_id], ...ev.room }, s.users).catch(() => ev.room.last_preview);
      const room = getState().rooms[m.room_id];
      if (!room) {
        loadRooms();
        return;
      }
      const mine = m.author_id === s.me?.id && !m.bot;
      const active = getState().activeRoom === m.room_id && document.visibilityState === "visible" && getState().view === "chat";
      setState((st) => ({
        rooms: {
          ...st.rooms,
          [m.room_id]: {
            ...room,
            ...ev.room,
            unread: mine || active ? 0 : (room.unread || 0) + 1,
            reads: mine ? { ...room.reads, [s.me!.id]: m.seq } : room.reads,
          },
        },
        typing: { ...st.typing, [m.room_id]: Object.fromEntries(Object.entries(st.typing[m.room_id] || {}).filter(([u]) => u !== m.author_id)) },
      }));
      if (active && !mine) markRead(m.room_id);
  const st = getState();
  // 🃏 sonidos de mesa de póker (con la app a la vista; en segundo plano suena la notificación del sistema)
  // (escritorio: también con la ventana oculta en la bandeja)
  if (!mine && (document.visibilityState === "visible" || isTauri) && st.me) {
    const mentioned = !!m.text && new RegExp(`@${st.me.handle}\\b`, "i").test(stripTags(m.text));
    const custom = messageChoice(st.prefs.chat?.[m.room_id]?.sound, mentioned, (st.rooms[m.room_id] || room)?.kind === "group");
    if (active) soundPrefs().chat && void playChatSound(custom, mentioned ? "mention" : "receive");
    else if (!(st.prefs.muted || []).includes(m.room_id) || mentioned) void playChatSound(custom, mentioned ? "mention" : "notify");
    if (st.prefs.chat?.[m.room_id]?.vibrate && !active) navigator.vibrate?.([60, 40, 60]);
  }
  // 🔕 No molestar: sin avisos locales (el servidor tampoco manda push)
  if (st.me && st.me.presence?.kind !== "dnd") notifyMessage(m, getState().rooms[m.room_id] || room, st.users, st.me.id, st.prefs.chat?.[m.room_id]?.hidePreview || st.prefs.lockedChats?.includes(m.room_id) ? "discreet" : st.prefs.notify || "detailed", st.prefs.muted || [], active).catch(() => {});
  maybeCloneReply(m);
}

// ---------------- eventos en tiempo real ----------------

socket.on((ev) => {
  const s = getState();
  switch (ev.type) {
    case "hello": {
      onServerVersion(ev.version);
      const online = new Set<string>(ev.online);
      setState({
        users: Object.fromEntries(Object.entries(s.users).map(([id, u]) => [id, { ...u, online: online.has(id) }])),
      });
      break;
    }
    case "activity": {
      const u = s.users[ev.user_id];
      if (u) {
        const nu = { ...u, activity: ev.activity };
        setState({ users: { ...s.users, [u.id]: nu }, ...(s.me?.id === u.id ? { me: { ...s.me, activity: ev.activity } } : {}) });
      }
      break;
    }
    case "presence": {
      const u = s.users[ev.user_id];
      if (u) setState({ users: { ...s.users, [u.id]: { ...u, online: ev.online, last_seen: ev.last_seen ?? u.last_seen } } });
      break;
    }
    case "user.update": {
      const keysChanged = JSON.stringify(s.users[ev.user.id]?.keys ?? null) !== JSON.stringify(ev.user.keys ?? null);
      setState({ users: { ...s.users, [ev.user.id]: ev.user } });
      if (keysChanged) syncKeys().then(retryPending).catch(() => {});
      if (s.me?.id === ev.user.id) {
        setState({ me: ev.user });
        setSoundDnd(ev.user.presence?.kind === "dnd");
        const mine = identity();
        if (mine && ev.user.keys && ev.user.keys.ed !== b64(mine.edPk)) lockStaleDevice();
      }
      break;
    }
    case "user.delete": {
      const users = { ...s.users };
      delete users[ev.user_id];
      setState({ users });
      break;
    }
    case "message.new": {
      void onNewMessage(ev);
      break;
    }
    case "message.update":
      openMessage(ev.message, s.users).then(upsertMessage);
      break;
    case "keys.update":
      syncKeys().then(retryPending).catch(() => {});
      break;

    case "read": {
      const room = s.rooms[ev.room];
      if (room) setState({ rooms: { ...s.rooms, [room.id]: { ...room, reads: { ...room.reads, [ev.user_id]: ev.seq } } } });
      break;
    }
    case "typing": {
      const cur = { ...(s.typing[ev.room] || {}) };
      if (ev.active) cur[ev.user_id] = Date.now() + 5000;
      else delete cur[ev.user_id];
      setState({ typing: { ...s.typing, [ev.room]: cur } });
      break;
    }
    case "room.update":
      loadRooms();
      break;
    case "matrix.update":
      // la matriz de conexiones cambió: recargar quién veo, mis salas y mis amigos
      loadUsers().then(loadRooms).catch(() => {});
      loadFriends();
      break;
    case "room.delete": {
      const rooms = { ...s.rooms };
      delete rooms[ev.room_id];
      setState({ rooms, activeRoom: s.activeRoom === ev.room_id ? null : s.activeRoom });
      break;
    }
    case "friends.update":
      loadFriends();
      api<{ user: User }>("/api/auth/me").then((r) => setState({ me: r.user })).catch(() => {});
      if (ev.request_from) toast(`👋 ${s.users[ev.request_from]?.display_name || "Alguien"} te envió solicitud de amistad`);
      break;
    case "reminder.fire":
      toast(`⏰ ${ev.reminder.title}`);
      loadReminders();
      break;
    case "reminder.update":
      setState({ reminders: s.reminders.map((r) => (r.id === ev.reminder.id ? ev.reminder : r)) });
      break;
    case "guestbook.new":
      toast(`📖 ${s.users[ev.entry.author_id]?.display_name || "Alguien"} firmó tu muro`);
      break;
    case "session.revoked":
      toast("Sesión revocada");
      resetSession();
      break;
  }
});

// limpiar indicadores "escribiendo…" vencidos
window.setInterval(() => {
  const now = Date.now();
  const t = getState().typing;
  let changed = false;
  const next: AppState["typing"] = {};
  for (const [room, users] of Object.entries(t)) {
    const kept = Object.fromEntries(Object.entries(users).filter(([, exp]) => exp > now));
    if (Object.keys(kept).length !== Object.keys(users).length) changed = true;
    next[room] = kept;
  }
  if (changed) setState({ typing: next });
}, 2000);

document.addEventListener("visibilitychange", () => {
  const r = getState().activeRoom;
  if (document.visibilityState === "visible" && r && getState().view === "chat") markRead(r);
  // al volver del segundo plano (Android suspende el WebView): ponerse al día aunque el socket siga "vivo"
  if (document.visibilityState === "visible" && getState().me && Date.now() - lastCatchUp > 15_000) {
    lastCatchUp = Date.now();
    loadRooms()
      .then(() => (r ? loadMessages(r) : undefined))
      .catch(() => {});
  }
});
let lastCatchUp = 0;
let notifyReady = false;

/** Silenciar / reactivar las notificaciones de un chat (se sincroniza entre dispositivos y lo respeta el push del servidor). */
export function toggleMute(roomId: string) {
  const cur = getState().prefs.muted || [];
  updatePrefs({ muted: cur.includes(roomId) ? cur.filter((x) => x !== roomId) : [...cur, roomId] });
}

// "(n) SquadCore" con los no leídos de chats no silenciados
subscribe(() => {
  const s = getState();
  const muted = new Set(s.prefs.muted || []);
  const archived = new Set(s.prefs.archived || []);
  let n = 0;
  for (const r of Object.values(s.rooms)) if (!muted.has(r.id) && !archived.has(r.id)) n += r.unread || 0;
  setUnreadTitle(s.me ? n : 0);
});
