// 🟢 Estados (estilo Discord) y actividad (🎮 jugando / 🎵 Spotify).
//
// Estados: 4 tipos base que definen el comportamiento:
//   online    → conectado
//   idle      → ausente (también automático tras 10 min sin usar el equipo)
//   dnd       → no molestar: sin notificaciones push ni sonidos
//   invisible → a los demás les apareces desconectado
// Cada usuario puede renombrarlos (nombre, emoji, color) y crear más estados propios basados en
// uno de esos tipos ("Rankeando 🔥" = no molestar, "En clase 📚" = ausente…). Se sincronizan entre
// dispositivos con las preferencias.
//
// Actividad: escritorio = detección automática (juego abierto / canción de Spotify, ver
// src-tauri/src/activity.rs), cada una con su interruptor. Web y Android: "Jugando a…" a mano.
import { api, isTauri } from "./api";
import { getState, setState, updatePrefs } from "./store";
import { setSoundDnd } from "./sounds";
import { socket } from "./ws";
import type { Activity, Presence, PresenceKind, StatusDef } from "./types";

export const BASE_STATUSES: StatusDef[] = [
  { id: "online", kind: "online", label: "Conectado", emoji: "", color: "#23a55a" },
  { id: "idle", kind: "idle", label: "Ausente", emoji: "🌙", color: "#f0b232" },
  { id: "dnd", kind: "dnd", label: "No molestar", emoji: "⛔", color: "#f23f43" },
  { id: "invisible", kind: "invisible", label: "Invisible", emoji: "", color: "#80848e" },
];
export const KIND_NAMES: Record<PresenceKind, string> = { online: "Conectado", idle: "Ausente", dnd: "No molestar", invisible: "Invisible" };
const KIND_COLOR: Record<PresenceKind, string> = { online: "#23a55a", idle: "#f0b232", dnd: "#f23f43", invisible: "#80848e" };

/** Lista de estados del usuario: los base (con sus nombres personalizados) + los propios. */
export function myStatuses(): StatusDef[] {
  const saved = getState().prefs.statuses || [];
  const base = BASE_STATUSES.map((b) => ({ ...b, ...saved.find((s) => s.id === b.id), id: b.id, kind: b.kind }));
  const custom = saved.filter((s) => !BASE_STATUSES.some((b) => b.id === s.id));
  return [...base, ...custom];
}
export function saveStatuses(list: StatusDef[]) {
  updatePrefs({ statuses: list.map((s) => ({ ...s, label: s.label.slice(0, 32), emoji: s.emoji.slice(0, 16) })) });
}

