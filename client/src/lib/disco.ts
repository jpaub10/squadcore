// 🪩 Discoteca: música de YouTube sincronizada en un chat, cola compartida con votos, y un mezclador
// para escuchar la música Y a la gente a la vez (perfiles de sonido + volumen por persona + «ducking»:
// la música baja sola cuando alguien habla en la llamada).
import { useSyncExternalStore } from "react";
import { socket } from "./ws";
import { toast, updatePrefs, getState } from "./store";

export type Track = { id: string; yt: string; title: string; author?: string; by: string; votes: string[]; added: number };
export type DiscoState = {
  room: string;
  now: Track | null;
  queue: Track[];
  isPlaying: boolean;
  currentTime: number;
  updatedAt: number;
  listeners: Record<string, { mode: "music" | "call" }>;
  history: Track[];
  seq: number;
};

// ---------------- estado sincronizado ----------------
const states: Record<string, DiscoState | null> = {};
let offset = 0;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

socket.on((ev: any) => {
  if (ev?.type === "disco_error" && typeof ev.error === "string") return void toast(`🪩 ${ev.error}`);
  if (ev?.type !== "disco" || typeof ev.room !== "string") return;
  if (typeof ev.now === "number") offset = ev.now - Date.now();
  const prev = states[ev.room];
  states[ev.room] = ev.state ?? null;
  // canción nueva añadida por otro: aviso discreto si estoy escuchando
  const s = states[ev.room];
  if (s && prev && joined?.room === ev.room && s.queue.length > prev.queue.length) {
    const t = s.queue.find((q) => !prev.queue.some((p) => p.id === q.id));
    const me = getState().me?.id;
    if (t && t.by !== me) toast(`🎵 ${getState().users[t.by]?.display_name || "Alguien"} añadió «${t.title}»`);
  }
  emit();
});

export const serverNow = () => Date.now() + offset;
export function expectedTime(s: DiscoState): number {
  return s.isPlaying ? s.currentTime + Math.max(0, serverNow() - s.updatedAt) / 1000 : s.currentTime;
}
export function useDisco(room: string | null | undefined): DiscoState | null | undefined {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => (room ? (room in states ? states[room] : undefined) : null),
  );
}
export const discoState = (room: string) => states[room];

type Op = "get" | "add" | "play" | "pause" | "seek" | "skip" | "ended" | "vote" | "remove" | "playnow" | "clear" | "join" | "leave";
export function discoOp(room: string, op: Op, extra: Record<string, unknown> = {}) {
  socket.send({ type: "disco", room, op, ...extra });
}

// ---------------- estar dentro (escuchando) ----------------
// Solo se escucha una discoteca a la vez; la música sigue sonando aunque cambies de chat (mini reproductor).
export type Joined = { room: string; mode: "music" | "call"; open: boolean } | null;
let joined: Joined = null;
const jsubs = new Set<() => void>();
const jemit = () => jsubs.forEach((f) => f());
let heartbeat = 0;
export function useJoined(): Joined {
  return useSyncExternalStore(
    (f) => (jsubs.add(f), () => void jsubs.delete(f)),
    () => joined,
  );
}
export const joinedNow = () => joined;
export function joinDisco(room: string, mode: "music" | "call" = (localStorage.getItem("sc_disco_mode") as "music" | "call") || "music") {
  if (joined && joined.room !== room) discoOp(joined.room, "leave");
  joined = { room, mode, open: true };
  localStorage.setItem("sc_disco_mode", mode);
  discoOp(room, "get");
  discoOp(room, "join", { mode });
  window.clearInterval(heartbeat);
  heartbeat = window.setInterval(() => joined && discoOp(joined.room, "join", { mode: joined.mode }), 30_000);
  jemit();
}
export function setDiscoMode(mode: "music" | "call") {
  if (!joined) return;
  joined = { ...joined, mode };
  localStorage.setItem("sc_disco_mode", mode);
  discoOp(joined.room, "join", { mode });
  jemit();
}
export function setDiscoOpen(open: boolean) {
  if (!joined) return;
  joined = { ...joined, open };
  jemit();
}
export function leaveDisco() {
  if (!joined) return;
  discoOp(joined.room, "leave");
  window.clearInterval(heartbeat);
  joined = null;
  jemit();
}
// tras reconectar el WebSocket, volver a anunciarse
socket.on((ev: any) => {
  if (ev?.type === "hello" && joined) {
    discoOp(joined.room, "get");
    discoOp(joined.room, "join", { mode: joined.mode });
  }
});

