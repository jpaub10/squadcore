import { useSyncExternalStore } from "react";
import { api, isTauri, setBearer, setStaleKeysHandler, setUnauthorizedHandler } from "./api";
import { socket } from "./ws";
import { identity, onKeysChanged, reloadRoomKeys, setIdentity, setUserLookup, sync as syncKeys } from "../crypto/keyring";
import { b64 } from "../crypto/core";
import { forgetDevice, isChangingKeys, resumeFromDevice } from "../crypto/session";
import { editMessage, openMessage, openMessages, openPreview, openReminders, sendMessage } from "./e2ee";
import { generate as cloneGenerate, isAway, learn as cloneLearn, loadClone } from "./clone";
import { plainText } from "./markdown";
import { loadTheme, type UiState } from "./theme-engine";
import { DEFAULT_PREFS, type Message, type Prefs, type Reminder, type Role, type Room, type User } from "./types";

export type View = "chat" | "wall" | "calendar" | "admin" | "settings" | "friends" | "downloads" | "studio";

export interface FriendsState {
  friends: string[];
  incoming: { id: string; from: string; created_at: number }[];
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
  state = { ...state, ...p };
  listeners.forEach((l) => l());
}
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

setUnauthorizedHandler(() => {
  if (getState().me) resetSession();
});

function resetSession() {
  socket.close();
  setBearer(null);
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
  setState({ view: "wall", wallUser: userId, mobileMain: true, paletteOpen: false });
}

export function setView(view: View) {
  setState({ view, mobileMain: true, paletteOpen: false });
}

export async function markRead(roomId: string) {
  const r = getState().rooms[roomId];
  const me = getState().me;
  if (!r || !me) return;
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
  const room = getState().rooms[roomId];
  const me = getState().me;
  if (room && me && room.kind !== "self" && text) cloneLearn(plainText(text), room.kind === "dm" ? room.members.find((u) => u !== me.id) : undefined);
  return m;
}

export async function editChat(m: Message, text: string) {
  upsertMessage(await editMessage(m, text, getState().users));
}

/** Vuelve a intentar descifrar lo que llegó sin llave (tras recibir/rotar llaves). */
async function retryPending() {
  const s = getState();
  for (const [roomId, list] of Object.entries(s.messages)) {
    if (!list.some((m) => m.sec === "nokey" || m.sec === "bad" || (m.card?.enc && m.sec !== "e2ee"))) continue;
    const fixed = await openMessages(list, getState().users);
    setState((st) => ({ messages: { ...st.messages, [roomId]: fixed } }));
  }
  loadRooms().catch(() => {});
  loadReminders().catch(() => {});
}

// 🤖 respuestas del Auto-Clon local (solo si estás ausente y lo activaste)
const cloneCooldown = new Map<string, number>();
function maybeCloneReply(m: Message) {
  const s = getState();
  const me = s.me;
  const room = s.rooms[m.room_id];
  if (!me?.clone_enabled || !room || m.author_id === me.id || m.bot || m.sec !== "e2ee" || !m.raw) return;
  const mentioned = room.kind === "group" && m.raw.toLowerCase().includes(`@${me.handle.toLowerCase()}`);
  if (!(room.kind === "dm" || mentioned) || !isAway()) return;
  const last = cloneCooldown.get(room.id) || 0;
  if (Date.now() - last < 90_000) return;
  cloneCooldown.set(room.id, Date.now());
  window.setTimeout(() => {
    sendMessage(room.id, { text: cloneGenerate(plainText(m.raw || ""), m.author_id), replyTo: m, bot: true }, getState().users)
      .then(upsertMessage)
      .catch(() => {}); // otro dispositivo tuyo ya respondió (409) o la sala rotó
  }, 3000 + Math.random() * 5000);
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
  maybeCloneReply(m);
}

// ---------------- eventos en tiempo real ----------------

socket.on((ev) => {
  const s = getState();
  switch (ev.type) {
    case "hello": {
      const online = new Set<string>(ev.online);
      setState({
        users: Object.fromEntries(Object.entries(s.users).map(([id, u]) => [id, { ...u, online: online.has(id) }])),
      });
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
});
