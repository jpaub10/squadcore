// 🤖 Gemelo digital (Auto-Clon) — 100% en tu dispositivo.
//
// - Aprende TU estilo por interlocutor (cada DM / sala tiene su propio perfil): saludos, apodos,
//   longitud, mayúsculas, puntuación, jerga, emojis y pares "me escriben X → respondo Y".
// - Antes de responder lee los últimos 15 mensajes descifrados del chat.
// - Motor híbrido: con una API key gratuita opcional (Groq / Google Gemini) usa un LLM con tus
//   últimos 25 mensajes de ESE chat como ejemplos; sin key (o si falla) usa el motor local
//   (twin-engine.ts: memoria de pares + rasgos dispersos + Naive Bayes de actos, aprendizaje continuo;
//   si no sabe qué responderías, CALLA en vez de inventar).
// - Nunca responde "no estoy / te respondo luego": continúa la conversación en primera persona.
// - Transparencia: sus mensajes SIEMPRE llevan la etiqueta 🤖 (el servidor lo exige) y, si alguien
//   le pregunta en serio si es un bot, no lo niega.
// - El perfil (y la API key) se guardan cifrados con tu llave personal E2EE.
import { openPersonal, sealPersonal } from "../crypto/messages";
import { api } from "./api";
import { TwinEngine, deaccent, intents, type Pair, type Reply } from "./twin-engine";

// ---------------- modelo ----------------

interface Style {
  n: number;
  words: number;
  lower: number; // proporción de letras en minúscula
  emojis: Record<string, number>;
  openers: Record<string, number>;
  closers: Record<string, number>;
  endQ: number; // termina en ?
  endBang: number; // termina en !
  endDots: number; // termina en ...
  endDot: number; // termina en .
  laughs: Record<string, number>; // jaja, jsjs, xd…
  chain: Record<string, Record<string, number>>;
  samples: string[]; // mis últimos mensajes en este chat (few-shot)
  pairs: [string, string][]; // (legado v1/v2: se migra al motor)
  // ---- v3 (opcionales: los perfiles viejos siguen sirviendo) ----
  /** n-gramas de 1 a 3 palabras sin stopwords: muletillas, vocativos, jerga */
  grams?: Record<string, number>;
  /** mensajes con tildes / mensajes con ≥3 palabras */
  acc?: number;
  accN?: number;
  /** preguntas con ¿ / preguntas */
  invQ?: number;
  qN?: number;
  /** mensajes con letras estiradas (siii, nooo) */
  stretch?: number;
  /** mensajes enviados justo después de otro tuyo (ráfaga de mensajitos) */
  burst?: number;
  /** nº de palabras de los últimos mensajes (rango típico) */
  lens?: number[];
}

export type Provider = "local" | "groq" | "gemini" | "openrouter";

export interface CloneSettings {
  provider: Provider;
  apiKey: string;
  model: string;
  /** nota de relación/tono por interlocutor (clave de peer) */
  notes: Record<string, string>;
  /** responder también en salas de grupo cuando te mencionan */
  groups: boolean;
  /** con el modo fantasma: TÚ sigues viendo la 🤖 en lo que contestó el clon (los demás no) */
  selfTag?: boolean;
}

interface ProfileV2 {
  v: 2;
  global: Style;
  peers: Record<string, Style>;
  settings: CloneSettings;
  /** memoria del motor local: (me escribieron → respondí) */
  pairs?: Pair[];
  /** anti-repetición: últimas 10 respuestas del gemelo por chat */
  sent?: Record<string, string[]>;
}

const newStyle = (): Style => ({
  n: 0,
  words: 0,
  lower: 0,
  emojis: {},
  openers: {},
  closers: {},
  endQ: 0,
  endBang: 0,
  endDots: 0,
  endDot: 0,
  laughs: {},
  chain: {},
  samples: [],
  pairs: [],
});
const defaultSettings = (): CloneSettings => ({ provider: "local", apiKey: "", model: "", notes: {}, groups: true });
const empty = (): ProfileV2 => ({ v: 2, global: newStyle(), peers: {}, settings: defaultSettings() });

export const DEFAULT_MODEL: Record<Exclude<Provider, "local">, string> = {
  groq: "llama-3.3-70b-versatile",
  gemini: "gemini-flash-latest",
  openrouter: "meta-llama/llama-3.3-70b-instruct:free",
};

const STOP = new Set(
  "de la que el en y a los se del las un por con no una su para es al lo como más mas o pero sus le ha me si sin sobre este ya entre cuando todo esta ser son dos también fue había era muy años hasta desde está mi porque qué que sólo solo han yo hay vez puede todos así nos ni parte tiene él uno donde bien tiempo mismo ese ahora cada e otro después te otros aunque esa eso hace otra tan durante siempre día tanto ella sí dijo sido gran según menos the and to is it you of tu mis tus va voy vas".split(
    " ",
  ),
);

let profile: ProfileV2 = empty();
const engine = new TwinEngine();
let loaded = false;
let saveTimer: number | undefined;

// ---------------- utilidades ----------------

const isEmoji = (c: string) => /\p{Extended_Pictographic}/u.test(c);
const LAUGH = /^(?:j[aeiou]){2,}j?$|^(?:j[sk]){2,}$|^x+d+$|^(?:ha){2,}h?$|^lol$|^lmao$|^jajaj\w*$/i;
export const tokenize = (t: string) =>
  t
    .split(/\s+/)
    .map((w) => w.replace(/^[^\p{L}\p{N}\p{Extended_Pictographic}?!]+|[^\p{L}\p{N}\p{Extended_Pictographic}?!]+$/gu, ""))
    .filter((w) => w && !w.startsWith("http"));