/** Color del puntito de alguien. */
export function presenceColor(online: boolean, p?: Presence | null): string {
  if (!online) return KIND_COLOR.invisible;
  const k = (p?.kind || "online") as PresenceKind;
  if (k === "invisible") return KIND_COLOR.invisible;
  return p?.color || KIND_COLOR[k] || KIND_COLOR.online;
}
/** Texto del estado ("🌙 Ausente", "🔥 Rankeando"…). */
export function presenceLabel(online: boolean, p?: Presence | null): string {
  if (!online) return "Desconectado";
  const k = (p?.kind || "online") as PresenceKind;
  return `${p?.emoji ? p.emoji + " " : ""}${p?.label || KIND_NAMES[k] || "Conectado"}`;
}
export function activityLine(a?: Activity | null): string {
  if (!a) return "";
  if (a.kind === "game") return `🎮 Jugando a ${a.name}${a.since ? ` · ${agoText(a.since)}` : ""}`;
  if (a.kind === "music") return `🎵 Escuchando ${a.name}${a.details ? ` · ${a.details}` : ""}`;
  return `✨ ${a.name}`;
}
/** "hace 1 h 23 min" (o "ahora") */
export function agoText(ts: number) {
  const t = sinceText(ts);
  return t === "ahora" ? t : `hace ${t}`;
}
export function sinceText(ts: number) {
  const m = Math.floor((Date.now() - ts) / 60000);
  return m < 1 ? "ahora" : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

// ---------------- elegir estado ----------------
let autoIdle = false;
let beforeIdle: Presence | null = null;

function current(): Presence {
  const p = getState().me?.presence;
  return { kind: p?.kind || "online", label: p?.label || "", emoji: p?.emoji || "", color: p?.color || "", text: p?.text || "" };
}

async function send(p: Presence) {
  const me = getState().me;
  if (me) setState({ me: { ...me, presence: p }, users: { ...getState().users, [me.id]: { ...getState().users[me.id], ...me, presence: p } } });
  setSoundDnd(p.kind === "dnd");
  await api("/api/me/presence", { method: "PUT", body: p });
}

export async function setStatus(def: StatusDef, text?: string) {
  autoIdle = false;
  beforeIdle = null;
  await send({ kind: def.kind, label: def.label, emoji: def.emoji, color: def.color, text: text ?? current().text });
}
export async function setStatusText(text: string) {
  await send({ ...current(), text: text.slice(0, 120) });
}
export const isDnd = () => getState().me?.presence?.kind === "dnd";

// ausente automático: 10 min sin teclado/ratón/toques (solo si estás "conectado")
const IDLE_MS = 10 * 60_000;
let lastInput = Date.now();
function onInput() {
  lastInput = Date.now();
  if (autoIdle && beforeIdle) {
    const back = beforeIdle;
    autoIdle = false;
    beforeIdle = null;
    void send(back).catch(() => {});
  }
}
function idleTick() {
  const p = current();
  if (autoIdle || p.kind !== "online" || Date.now() - lastInput < IDLE_MS) return;
  const idle = myStatuses().find((s) => s.id === "idle")!;
  beforeIdle = p;
  autoIdle = true;
  void send({ kind: "idle", label: idle.label, emoji: idle.emoji, color: idle.color, text: p.text }).catch(() => {});
}

// ---------------- actividad ----------------
export interface ActivityPrefs {
  games: boolean;
  music: boolean;
  /** ejecutables extra: [["mijuego.exe", "Mi Juego"]] */
  extra: [string, string][];
  /** actividad puesta a mano (web / Android, o para sobrescribir) */
  manual: { kind: "game" | "custom"; name: string } | null;
  /** icono por juego (nombre a mostrar → emoji o URL de imagen) */
  icons?: Record<string, string>;
}
const AKEY = "sc_activity";
export function activityPrefs(): ActivityPrefs {
  try {
    return { games: true, music: true, extra: [], manual: null, ...JSON.parse(localStorage.getItem(AKEY) || "{}") };
  } catch {
    return { games: true, music: true, extra: [], manual: null };
  }
}
export function setActivityPrefs(p: Partial<ActivityPrefs>) {
  localStorage.setItem(AKEY, JSON.stringify({ ...activityPrefs(), ...p }));
  lastSent = "?";
  void activityTick();
}
export const canDetect = isTauri && !(window as any).SCFiles && !/android/i.test(navigator.userAgent);

let lastSent = "?";
let manualSince = 0;
let detectedSince: Record<string, number> = {};
async function activityTick() {
  if (!getState().me) return;
  const p = activityPrefs();
  let act: Partial<Activity> | null = null;
  if (p.manual?.name) {
    manualSince ||= Date.now();
    act = { kind: p.manual.kind, name: p.manual.name, details: "", since: manualSince, source: "manual" };
  } else {
    manualSince = 0;
    if (canDetect && (p.games || p.music)) {
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const d = await invoke<{ game?: string; game_since?: number; music?: { title: string; artist: string } }>("detect_activity", { games: p.games, music: p.music, extra: p.extra });
        if (d.game) act = { kind: "game", name: d.game, details: "", since: d.game_since || Date.now(), source: "auto" };
        else if (d.music) {
          const key = `${d.music.artist}|${d.music.title}`;
          detectedSince = { [key]: detectedSince[key] || Date.now() };
          act = { kind: "music", name: d.music.title, details: d.music.artist, since: detectedSince[key], source: "spotify" };
        }
      } catch {
        /* comando no disponible */
      }
    }
  }
  trackPlay(act?.kind === "game" && act.source === "auto" ? act : null);
  const sig = act ? `${act.kind}|${act.name}|${act.details}` : "";
  if (sig === lastSent) return;
  lastSent = sig;
  await api("/api/me/activity", { method: "PUT", body: act }).catch(() => {
    lastSent = "?";
  });
}

let started = false;
export function initPresence() {
  if (started) return;
  started = true;
  setSoundDnd(isDnd());
  for (const ev of ["pointerdown", "keydown", "wheel", "touchstart"]) window.addEventListener(ev, onInput, { passive: true });
  window.setInterval(idleTick, 30_000);
  // al (re)conectar, el servidor borró la actividad: volver a enviarla
  socket.on((ev: any) => {
    if (ev.type === "hello") {
      lastSent = "?";
      void activityTick();
    }
  });
  void activityTick();
  // escritorio: cada 8 s (lista de procesos de bajo coste); web/Android: cada minuto
  window.setInterval(() => void activityTick(), canDetect ? 8_000 : 60_000);
}

