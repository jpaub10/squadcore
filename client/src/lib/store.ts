import { useSyncExternalStore } from "react";
import { api, setBearer, setUnauthorizedHandler } from "./api";
import { socket } from "./ws";
import { DEFAULT_PREFS, type Message, type Prefs, type Reminder, type Role, type Room, type User } from "./types";

export type View = "chat" | "wall" | "calendar" | "admin" | "settings" | "friends" | "downloads";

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
  setState({ ...initial, booting: false, prefs: getState().prefs });
}

export async function bootstrap() {
  try {
    const me = await api<{ user: User; role: Role; prefs: Prefs | null; vapid_public: string }>("/api/auth/me");
    await afterLogin(me.user, me.role, me.prefs, me.vapid_public);
  } catch {
    setState({ booting: false });
  }
}

export async function afterLogin(user: User, role: Role, prefs: Prefs | null, vapid = "") {
  const merged = prefs && typeof prefs === "object" && Object.keys(prefs).length ? { ...DEFAULT_PREFS, ...prefs } : getState().prefs;
  setState({ me: user, role, prefs: merged, vapid, booting: false });
  localStorage.setItem("sc_prefs", JSON.stringify(merged));
  if (!vapid) api<{ public_key: string }>("/api/push/vapid").then((v) => setState({ vapid: v.public_key })).catch(() => {});
  await Promise.all([loadUsers(), loadRooms(), loadFriends(), loadReminders()]);
  socket.onStatus = (c) => {
    setState({ connected: c });
    if (c) {
      // re-sincronizar tras reconexión
      loadRooms();
      const r = getState().activeRoom;
      if (r) loadMessages(r);
    }
  };
  socket.connect();
  const params = new URLSearchParams(location.search);
  const room = params.get("room");
  const wall = params.get("wall");
  if (room && getState().rooms[room]) openRoom(room);
  else if (wall) openWall(wall);
  else if (params.get("panel") === "friends") setView("friends");
  else {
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
  setState({ rooms: Object.fromEntries(list.map((r) => [r.id, r])) });
}

export async function loadFriends() {
  setState({ friends: await api<FriendsState>("/api/friends") });
}

export async function loadReminders() {
  setState({ reminders: await api<Reminder[]>("/api/reminders") });
}

export async function loadMessages(roomId: string, before?: number) {
  const q = before ? `?before=${before}&limit=50` : "?limit=50";
  const res = await api<{ messages: Message[]; reads: Record<string, number>; has_more: boolean }>(
    `/api/rooms/${roomId}/messages${q}`,
  );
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

export function upsertMessage(m: Message) {
  setState((s) => {
    const list = s.messages[m.room_id];
    if (!list) return {};
    const i = list.findIndex((x) => x.id === m.id);
    const next = i >= 0 ? list.map((x) => (x.id === m.id ? m : x)) : [...list, m];
    return { messages: { ...s.messages, [m.room_id]: next } };
  });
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
      setState({ users: { ...s.users, [ev.user.id]: ev.user } });
      if (s.me?.id === ev.user.id) setState({ me: ev.user });
      break;
    }
    case "user.delete": {
      const users = { ...s.users };
      delete users[ev.user_id];
      setState({ users });
      break;
    }
    case "message.new": {
      const m: Message = ev.message;
      upsertMessage(m);
      const room = getState().rooms[m.room_id];
      if (!room) {
        loadRooms();
        break;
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
      break;
    }
    case "message.update":
      upsertMessage(ev.message);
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