const bump = (m: Record<string, number>, k: string, by = 1) => (m[k] = (m[k] || 0) + by);
function prune(m: Record<string, number>, max: number) {
  const e = Object.entries(m);
  if (e.length <= max) return m;
  return Object.fromEntries(e.sort((a, b) => b[1] - a[1]).slice(0, Math.floor((max * 3) / 4)));
}
const top = (m: Record<string, number>, n: number, min = 1) =>
  Object.entries(m)
    .filter(([, c]) => c >= min)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([k]) => k);
/** Clave del perfil: DM → id del amigo; sala → "room:<id>". */
export function peerKey(room: { id: string; kind: string; members: string[] }, meId: string) {
  return room.kind === "dm" ? room.members.find((m) => m !== meId) || room.id : `room:${room.id}`;
}

// ---------------- persistencia ----------------

function migrate(raw: any): ProfileV2 {
  if (raw?.v === 2) {
    const p: ProfileV2 = { ...empty(), ...raw, settings: { ...defaultSettings(), ...(raw.settings || {}) } };
    if (!Array.isArray(p.pairs)) {
      // pares del formato anterior → memoria del motor
      const now = Math.floor(Date.now() / 60_000);
      p.pairs = Object.entries(p.peers).flatMap(([peer, st]) => (st.pairs || []).map(([q, a]) => ({ q, a, p: peer, t: now, n: 1 })));
    }
    for (const st of Object.values(p.peers)) st.pairs = [];
    return p;
  }
  const p = empty();
  if (raw && typeof raw === "object" && Array.isArray(raw.samples)) {
    // perfil v1 (global): se conservan las muestras como estilo general
    for (const s of raw.samples as string[]) learnInto(p.global, s);
  }
  return p;
}

export async function loadClone() {
  try {
    const r = await api<{ blob: { n: string; c: string } | null }>("/api/me/clone");
    profile = migrate(await unpack(r.blob && (await openPersonal<unknown>("clone", r.blob))));
  } catch {
    profile = empty();
  }
  engine.load(profile.pairs || []);
  profile.pairs = undefined;
  loaded = true;
}

const ZIP = typeof CompressionStream !== "undefined";
const LIMIT = ZIP ? 900_000 : 200_000; // JSON sin comprimir (comprimido + cifrado cabe en los 300 KB del servidor)

/** Perfil serializable con la memoria del motor, recortado para caber. */
function snapshot(): ProfileV2 {
  const out: ProfileV2 = { ...profile, pairs: engine.pairs };
  let json = JSON.stringify(out);
  if (json.length < LIMIT) return out;
  const peers = Object.entries(profile.peers).sort((a, b) => b[1].n - a[1].n);
  for (const [, st] of peers) {
    st.samples = st.samples.slice(-20);
    st.chain = Object.fromEntries(Object.entries(st.chain).slice(0, 200));
  }
  json = JSON.stringify(out);
  while (json.length > LIMIT && peers.length > 10) {
    delete profile.peers[peers.pop()![0]];
    json = JSON.stringify(out);
  }
  if (json.length > LIMIT) out.pairs = engine.pairs.slice(-Math.floor((engine.pairs.length * LIMIT) / json.length));
  return out;
}