// ---------------- ⏱️ horas jugadas (acumulador persistente) ----------------
// La sesión en curso se guarda en localStorage y se envía al servidor por tramos (cada 5 min y al
// cerrar el juego). El servidor suma por `start` (idempotente), así que reintentar no duplica horas.
const CUR = "sc_play_cur";
const QUEUE = "sc_play_queue";
const LOCAL = "sc_playtime";
const FLUSH_MS = 5 * 60_000;
/** seen = última vez que se vio el juego abierto (si la app se cerró, no se cuentan horas de más) */
type Cur = { name: string; start: number; flushed: number; seen: number };
type Seg = { name: string; icon?: string; start: number; end: number };
export type LocalGame = { ms: number; last: number; sessions: { start: number; end: number }[] };

const readJson = <T,>(k: string, d: T): T => {
  try {
    return JSON.parse(localStorage.getItem(k) || "null") ?? d;
  } catch {
    return d;
  }
};
export const localPlaytime = () => readJson<Record<string, LocalGame>>(LOCAL, {});
const playListeners = new Set<() => void>();
export const onPlaytime = (f: () => void) => (playListeners.add(f), () => void playListeners.delete(f));
/** Sesión en curso (para mostrar "sesión actual") */
export const currentPlay = () => readJson<Cur | null>(CUR, null);

function addLocal(name: string, start: number, from: number, to: number) {
  const all = localPlaytime();
  const g = all[name] || { ms: 0, last: 0, sessions: [] };
  g.ms += Math.max(0, to - from);
  g.last = Math.max(g.last, to);
  const s = g.sessions.find((x) => x.start === start);
  if (s) s.end = Math.max(s.end, to);
  else g.sessions.unshift({ start, end: to });
  g.sessions = g.sessions.slice(0, 20);
  all[name] = g;
  localStorage.setItem(LOCAL, JSON.stringify(all));
}

function flush(cur: Cur, now: number) {
  if (now <= cur.flushed) return;
  addLocal(cur.name, cur.start, cur.flushed, now);
  const q = readJson<Record<string, Seg>>(QUEUE, {});
  q[`${cur.name}|${cur.start}`] = { name: cur.name, icon: activityPrefs().icons?.[cur.name], start: cur.start, end: now };
  localStorage.setItem(QUEUE, JSON.stringify(q));
  cur.flushed = now;
  playListeners.forEach((f) => f());
  void sendQueue();
}

let sending = false;
async function sendQueue() {
  if (sending || !getState().me) return;
  sending = true;
  try {
    const q = readJson<Record<string, Seg>>(QUEUE, {});
    for (const [k, seg] of Object.entries(q)) {
      await api("/api/walls/me/playtime", { body: seg });
      const now = readJson<Record<string, Seg>>(QUEUE, {});
      // solo se borra si no llegó un tramo más nuevo mientras tanto
      if (now[k]?.end === seg.end) delete now[k];
      localStorage.setItem(QUEUE, JSON.stringify(now));
    }
  } catch {
    /* sin conexión: se reintenta en el siguiente ciclo */
  } finally {
    sending = false;
  }
}

function trackPlay(act: Partial<Activity> | null) {
  const now = Date.now();
  let cur = currentPlay();
  const name = act?.name || "";
  // otro juego, ninguno, o el mismo reabierto (proceso nuevo) → se cierra la sesión anterior
  const restarted = !!(cur && act?.since && act.since > cur.seen);
  if (cur && (cur.name !== name || restarted)) {
    flush(cur, Math.min(now, cur.seen));
    cur = null;
    localStorage.removeItem(CUR);
  }
  if (name && !cur) {
    // el inicio real del proceso (si la app se abrió con el juego ya en marcha, cuenta desde ahí)
    const start = act?.since && act.since <= now ? act.since : now;
    cur = { name, start, flushed: start, seen: now };
  }
  if (cur) cur.seen = now;
  if (cur && now - cur.flushed >= FLUSH_MS) flush(cur, now);
  if (cur) localStorage.setItem(CUR, JSON.stringify(cur));
  else void sendQueue();
}
