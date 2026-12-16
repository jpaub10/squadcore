// 🏅 Amistad: niveles, rachas y medallas a partir de las cifras que lleva el servidor
// (mensajes en su chat directo, días en que ambos escribieron, rachas, llamadas).
import { api } from "./api";
import { playSfx } from "./sounds";
import { getState, toast } from "./store";
import type { Bond } from "./types";
import { displayName } from "./util";
import { socket } from "./ws";

export type Tier = "bronze" | "silver" | "gold" | "diamond" | "legend";
export interface Medal {
  id: string;
  emoji: string;
  name: string;
  hint: string;
  tier: Tier;
  /** 0..1 */
  progress: (b: Bond) => number;
}

const H = 3_600_000;
const D = 86_400_000;
const steps = (list: [number, string, string, Tier][], val: (b: Bond) => number, idp: string, emoji: string, unit: (n: number) => string): Medal[] =>
  list.map(([n, name, e, tier]) => ({ id: `${idp}${n}`, emoji: e || emoji, name, hint: unit(n), tier, progress: (b: Bond) => Math.min(1, val(b) / n) }));

export const MEDALS: Medal[] = [
  ...steps(
    [
      [25, "Rompiendo el hielo", "🧊", "bronze"],
      [100, "Conocidos", "👋", "bronze"],
      [500, "Buenos amigos", "🤝", "silver"],
      [2000, "Mejores amigos", "💛", "gold"],
      [10000, "Almas gemelas", "💎", "diamond"],
      [50000, "Leyendas del chat", "👑", "legend"],
    ],
    (b) => b.msgs,
    "m",
    "💬",
    (n) => `${n.toLocaleString()} mensajes entre los dos`,
  ),
  ...steps(
    [
      [3, "En racha", "🔥", "bronze"],
      [7, "Semana imparable", "🔥", "silver"],
      [30, "Mes de fuego", "☄️", "gold"],
      [100, "Racha centenaria", "🌋", "diamond"],
    ],
    (b) => b.best_streak,
    "s",
    "🔥",
    (n) => `${n} días seguidos escribiéndose (los dos)`,
  ),
  ...steps(
    [
      [10, "Siempre en contacto", "📅", "bronze"],
      [50, "Parte de la rutina", "🗓️", "silver"],
      [200, "Del día a día", "☀️", "gold"],
      [365, "Un año de charlas", "🌍", "diamond"],
    ],
    (b) => b.days,
    "d",
    "📅",
    (n) => `${n} días en que hablaron los dos`,
  ),
  ...steps(
    [
      [1, "Buena charla", "📞", "bronze"],
      [10, "Pegados al teléfono", "☎️", "silver"],
      [50, "Llamada infinita", "📡", "gold"],
    ],
    (b) => b.call_ms / H,
    "c",
    "📞",
    (n) => `${n} ${n === 1 ? "hora" : "horas"} en llamada`,
  ),
  ...steps(
    [
      [30, "Un mes de amistad", "🎂", "bronze"],
      [365, "Aniversario", "🎉", "gold"],
      [730, "Dos años juntos", "🏛️", "diamond"],
    ],
    (b) => (b.first_ts ? (Date.now() - b.first_ts) / D : 0),
    "a",
    "🎂",
    (n) => `${n} días desde su primer mensaje`,
  ),
  {
    id: "bal",
    emoji: "⚖️",
    name: "Conversación pareja",
    hint: "300+ mensajes y los dos escriben casi lo mismo",
    tier: "silver",
    progress: (b) => {
      const t = b.msgs_a + b.msgs_b;
      if (t < 300) return (t / 300) * 0.9;
      return Math.min(b.msgs_a, b.msgs_b) / Math.max(b.msgs_a, b.msgs_b) >= 0.75 ? 1 : 0.9;
    },
  },
];

export const LEVELS: [number, string, string][] = [
  [0, "Desconocidos", "🌱"],
  [50, "Conocidos", "👋"],
  [300, "Compas", "🤙"],
  [1000, "Amigos", "🤝"],
  [3000, "Buenos amigos", "💛"],
  [8000, "Mejores amigos", "💖"],
  [20000, "Hermanos", "🫂"],
  [50000, "Leyendas", "👑"],
];

export const bondPoints = (b: Bond) => b.msgs + b.days * 15 + Math.floor(b.call_ms / 60_000) * 3 + b.best_streak * 10;
export function bondLevel(b: Bond) {
  const p = bondPoints(b);
  let i = 0;
  while (i + 1 < LEVELS.length && p >= LEVELS[i + 1]![0]) i++;
  const cur = LEVELS[i]!;
  const next = LEVELS[i + 1];
  return { n: i + 1, name: cur[1], emoji: cur[2], points: p, next: next ? { at: next[0], name: next[1], progress: (p - cur[0]) / (next[0] - cur[0]) } : null };
}
const today = () => Math.floor((Date.now() - 5 * H) / D);
/** Racha vigente (si ayer o hoy hablaron los dos). */
export const currentStreak = (b: Bond) => (b.last_both_day >= today() - 1 ? b.streak : 0);
export const earned = (b: Bond) => MEDALS.filter((m) => m.progress(b) >= 1);
export const otherOf = (b: Bond, me: string) => (b.a === me ? b.b : b.a);

// ---------------- estado ----------------
let bonds: Record<string, Bond> = {};
const subs = new Set<() => void>();
export const bondsState = () => bonds;
export const subscribeBonds = (f: () => void) => (subs.add(f), () => void subs.delete(f));
export const bondWith = (me: string, other: string) => bonds[me < other ? `${me}|${other}` : `${other}|${me}`];

const seenKey = (id: string) => `sc_medals:${id}`;
function celebrate(b: Bond, quiet: boolean) {
  const have = earned(b).map((m) => m.id);
  const raw = localStorage.getItem(seenKey(b.id));
  localStorage.setItem(seenKey(b.id), JSON.stringify(have));
  if (quiet || raw === null) return; // primera vez: no se anuncian las ya ganadas
  const seen = new Set(JSON.parse(raw) as string[]);
  const fresh = MEDALS.filter((m) => have.includes(m.id) && !seen.has(m.id));
  const me = getState().me?.id;
  if (!fresh.length || !me) return;
  const who = displayName(getState().users[otherOf(b, me)]) || "tu amigo";
  for (const m of fresh) toast(`🏅 ¡Nueva medalla con ${who}! ${m.emoji} ${m.name}`);
  playSfx("ring", true);
}

let loaded = false;
export async function loadBonds() {
  try {
    const list = await api<Bond[]>("/api/bonds");
    bonds = Object.fromEntries(list.map((b) => [b.id, b]));
    for (const b of list) celebrate(b, !loaded && localStorage.getItem(seenKey(b.id)) === null);
    loaded = true;
    subs.forEach((f) => f());
  } catch {
    /* sin conexión */
  }
}

socket.on((ev: any) => {
  if (ev.type === "hello" && !loaded) void loadBonds();
  if (ev.type !== "bond" || !ev.bond) return;
  const b = ev.bond as Bond;
  bonds = { ...bonds, [b.id]: b };
  celebrate(b, false);
  subs.forEach((f) => f());
});