async function pack(obj: unknown): Promise<unknown> {
  if (!ZIP) return obj;
  const stream = new Blob([JSON.stringify(obj)]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  const buf = new Uint8Array(await new Response(stream).arrayBuffer());
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return { v: 2, z: btoa(bin) }; // v:2 visible: una versión vieja conserva "z" intacto en vez de borrar el perfil
}
async function unpack(obj: any): Promise<unknown> {
  if (!obj || typeof obj.z !== "string") return obj;
  const bytes = Uint8Array.from(atob(obj.z), (c) => c.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return JSON.parse(await new Response(stream).text());
}

function scheduleSave(ms = 15_000) {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(async () => {
    try {
      await api("/api/me/clone", { method: "PUT", body: await sealPersonal("clone", await pack(snapshot())) });
    } catch {
      /* reintenta en el próximo aprendizaje */
    }
  }, ms);
}

// ---------------- aprendizaje ----------------

function learnInto(s: Style, text: string, burst = false) {
  const t = text.trim();
  const toks = tokenize(t);
  if (!toks.length) return;
  s.n++;
  s.words += toks.length;
  learnDeep(s, t, toks, burst);
  const letters = [...t].filter((c) => /\p{L}/u.test(c));
  if (letters.length) {
    const lower = letters.filter((c) => c === c.toLowerCase()).length / letters.length;
    s.lower = (s.lower * (s.n - 1) + lower) / s.n;
  }
  for (const c of [...t].filter(isEmoji)) bump(s.emojis, c);
  const low = toks.map((x) => x.toLowerCase());
  for (const w of low) if (LAUGH.test(w)) bump(s.laughs, w);
  bump(s.openers, low[0]!);
  bump(s.closers, low[low.length - 1]!);
  if (/\?\s*$/.test(t)) s.endQ++;
  else if (/!\s*$/.test(t)) s.endBang++;
  else if (/(\.\.\.|…)\s*$/.test(t)) s.endDots++;
  else if (/\.\s*$/.test(t)) s.endDot++;
  for (let i = 0; i + 1 < low.length; i++) {
    const next = (s.chain[low[i]!] ||= {});
    bump(next, low[i + 1]!);
    s.chain[low[i]!] = prune(next, 20);
  }
  bump((s.chain[low[low.length - 1]!] ||= {}), "<end>");
  s.openers = prune(s.openers, 80);
  s.closers = prune(s.closers, 80);
  s.emojis = prune(s.emojis, 40);
  s.laughs = prune(s.laughs, 10);
  if (Object.keys(s.chain).length > 600) {
    const keep = new Set(top(s.openers, 80).concat(Object.keys(s.chain).slice(-400)));
    for (const k of Object.keys(s.chain)) if (!keep.has(k)) delete s.chain[k];
  }
  s.samples.push(t.slice(0, 280));
  if (s.samples.length > 60) s.samples.splice(0, s.samples.length - 60);
}

/** v3: muletillas (n-gramas), ortografía real, ritmo y longitud. */
function learnDeep(s: Style, t: string, toks: string[], burst: boolean) {
  const low = toks.map((x) => x.toLowerCase()).filter((w) => !/^\p{Extended_Pictographic}+$/u.test(w));
  const g = (s.grams ||= {});
  for (let n = 1; n <= 3; n++)
    for (let i = 0; i + n <= low.length; i++) {
      const gram = low.slice(i, i + n);
      // fuera n-gramas hechos solo de palabras vacías ("de la", "que") o de números
      if (gram.every((w) => STOP.has(w) || /^\d+$/.test(w)) || gram.some((w) => w.length > 18)) continue;
      bump(g, gram.join(" "), n === 1 ? 1 : 1.2);
    }
  s.grams = prune(g, 160);
  if (toks.length >= 3) {
    s.accN = (s.accN || 0) + 1;
    if (/[áéíóúÁÉÍÓÚ]/.test(t)) s.acc = (s.acc || 0) + 1;
  }
  if (t.includes("?")) {
    s.qN = (s.qN || 0) + 1;
    if (t.includes("¿")) s.invQ = (s.invQ || 0) + 1;
  }
  if (/(\p{L})\1{2,}/u.test(t)) s.stretch = (s.stretch || 0) + 1;
  if (burst) s.burst = (s.burst || 0) + 1;
  (s.lens ||= []).push(toks.length);
  if (s.lens.length > 80) s.lens.splice(0, s.lens.length - 80);
}

// ---------------- 1. StyleProfile: lo que el gemelo sabe de cómo escribes en un chat ----------------

export interface StyleProfile {
  messages: number;
  /** mezcla con tu estilo general porque el chat tiene pocos mensajes */
  blended: boolean;
  avgWords: number;
  minWords: number;
  maxWords: number;
  lowercase: number;
  /** 0..1: qué tanto usas tildes */
  accents: number;
  /** 0..1 de tus preguntas abren con ¿ (null = sin datos) */
  invertedQ: number | null;
  stretch: number;
  /** 0..1: tendencia a mandar varios mensajitos seguidos */
  burst: number;
  fillers: string[];
  openers: string[];
  closers: string[];
  laughs: string[];
  emojis: string[];
  samples: string[];
}

const pct = (arr: number[], p: number) => {
  if (!arr.length) return 0;
  const a = [...arr].sort((x, y) => x - y);
  return a[Math.min(a.length - 1, Math.floor((a.length - 1) * p))]!;
};
const ratio = (a = 0, b = 0) => (b ? a / b : 0);

function rawProfile(s: Style) {
  return {
    n: s.n,
    avg: s.n ? s.words / s.n : 0,
    min: pct(s.lens || [], 0.1),
    max: pct(s.lens || [], 0.9),
    lower: s.lower,
    acc: ratio(s.acc, s.accN),
    invQ: s.qN ? ratio(s.invQ, s.qN) : null,
    stretch: ratio(s.stretch, s.n),
    burst: ratio(s.burst, s.n),
  };
}

/** Muletillas: n-gramas frecuentes, sin repetir los contenidos en otro igual de frecuente. */
function fillersOf(s: Style, n = 10): string[] {
  const g = Object.entries(s.grams || {}).filter(([, c]) => c >= 2.4);
  g.sort((a, b) => b[1] - a[1] || b[0].length - a[0].length);
  const out: [string, number][] = [];
  for (const [k, c] of g) {
    if (out.some(([o, oc]) => (o.includes(k) || k.includes(o)) && Math.abs(oc - c) <= Math.max(1, c * 0.25))) continue;
    out.push([k, c]);
    if (out.length >= n) break;
  }
  return out.map(([k]) => k);
}

/** Los mensajes más representativos (largo típico + tus muletillas/risas/emojis), en orden. */
function representative(samples: string[], st: { avg: number }, marks: string[], n: number): string[] {
  const scored = samples.map((t, i) => {
    const w = tokenize(t).length;
    const low = t.toLowerCase();
    const hits = marks.filter((m) => m && low.includes(m)).length;
    return { i, t, s: -Math.abs(w - st.avg) / Math.max(2, st.avg) + hits * 0.6 + i / samples.length / 2 };
  });
  return scored
    .sort((a, b) => b.s - a.s)
    .slice(0, n)
    .sort((a, b) => a.i - b.i)
    .map((x) => x.t);
}

/** Perfil de estilo de un chat; con menos de 15 mensajes se mezcla con tu perfil general. */
export function styleProfile(peer: string): StyleProfile {
  const g = profile.global;
  const p = profile.peers[peer];
  const w = p ? Math.min(1, p.n / 15) : 0;
  const a = rawProfile(g);
  const b = p ? rawProfile(p) : a;
  const mix = (x: number, y: number) => y * w + x * (1 - w);
  const merge = (pick: (s: Style) => string[], n: number) => [...new Set([...(p ? pick(p) : []), ...(w < 1 ? pick(g) : [])])].slice(0, n);
  const fillers = merge((s) => fillersOf(s), 10);
  const laughs = merge((s) => top(s.laughs, 3), 3);
  const emojis = merge((s) => top(s.emojis, 10), 10);
  const avg = mix(a.avg, b.avg);
  const pool = [...(p?.samples || []), ...(w < 1 ? g.samples.filter((x) => !p?.samples.includes(x)) : [])];
  return {
    messages: p?.n || 0,
    blended: w < 1,
    avgWords: avg,
    minWords: Math.max(1, Math.round(mix(a.min, b.min))),
    maxWords: Math.max(2, Math.round(mix(a.max, b.max))),
    lowercase: mix(a.lower, b.lower),
    accents: mix(a.acc, b.acc),
    invertedQ: b.invQ === null ? a.invQ : a.invQ === null ? b.invQ : mix(a.invQ, b.invQ),
    stretch: mix(a.stretch, b.stretch),
    burst: mix(a.burst, b.burst),
    fillers,
    openers: merge((s) => top(s.openers, 5, 2).filter((k) => !STOP.has(k)), 5),
    closers: merge((s) => top(s.closers, 4, 2).filter((k) => !STOP.has(k)), 4),
    laughs,
    emojis,
    samples: representative(pool, { avg }, [...fillers, ...laughs, ...emojis], 25),
  };
}

/** Ajusta un texto generado a tu ortografía real (minúsculas, tildes, ¿¡) sin tocar el contenido. */
export function styleize(text: string, st: StyleProfile): string {
  let t = text;
  if (st.lowercase > 0.85) t = t.toLowerCase();
  if (st.accents < 0.15) t = t.normalize("NFD").replace(/[\u0300-\u036f]/g, (c, i, all) => (c === "\u0303" && /n/i.test(all[i - 1] || "") ? c : "")).normalize("NFC");
  if (st.invertedQ !== null && st.invertedQ < 0.2) t = t.replace(/[¿¡]/g, "");
  return t;
}

/**
 * Aprende de un mensaje TUYO (texto plano ya descifrado) en el chat `peer`.
 * `prompt` = lo último que te escribieron antes (para aprender cómo respondes); `ctx` = el mensaje
 * anterior a ese (contexto).
 */
export function learn(text: string, peer?: string, prompt?: string, ctx?: string, burst = false) {
  const t = text.trim();
  if (!loaded || !t || t.length > 2000 || t.startsWith("/")) return;
  learnInto(profile.global, t, burst);
  if (peer) {
    learnInto((profile.peers[peer] ||= newStyle()), t, burst);
    if (prompt) engine.learn(prompt, t, peer, Date.now(), ctx);
  }
  scheduleSave();
}

/** Aprendizaje masivo desde el historial (botón "📚 Aprender de mis chats"). */
export function learnBatch(items: { text: string; peer: string; prompt?: string; ctx?: string; ts?: number; burst?: boolean }[]) {
  if (!loaded) return;
  for (const it of items) {
    const t = it.text.trim();
    if (!t || t.length > 2000) continue;
    learnInto(profile.global, t, it.burst);
    learnInto((profile.peers[it.peer] ||= newStyle()), t, it.burst);
    if (it.prompt) engine.learn(it.prompt, t, it.peer, it.ts ?? Date.now(), it.ctx);
  }
  scheduleSave(1000);
}

// ---------------- ajustes ----------------

export function settings(): CloneSettings {
  return { ...profile.settings, notes: { ...profile.settings.notes } };
}

export function saveSettings(patch: Partial<CloneSettings>) {
  profile.settings = { ...profile.settings, ...patch };
  scheduleSave(500);
}

export function peerStats(peer: string) {
  const s = profile.peers[peer];
  if (!s) return null;
  return {
    messages: s.n,
    avg_words: s.n ? s.words / s.n : 0,
    openers: top(s.openers, 5, 2),
    emojis: top(s.emojis, 6),
    laughs: top(s.laughs, 3),
    lowercase: s.lower,
    pairs: engine.stats(peer).pairs,
  };
}

export function knownPeers(): string[] {
  return Object.entries(profile.peers)
    .sort((a, b) => b[1].n - a[1].n)
    .map(([k]) => k);
}

export function stats() {
  const g = profile.global;
  return {
    messages_learned: g.n,
    avg_words: g.n ? g.words / g.n : 0,
    fillers: top(g.openers, 8, 2).filter((k) => [...k].length <= 10 && !STOP.has(k)),
    emojis: top(g.emojis, 8),
    top_words: [],
    lowercase_ratio: g.lower,
    peers: Object.keys(profile.peers).length,
    pairs: engine.size,
    ready: engine.size >= 15,
  };
}

/** «🔄 Re-entrenar»: borra el estilo y la memoria aprendidos (conserva motor, key, notas y anti-repetición) para volver a aprender del historial actual. */
export function resetLearning() {
  const keep = { settings: profile.settings, sent: profile.sent };
  profile = { ...empty(), ...keep };
  engine.load([]);
}

/** Anti-repetición: recuerda lo que el gemelo envió en ese chat (últimas 10). */
export function noteSent(peer: string, text: string) {
  const s = (profile.sent ||= {});
  const l = (s[peer] ||= []);
  l.push(text.slice(0, 200));
  if (l.length > 10) l.splice(0, l.length - 10);
  scheduleSave();
}
const norm = (t: string) => deaccent(t.toLowerCase()).replace(/[^\p{L}\p{N} ]/gu, "").replace(/\s+/g, " ").trim();
function repeated(peer: string, text: string) {
  const n = norm(text);
  return !!n && (profile.sent?.[peer] || []).some((x) => norm(x) === n);
}

/** ¿Muestro la 🤖 en mis propios mensajes del clon aunque esté en modo fantasma? */
export function selfTag(): boolean {
  return !!profile.settings.selfTag;
}

export async function resetClone() {
  const keep = profile.settings;
  profile = empty();
  profile.settings = keep;
  engine.load([]);
  await api("/api/me/clone", { method: "DELETE" });
  scheduleSave(500);
}

// ---------------- generación ----------------

export interface Ctx {
  me: { id: string; name: string; handle: string };
  peer: string;
  peerName: string;
  roomName: string;
  isGroup: boolean;
  /** últimos mensajes (más antiguo primero), ya descifrados; `ago` = minutos desde que se envió */
  history: { author: string; mine: boolean; text: string; ago?: number }[];
  incoming: string;
}

// ---------------- 2. contexto estructurado del hilo ----------------

export interface Thread {
  /** lo que te escribieron desde tu último mensaje (si fueron varios, se responde al conjunto) */
  unanswered: string[];
  /** preguntas que te hicieron y aún no respondiste */
  pending: string[];
  /** planes / datos concretos mencionados (horas, días, lugares, juegos, música) */
  plans: string[];
  /** broma en curso (varias risas recientes) */
  joking: boolean;
}

const PLAN_RE = [
  /\b(?:a las|tipo|como a las)\s+\d{1,2}(?::\d{2})?\s?(?:am|pm)?\b/i,
  /\b(?:hoy|mañana|manana|pasado mañana|esta noche|el (?:lunes|martes|miércoles|miercoles|jueves|viernes|sábado|sabado|domingo)|el finde|fin de semana)\b/i,
  /\b(?:en (?:mi|tu|su) casa|en el \w+|en la \w+|donde siempre)\b/i,
  /\b(?:jugar|partida|fifa|lol|valorant|minecraft|fortnite|cod|rocket|server|ranked)\b/i,
  /\b(?:canci[oó]n|tema|playlist|spotify|concierto|álbum|album|escucha|escuchaste)\b/i,
];

export function analyzeThread(ctx: Ctx): Thread {
  const h = ctx.history;
  let lastMine = -1;
  for (let i = h.length - 1; i >= 0; i--)
    if (h[i]!.mine) {
      lastMine = i;
      break;
    }
  const unanswered = h
    .slice(lastMine + 1)
    .filter((x) => !x.mine)
    .map((x) => x.text)
    .slice(-5);
  const pending = unanswered.filter((t) => /\?\s*$/.test(t.trim()) || intents(t).includes("pregunta"));
  const plans: string[] = [];
  for (const x of h.slice(-12)) for (const re of PLAN_RE) {
    const m = x.text.match(re);
    if (m && !plans.includes(m[0].toLowerCase())) plans.push(m[0].toLowerCase());
  }
  const joking = h.slice(-6).filter((x) => intents(x.text).includes("risa")).length >= 2;
  return { unanswered: unanswered.length ? unanswered : [ctx.incoming], pending, plans: plans.slice(-6), joking };
}

type Intent = "botcheck" | "greeting" | "thanks" | "laugh" | "farewell" | "plan" | "when" | "where" | "why" | "how" | "what" | "yesno" | "media" | "feeling" | "other";

export function intentOf(t: string): Intent {
  const s = t.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  if (/\b(eres|sos|es) (un )?(bot|robot|ia|clon|ai|maquina)\b|\bbot\?|hablo con (un )?(bot|ia|maquina)|\bsos vos\b|\beres tu\b/.test(s)) return "botcheck";
  if (/^(hola|holi|hey|ey|buenas|buenos dias|buenas tardes|buenas noches|que mas|q mas|que tal|wenas|epa|ola|saludos|hello|hi)\b/.test(s)) return "greeting";
  if (/\b(gracias|grax|thx|thanks|te pasaste|crack)\b/.test(s)) return "thanks";
  if (/^(chao|adios|bye|nos vemos|hablamos|buenas noches|me voy|cuidate)\b/.test(s)) return "farewell";
  if (/^\s*(j[aeiou]){2,}|^\s*xd+|^\s*(ha){2,}|^\s*lol\b|😂|🤣/.test(s)) return "laugh";
  if (/\b(vamos|salimos|quedamos|nos vemos|plan|parche|juntamos|caes|te animas|te apuntas|jugamos|jugar|vienes|venis|pasas)\b/.test(s)) return "plan";
  if (/\b(cuando|a que hora|que hora|que dia)\b/.test(s)) return "when";
  if (/\b(donde|en que parte|por donde)\b/.test(s)) return "where";
  if (/\b(por que|porque\?|why)\b/.test(s)) return "why";
  if (/\b(como estas|como vas|como te fue|como andas|todo bien|que haces|en que andas)\b/.test(s)) return "feeling";
  if (/\b(como)\b.*\?/.test(s)) return "how";
  if (/\b(que|cual|quien|cuanto)\b.*\?/.test(s)) return "what";
  if (/\?\s*$/.test(s)) return "yesno";
  if (/https?:\/\/|📎|imagen|foto|video/.test(s)) return "media";
  return "other";
}

function styleFor(peer: string): Style {
  const p = profile.peers[peer];
  return p && p.n >= 5 ? p : profile.global;
}

/**
 * Motor local (twin-engine): tu respuesta a algo parecido, o un patrón tuyo para ese tipo de
 * mensaje. null = no sabe qué responderías → el gemelo no responde.
 */
export function localReply(ctx: Ctx, avoid: string[] = []): Reply | null {
  if (intentOf(ctx.incoming) === "botcheck") {
    // honestidad: si preguntan en serio, lo admite (en tu estilo)
    return { text: styleFor(ctx.peer).lower > 0.85 ? "jaja sí, te está escribiendo mi gemelo 🤖" : "Jaja sí, te está escribiendo mi gemelo 🤖", conf: 1, via: "memoria", act: "info" };
  }
  const prev = ctx.history.length >= 2 ? ctx.history[ctx.history.length - 2]!.text : undefined;
  return engine.reply(ctx.incoming, ctx.peer, { ctx: prev, avoid });
}

function systemPrompt(ctx: Ctx): string {
  const sp = styleProfile(ctx.peer);
  const th = analyzeThread(ctx);
  const note = profile.settings.notes[ctx.peer]?.trim();
  const sent = profile.sent?.[ctx.peer] || [];
  const burst = sp.burst >= 0.3;
  return [
    `Eres el gemelo digital (Auto-Clon) de ${ctx.me.name} (@${ctx.me.handle}) en el chat privado de un grupo de amigos.`,
    `Escribes EN PRIMERA PERSONA como ${ctx.me.name}, ${ctx.isGroup ? `en la sala ${ctx.roomName}` : `hablando con ${ctx.peerName}`}.`,
    "Sigue el hilo REAL de la conversación: responde a lo último que te dijeron (si te mandaron varios mensajes seguidos, respóndelos en conjunto), contesta las preguntas pendientes y usa los datos ya mencionados (horas, lugares, juegos). No prometas cosas importantes (dinero, citas definitivas, secretos).",
    'NUNCA digas que estás ausente, ocupado, que no estás disponible ni "te respondo luego". NUNCA hables como asistente, no seas formal ni robótico, no ofrezcas ayuda.',
    `Si alguien pregunta sinceramente si eres un bot, una IA o el clon, admítelo con naturalidad (eres el Auto-Clon de ${ctx.me.name}) y sigue la charla.`,
    "ESTILO EXACTO en este chat (cópialo, no lo exageres):",
    `- largo: normalmente ${sp.minWords}–${sp.maxWords} palabras (promedio ${sp.avgWords.toFixed(0)}). Si escribe corto, NUNCA escribas párrafos.`,
    `- ${sp.lowercase > 0.85 ? "todo en minúsculas" : "mayúsculas normales"}; ${sp.accents < 0.15 ? "sin tildes" : sp.accents > 0.6 ? "con tildes" : "tildes a veces"}; ${sp.invertedQ === null ? "" : sp.invertedQ < 0.2 ? "sin ¿ ni ¡ de apertura; " : "con ¿ y ¡; "}${sp.stretch > 0.08 ? "a veces estira letras (siii, nooo)" : "sin estirar letras"}.`,
    sp.fillers.length ? `- muletillas / jerga / vocativos suyos: "${sp.fillers.join('", "')}" (úsalas con naturalidad, no todas a la vez)` : "",
    sp.laughs.length ? `- se ríe así: "${sp.laughs.join('", "')}"` : "",
    sp.emojis.length ? `- emojis típicos aquí: ${sp.emojis.join(" ")}` : "- casi sin emojis",
    burst ? "- suele mandar varios mensajitos cortos seguidos: puedes responder con 1 o 2 líneas cortas, cada línea será un mensaje aparte." : "- manda un solo mensaje: responde en UNA línea.",
    note ? `Nota sobre esta relación / tono: ${note}` : "",
    th.pending.length ? `Preguntas pendientes que debes contestar: ${th.pending.map((q) => `"${q.slice(0, 120)}"`).join(" · ")}` : "",
    th.plans.length ? `Datos del plan en curso: ${th.plans.join(", ")}` : "",
    th.joking ? "Hay una broma en curso: sigue el tono." : "",
    sent.length ? `NO repitas estas respuestas que ya diste aquí: ${sent.slice(-10).map((x) => `"${x.slice(0, 60)}"`).join(", ")}` : "",
    `Responde SOLO con el texto (${burst ? "1 o 2 líneas cortas" : "una línea"}), sin comillas, sin "${ctx.me.name}:", sin explicaciones.`,
  ]
    .filter(Boolean)
    .join("\n");
}

/** (prompt v2, se conserva como referencia y respaldo) */
export function systemPromptV2(ctx: Ctx): string {
  const s = styleFor(ctx.peer);
  const st = peerStats(ctx.peer);
  const note = profile.settings.notes[ctx.peer]?.trim();
  return [
    `Eres el gemelo digital (Auto-Clon) de ${ctx.me.name} (@${ctx.me.handle}) en el chat privado de un grupo de amigos.`,
    `Escribes EN PRIMERA PERSONA como ${ctx.me.name}, ${ctx.isGroup ? `en la sala ${ctx.roomName}` : `hablando con ${ctx.peerName}`}.`,
    "Continúa la conversación con naturalidad: responde directamente a lo último que te dijeron, sigue el hilo y coordina planes si surge, sin prometer cosas importantes (dinero, citas definitivas, secretos).",
    'NUNCA digas que estás ausente, ocupado, que no estás disponible ni "te respondo luego". NUNCA hables como asistente ni ofrezcas ayuda.',
    `Si alguien pregunta sinceramente si eres un bot, una IA o el clon, admítelo con naturalidad (eres el Auto-Clon de ${ctx.me.name}) y sigue la charla.`,
    `Imita exactamente su estilo en este chat: ~${Math.round(st?.avg_words || (s.n ? s.words / s.n : 8))} palabras por mensaje, ${s.lower > 0.85 ? "todo en minúsculas" : "mayúsculas normales"}, ${
      top(s.emojis, 5).join(" ") || "casi sin emojis"
    }${top(s.laughs, 2).length ? `, risas tipo "${top(s.laughs, 2).join('", "')}"` : ""}${top(s.openers, 4, 2).length ? `, suele empezar con "${top(s.openers, 4, 2).join('", "')}"` : ""}.`,
    note ? `Nota sobre esta relación / tono: ${note}` : "",
    "Responde SOLO con el texto del mensaje (una o dos frases cortas), sin comillas, sin prefijos ni explicaciones.",
  ]
    .filter(Boolean)
    .join("\n");
}

function examples(ctx: Ctx): string {
  // los 20–30 mensajes más representativos de ESE chat (mezclados con el estilo general si hay pocos)
  const mine = styleProfile(ctx.peer).samples;
  const pairs = engine.pairs
    .filter((p) => p.p === ctx.peer)
    .slice(-8)
    .map((p) => [p.q, p.a] as [string, string]);
  return [
    mine.length ? `Ejemplos reales de cómo escribe ${ctx.me.name} en este chat:\n${mine.map((m) => `- ${m}`).join("\n")}` : "",
    pairs.length ? `Cómo suele responder:\n${pairs.map(([q, a]) => `Le dicen: ${q}\nResponde: ${a}`).join("\n")}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

const agoLabel = (m?: number) => (m === undefined ? "" : m < 1 ? "[ahora] " : m < 60 ? `[hace ${Math.round(m)} min] ` : m < 1440 ? `[hace ${Math.round(m / 60)} h] ` : `[hace ${Math.round(m / 1440)} d] `);
function transcript(ctx: Ctx): string {
  return ctx.history
    .slice(-30)
    .map((h) => `${agoLabel(h.ago)}${h.mine ? `${ctx.me.name} (tú)` : h.author}: ${h.text.replace(/\s+/g, " ").slice(0, 300)}`)
    .join("\n");
}

async function llmReply(ctx: Ctx, temperature = 0.9): Promise<string> {
  const { provider, apiKey } = profile.settings;
  if (provider === "local" || !apiKey) throw new Error("sin proveedor");
  const model = profile.settings.model.trim() || DEFAULT_MODEL[provider];
  const user = `${examples(ctx)}\n\nÚltimos mensajes del chat:\n${transcript(ctx)}\n\nEscribe la respuesta de ${ctx.me.name}:`;
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 15_000);
  try {
    if (provider === "groq" || provider === "openrouter") {
      // los dos hablan el formato de OpenAI (OpenRouter: modelos ":free" sin tarjeta)
      const url = provider === "groq" ? "https://api.groq.com/openai/v1/chat/completions" : "https://openrouter.ai/api/v1/chat/completions";
      const r = await fetch(url, {
        method: "POST",
        signal: ctrl.signal,
        headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}`, ...(provider === "openrouter" ? { "X-Title": "SquadCore" } : {}) },
        body: JSON.stringify({
          model,
          temperature,
          max_tokens: 120,
          messages: [
            { role: "system", content: systemPrompt(ctx) },
            { role: "user", content: user },
          ],
        }),
      });
      if (!r.ok) throw new Error(`${provider === "groq" ? "Groq" : "OpenRouter"} ${r.status}`);
      const j = await r.json();
      return String(j.choices?.[0]?.message?.content || "");
    }
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      signal: ctrl.signal,
      headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt(ctx) }] },
        contents: [{ role: "user", parts: [{ text: user }] }],
        generationConfig: { temperature, maxOutputTokens: 120 },
      }),
    });
    if (!r.ok) throw new Error(`Gemini ${r.status}`);
    const j = await r.json();
    return String(j.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text || "").join("") || "");
  } finally {
    window.clearTimeout(timer);
  }
}