// ---------------- perfiles de sonido ----------------
export type DiscoProfile = {
  id: string;
  name: string;
  emoji: string;
  /** volumen de la música 0–1 */
  music: number;
  /** volumen de todas las voces de la llamada 0–1.6 */
  voices: number;
  /** cuánto baja la música cuando alguien habla: 0 = nada, 1 = silencio */
  duck: number;
  builtin?: boolean;
};
export const BUILTIN_DISCO_PROFILES: DiscoProfile[] = [
  { id: "fiesta", name: "Fiesta", emoji: "🎉", music: 1, voices: 0.7, duck: 0, builtin: true },
  { id: "equilibrado", name: "Equilibrado", emoji: "⚖️", music: 0.7, voices: 1, duck: 0.35, builtin: true },
  { id: "charla", name: "Charla", emoji: "💬", music: 0.35, voices: 1.2, duck: 0.7, builtin: true },
  { id: "gaming", name: "Gaming", emoji: "🎮", music: 0.45, voices: 1.1, duck: 0.5, builtin: true },
  { id: "estudio", name: "Estudio / chill", emoji: "📚", music: 0.3, voices: 0.8, duck: 0.85, builtin: true },
  { id: "solo-musica", name: "Solo música", emoji: "🎧", music: 1, voices: 0, duck: 0, builtin: true },
];
export function allDiscoProfiles(): DiscoProfile[] {
  return [...BUILTIN_DISCO_PROFILES, ...(getState().prefs.discoProfiles || [])];
}
export function currentProfileId(): string {
  return getState().prefs.discoProfile || "equilibrado";
}
export function currentProfile(): DiscoProfile {
  const id = currentProfileId();
  return allDiscoProfiles().find((p) => p.id === id) || BUILTIN_DISCO_PROFILES[1]!;
}
export function useDiscoProfile(): DiscoProfile {
  // se recalcula cuando cambian las prefs (perfil elegido o los propios)
  useSyncExternalStore(
    (f) => (psubs.add(f), () => void psubs.delete(f)),
    () => `${getState().prefs.discoProfile}|${JSON.stringify(getState().prefs.discoProfiles || [])}`,
  );
  return currentProfile();
}
const psubs = new Set<() => void>();
const pemit = () => psubs.forEach((f) => f());
export function pickProfile(id: string) {
  updatePrefs({ discoProfile: id });
  pemit();
}
/** Crea un perfil propio a partir de otro (copia editable). */
export function createProfileFrom(base: DiscoProfile, name: string): DiscoProfile {
  const p: DiscoProfile = { ...base, id: `p${Date.now().toString(36)}`, name: name.trim().slice(0, 30) || `${base.name} (mío)`, builtin: undefined };
  updatePrefs({ discoProfiles: [...(getState().prefs.discoProfiles || []), p], discoProfile: p.id });
  pemit();
  return p;
}
export function updateProfile(id: string, patch: Partial<DiscoProfile>) {
  const list = (getState().prefs.discoProfiles || []).map((p) => (p.id === id ? { ...p, ...patch, id, builtin: undefined } : p));
  updatePrefs({ discoProfiles: list });
  pemit();
}
export function deleteProfile(id: string) {
  updatePrefs({ discoProfiles: (getState().prefs.discoProfiles || []).filter((p) => p.id !== id), ...(currentProfileId() === id ? { discoProfile: "equilibrado" } : {}) });
  pemit();
}

// ---------------- 🎛️ vista (de cada dispositivo) ----------------
// Solo audio por defecto (portada en vez de video) y un mini reproductor que se acomoda donde menos estorbe.
export type DiscoUi = {
  /** mostrar el video de YouTube en el panel (si no, solo la portada) */
  video: boolean;
  /** cómo queda al minimizar */
  style: "bar" | "bubble" | "tab";
  /** esquina (barra/burbuja) o lado (pestaña) */
  pos: "bl" | "br" | "tl" | "tr";
  /** opacidad cuando no lo estás usando (0.35–1) */
  idle: number;
};
const UI_DEFAULT: DiscoUi = { video: false, style: "tab", pos: "br", idle: 0.75 };
let ui: DiscoUi = (() => {
  try {
    return { ...UI_DEFAULT, ...JSON.parse(localStorage.getItem("sc_disco_ui") || "{}") };
  } catch {
    return { ...UI_DEFAULT };
  }
})();
const usubs = new Set<() => void>();
export function useDiscoUi(): DiscoUi {
  return useSyncExternalStore(
    (f) => (usubs.add(f), () => void usubs.delete(f)),
    () => ui,
  );
}
export function setDiscoUi(patch: Partial<DiscoUi>) {
  ui = { ...ui, ...patch };
  localStorage.setItem("sc_disco_ui", JSON.stringify(ui));
  usubs.forEach((f) => f());
}