/** Frases de "ausencia" que el gemelo nunca debe enviar (filtro de seguridad para el LLM). */
const AWAY = /no estoy disponible|estoy ausente|te respondo (luego|despu[eé]s|m[aá]s tarde)|ahora no (puedo|estoy)|como (una )?ia|soy un asistente|modelo de lenguaje/i;

function clean(text: string, ctx: Ctx): string {
  return cleanParts(text, ctx, 1)[0] || "";
}

/** Limpia la salida del LLM en 1–2 burbujas (si tu estilo es mandar mensajitos seguidos). */
function cleanParts(text: string, ctx: Ctx, max: number): string[] {
  const name = new RegExp(`^${ctx.me.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*(\\(tú\\))?\\s*:\\s*`, "i");
  return text
    .split("\n")
    .map((l) => l.trim().replace(/^[-•]\s*/, "").replace(/^\[[^\]]*\]\s*/, "").replace(name, "").replace(/^["'«]|["'»]$/g, "").trim())
    .filter(Boolean)
    .slice(0, max)
    .map((l) => l.slice(0, 400));
}

/** Recorta si el modelo se pasó mucho del largo típico (p. ej. escribes 4 palabras y devolvió un párrafo). */
function fitLength(t: string, sp: StyleProfile): string {
  const words = tokenize(t);
  const cap = Math.max(6, sp.maxWords * 2);
  if (words.length <= cap) return t;
  const first = t.match(/^.+?[.!?…](\s|$)/)?.[0]?.trim();
  if (first && tokenize(first).length <= cap) return first;
  return t.split(/\s+/).slice(0, cap).join(" ");
}

// ---------------- 3b. respaldo local: Markov de TUS respuestas por intención ----------------

/**
 * Sin memoria parecida: genera con una cadena de Markov (trigramas) entrenada SOLO con lo que tú
 * respondiste a mensajes del mismo tipo (saludo, plan/hora, risa, pregunta, gracias…), dando más
 * peso a ese chat. Si hay muy pocos ejemplos de ese tipo, devuelve null y el gemelo calla.
 */
export function markovReply(ctx: Ctx, rnd: () => number = Math.random): string | null {
  const want = intents(ctx.incoming).filter((x) => x !== "botcheck");
  if (!want.length) return null;
  const spec = want.filter((x) => x !== "pregunta" && x !== "risa");
  const match = (q: string) => {
    const qi = intents(q);
    return spec.length ? spec.some((w) => qi.includes(w)) : want.every((w) => qi.includes(w));
  };
  const pool = engine.pairs.filter((p) => match(p.q) && tokenize(p.a).length <= 14);
  if (pool.length < 4) return null;
  const sp = styleProfile(ctx.peer);
  const model = new Map<string, Map<string, number>>();
  for (const p of pool) {
    const w = (p.p === ctx.peer ? 3 : 1) * Math.log2(1 + p.n);
    const words = ["<s>", "<s>", ...p.a.trim().split(/\s+/), "</s>"];
    for (let i = 2; i < words.length; i++) {
      const k = words[i - 2] + "\u0001" + words[i - 1];
      let m = model.get(k);
      if (!m) model.set(k, (m = new Map()));
      m.set(words[i]!, (m.get(words[i]!) || 0) + w);
    }
  }
  const maxLen = Math.max(3, Math.round(sp.maxWords * 1.3));
  const avoid = new Set((profile.sent?.[ctx.peer] || []).map(norm));
  for (let attempt = 0; attempt < 8; attempt++) {
    const out: string[] = [];
    let a = "<s>";
    let b = "<s>";
    while (out.length <= maxLen) {
      const m = model.get(a + "\u0001" + b);
      if (!m) break;
      const tot = [...m.values()].reduce((x, y) => x + y, 0);
      let r = rnd() * tot;
      let next = "</s>";
      for (const [k, v] of m) if ((r -= v) <= 0) {
        next = k;
        break;
      }
      if (next === "</s>") break;
      out.push(next);
      a = b;
      b = next;
    }
    let t = out.join(" ").trim();
    if (!t || out.length > maxLen) continue;
    // la hora del mensaje manda: "¿a las 8?" → nunca "dale a las 9"
    const want = ctx.incoming.match(/\b(?:a las|tipo|como a las)\s+(\d{1,2}(?::\d{2})?)/i)?.[1];
    if (want) t = t.replace(/\b((?:a las|tipo|como a las)\s+)\d{1,2}(?::\d{2})?/gi, `$1${want}`);
    if (avoid.has(norm(t))) continue;
    return styleize(t, sp);
  }
  return null;
}

export interface GenResult {
  /** todo junto (compatibilidad) */
  text: string;
  /** 1–2 burbujas a enviar con un pequeño retraso entre ellas */
  parts: string[];
  engine: "llm" | "local";
  conf?: number;
  via?: string;
  from?: string;
  thread?: Thread;
}

/** Genera la respuesta del gemelo para `ctx` (LLM si hay key; si no o si falla, motor local + Markov). */
export async function generateReply(ctx: Ctx): Promise<GenResult> {
  const thread = analyzeThread(ctx);
  const sp = styleProfile(ctx.peer);
  const done = (parts: string[], r: Omit<GenResult, "text" | "parts" | "thread">): GenResult => ({ text: parts.join("\n"), parts, thread, ...r });
  if (profile.settings.provider !== "local" && profile.settings.apiKey) {
    const maxParts = sp.burst >= 0.3 ? 2 : 1;
    for (const temp of [0.9, 1.05]) {
      try {
        const parts = cleanParts(await llmReply(ctx, temp), ctx, maxParts).map((p) => styleize(fitLength(p, sp), sp));
        const joined = parts.join(" ");
        if (!parts.length || (AWAY.test(joined) && intentOf(ctx.incoming) !== "botcheck")) break;
        if (parts.some((p) => repeated(ctx.peer, p))) continue; // anti-repetición: otro intento más creativo
        return done(parts, { engine: "llm" });
      } catch {
        break; // fallback local
      }
    }
  }
  const avoid = profile.sent?.[ctx.peer] || [];
  let r = localReply(ctx, avoid);
  // varios mensajes seguidos del otro: si el último solo no basta, se intenta con el conjunto
  if (!r && thread.unanswered.length > 1) r = localReply({ ...ctx, incoming: thread.unanswered.join(" ") }, avoid);
  if (r && !AWAY.test(r.text) && !repeated(ctx.peer, r.text)) return done([r.text], { engine: "local", conf: r.conf, via: r.via, from: r.from });
  const mk = markovReply(ctx);
  if (mk && !AWAY.test(mk)) return done([mk], { engine: "local", conf: 0.4, via: "markov" });
  return done([], { engine: "local" }); // no sabe → calla
}

/** Comprueba la API key con una petición mínima. */
export async function testProvider(): Promise<string> {
  const ctx: Ctx = {
    me: { id: "", name: "Yo", handle: "yo" },
    peer: "",
    peerName: "Amigo",
    roomName: "",
    isGroup: false,
    history: [{ author: "Amigo", mine: false, text: "hola! qué más?" }],
    incoming: "hola! qué más?",
  };
  return clean(await llmReply(ctx), ctx);
}

// ---------------- ¿estoy ausente? ----------------
let lastInput = Date.now();
for (const ev of ["pointerdown", "keydown", "touchstart"]) window.addEventListener(ev, () => (lastInput = Date.now()), { passive: true });

/** Ausente = app en segundo plano o sin interacción durante 3 minutos. */
export function isAway(): boolean {
  return document.visibilityState === "hidden" || Date.now() - lastInput > 3 * 60_000;
}
