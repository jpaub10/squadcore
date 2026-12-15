// 🤖 Gemelo digital (Auto-Clon) — 100% en tu dispositivo.
//
// - Aprende TU estilo por interlocutor (cada DM / sala tiene su propio perfil): saludos, apodos,
//   longitud, mayúsculas, puntuación, jerga, emojis y pares "me escriben X → respondo Y".
// - Antes de responder lee los últimos 15 mensajes descifrados del chat.
// - Motor híbrido: con una API key gratuita opcional (Groq / Google Gemini) usa un LLM con tus
//   últimos 25 mensajes de ESE chat como ejemplos; sin key (o si falla) usa el motor local
//   (recuperación de pares + intención + n-gramas).
// - Nunca responde "no estoy / te respondo luego": continúa la conversación en primera persona.
// - Transparencia: sus mensajes SIEMPRE llevan la etiqueta 🤖 (el servidor lo exige) y, si alguien
//   le pregunta en serio si es un bot, no lo niega.
// - El perfil (y la API key) se guardan cifrados con tu llave personal E2EE.
import { openPersonal, sealPersonal } from "../crypto/messages";
import { api } from "./api";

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
  pairs: [string, string][]; // [lo que me escribieron, lo que respondí]
}

export type Provider = "local" | "groq" | "gemini";

export interface CloneSettings {
  provider: Provider;
  apiKey: string;
  model: string;
  /** nota de relación/tono por interlocutor (clave de peer) */
  notes: Record<string, string>;
  /** responder también en salas de grupo cuando te mencionan */
  groups: boolean;
}

interface ProfileV2 {
  v: 2;
  global: Style;
  peers: Record<string, Style>;
  settings: CloneSettings;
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
};

const STOP = new Set(
  "de la que el en y a los se del las un por con no una su para es al lo como más mas o pero sus le ha me si sin sobre este ya entre cuando todo esta ser son dos también fue había era muy años hasta desde está mi porque qué que sólo solo han yo hay vez puede todos así nos ni parte tiene él uno donde bien tiempo mismo ese ahora cada e otro después te otros aunque esa eso hace otra tan durante siempre día tanto ella sí dijo sido gran según menos the and to is it you of tu mis tus va voy vas".split(
    " ",
  ),
);

let profile: ProfileV2 = empty();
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
function weighted(m: Record<string, number> | undefined): string | undefined {
  if (!m) return;
  const total = Object.values(m).reduce((a, b) => a + b, 0);
  let r = Math.random() * total;
  for (const [k, v] of Object.entries(m)) {
    if (r < v) return k;
    r -= v;
  }
}
const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)]!;
const top = (m: Record<string, number>, n: number, min = 1) =>
  Object.entries(m)
    .filter(([, c]) => c >= min)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([k]) => k);
const content = (t: string) =>
  tokenize(t)
    .map((x) => x.toLowerCase())
    .filter((x) => !STOP.has(x) && x.length > 2);

function similarity(a: string, b: string) {
  const A = new Set(content(a));
  const B = new Set(content(b));
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / Math.sqrt(A.size * B.size);
}

/** Clave del perfil: DM → id del amigo; sala → "room:<id>". */
export function peerKey(room: { id: string; kind: string; members: string[] }, meId: string) {
  return room.kind === "dm" ? room.members.find((m) => m !== meId) || room.id : `room:${room.id}`;
}

// ---------------- persistencia ----------------

function migrate(raw: any): ProfileV2 {
  if (raw?.v === 2) return { ...empty(), ...raw, settings: { ...defaultSettings(), ...(raw.settings || {}) } };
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
    profile = migrate(r.blob && (await openPersonal<unknown>("clone", r.blob)));
  } catch {
    profile = empty();
  }
  loaded = true;
}

function fit() {
  // el servidor acepta hasta ~300 KB cifrados: recortar los perfiles menos usados si crece
  let json = JSON.stringify(profile);
  if (json.length < 200_000) return;
  const peers = Object.entries(profile.peers).sort((a, b) => b[1].n - a[1].n);
  for (const [, s] of peers) {
    s.samples = s.samples.slice(-20);
    s.pairs = s.pairs.slice(-30);
    s.chain = Object.fromEntries(Object.entries(s.chain).slice(0, 200));
  }
  json = JSON.stringify(profile);
  while (json.length > 200_000 && peers.length > 10) {
    delete profile.peers[peers.pop()![0]];
    json = JSON.stringify(profile);
  }
}

function scheduleSave(ms = 15_000) {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(async () => {
    try {
      fit();
      await api("/api/me/clone", { method: "PUT", body: await sealPersonal("clone", profile) });
    } catch {
      /* reintenta en el próximo aprendizaje */
    }
  }, ms);
}

// ---------------- aprendizaje ----------------

function learnInto(s: Style, text: string, prompt?: string) {
  const t = text.trim();
  const toks = tokenize(t);
  if (!toks.length) return;
  s.n++;
  s.words += toks.length;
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
  if (s.samples.length > 40) s.samples.splice(0, s.samples.length - 40);
  if (prompt && prompt.trim()) {
    s.pairs.push([prompt.trim().slice(0, 200), t.slice(0, 200)]);
    if (s.pairs.length > 60) s.pairs.splice(0, s.pairs.length - 60);
  }
}

/**
 * Aprende de un mensaje TUYO (texto plano ya descifrado) en el chat `peer`.
 * `prompt` = lo último que te escribieron antes (para aprender cómo respondes).
 */
export function learn(text: string, peer?: string, prompt?: string) {
  const t = text.trim();
  if (!loaded || !t || t.length > 2000 || t.startsWith("/")) return;
  learnInto(profile.global, t);
  if (peer) learnInto((profile.peers[peer] ||= newStyle()), t, prompt);
  scheduleSave();
}

/** Aprendizaje masivo desde el historial (botón "📚 Aprender de mis chats"). */
export function learnBatch(items: { text: string; peer: string; prompt?: string }[]) {
  if (!loaded) return;
  for (const it of items) {
    const t = it.text.trim();
    if (!t || t.length > 2000) continue;
    learnInto(profile.global, t);
    learnInto((profile.peers[it.peer] ||= newStyle()), t, it.prompt);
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
    pairs: s.pairs.length,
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
    ready: g.n >= 8,
  };
}

export async function resetClone() {
  const keep = profile.settings;
  profile = empty();
  profile.settings = keep;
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
  /** últimos mensajes (más antiguo primero), ya descifrados */
  history: { author: string; mine: boolean; text: string }[];
  incoming: string;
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

const TEMPLATES: Record<Intent, string[]> = {
  botcheck: ["jaja sí, soy mi Auto-Clon 🤖 respondo con mi estilo mientras tanto", "sí, te está escribiendo mi clon 🤖 pero sigo el hilo"],
  greeting: ["{o} qué más", "{o} todo bien?", "{o} cómo va todo", "{o}! qué cuentas"],
  thanks: ["de nada", "nada que agradecer", "con gusto", "a la orden"],
  laugh: ["{l}", "{l} literal", "{l} no puede ser"],
  farewell: ["dale, hablamos", "listo, nos vemos", "va, cuídate"],
  plan: ["suena bien, cuadremos bien la hora", "me gusta, cómo lo hacemos?", "puede ser, quiénes van?", "va, dime los detalles"],
  when: ["qué tal más tarde?", "mañana te sirve?", "cuando te quede bien a ti", "en la noche puede ser"],
  where: ["donde siempre?", "dime tú dónde te queda mejor", "puede ser por tu zona"],
  why: ["pues porque sí jaja", "larga historia", "no sé, se dio así"],
  how: ["pues normal, como siempre", "ahí vamos viendo", "fácil, te explico ahorita bien"],
  what: ["buena pregunta", "mmm déjame pensarlo", "lo que tú digas está bien"],
  yesno: ["sí, de una", "mmm creo que sí", "obvio", "puede ser", "no creo la verdad"],
  media: ["{l} qué es eso", "uff buenísimo", "jaja de dónde sacas eso"],
  feeling: ["bien, aquí en lo mío", "todo bien, y tú?", "bien bien, y tú qué tal?"],
  other: ["ya veo", "uff sí", "tal cual", "jaja sí", "eso digo yo"],
};

function styleFor(peer: string): Style {
  const p = profile.peers[peer];
  return p && p.n >= 5 ? p : profile.global;
}

/** Aplica el estilo del chat: minúsculas, puntuación, emojis y risas habituales. */
function humanize(text: string, s: Style, intent: Intent): string {
  let out = text.trim();
  const opener = top(s.openers, 6, 2).find((o) => !STOP.has(o) && [...o].length <= 12 && !LAUGH.test(o)) || "ey";
  const laugh = top(s.laughs, 1)[0] || "jaja";
  out = out.replace("{o}", opener).replace("{l}", laugh);
  const n = Math.max(1, s.n);
  if (s.lower > 0.85) out = out.toLowerCase();
  else if (s.lower < 0.6) out = out.charAt(0).toUpperCase() + out.slice(1);
  out = out.replace(/[.!]+$/, "");
  const r = Math.random();
  if (intent !== "botcheck" && !out.endsWith("?")) {
    if (r < s.endBang / n) out += "!";
    else if (r < (s.endBang + s.endDots) / n) out += "...";
    else if (r < (s.endBang + s.endDots + s.endDot) / n) out += ".";
  }
  const emo = top(s.emojis, 5);
  const rate = Math.min(0.85, Object.values(s.emojis).reduce((a, b) => a + b, 0) / n);
  if (emo.length && Math.random() < rate) out += " " + pick(emo);
  return out;
}

function markov(s: Style, seed: string, target: number): string {
  const words = [seed];
  let cur = seed;
  for (let i = 0; i < target * 2; i++) {
    const next = weighted(s.chain[cur]);
    if (!next) break;
    if (next === "<end>") {
      if (words.length >= Math.min(target, 3)) break;
      continue;
    }
    words.push(next);
    cur = next;
    if (words.length >= target + 2) break;
  }
  return words.join(" ");
}

/** Motor local: recuperación de pares aprendidos → plantilla por intención → n-gramas. */
export function localReply(ctx: Ctx): string {
  const s = styleFor(ctx.peer);
  const intent = intentOf(ctx.incoming);
  if (intent === "botcheck") return humanize(pick(TEMPLATES.botcheck), s, intent);
  // 1) ¿ya respondiste algo parecido en este chat (o en general)?
  const pools = [profile.peers[ctx.peer]?.pairs || [], profile.global.pairs];
  let best: [number, string] | null = null;
  for (const pool of pools)
    for (const [q, a] of pool) {
      const sc = similarity(q, ctx.incoming) + (intentOf(q) === intent && intent !== "other" ? 0.35 : 0);
      if (sc > 0.55 && (!best || sc > best[0])) best = [sc, a];
    }
  if (best && Math.random() < 0.8) return best[1];
  // 2) plantilla por intención, en tu estilo
  if (intent !== "other" || Math.random() < 0.5) {
    let base = pick(TEMPLATES[intent]);
    // 3) a veces se alarga con tu propia cadena de palabras sobre el tema
    const kw = content(ctx.incoming).find((w) => s.chain[w]);
    const avg = s.n ? s.words / s.n : 6;
    if (kw && avg > 6 && Math.random() < 0.45) base += ", " + markov(s, kw, Math.round(avg / 2));
    return humanize(base, s, intent);
  }
  const avg = Math.min(18, Math.max(3, s.n ? s.words / s.n : 5));
  const seed = content(ctx.incoming).find((w) => s.chain[w]) || weighted(s.openers) || "jaja";
  return humanize(markov(s, seed, Math.round(avg)), s, intent);
}

function systemPrompt(ctx: Ctx): string {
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
  const s = profile.peers[ctx.peer];
  const mine = (s?.samples || profile.global.samples).slice(-25);
  const pairs = (s?.pairs || []).slice(-8);
  return [
    mine.length ? `Ejemplos reales de cómo escribe ${ctx.me.name} en este chat:\n${mine.map((m) => `- ${m}`).join("\n")}` : "",
    pairs.length ? `Cómo suele responder:\n${pairs.map(([q, a]) => `Le dicen: ${q}\nResponde: ${a}`).join("\n")}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

function transcript(ctx: Ctx): string {
  return ctx.history
    .slice(-15)
    .map((h) => `${h.mine ? `${ctx.me.name} (tú)` : h.author}: ${h.text.replace(/\s+/g, " ").slice(0, 300)}`)
    .join("\n");
}

async function llmReply(ctx: Ctx): Promise<string> {
  const { provider, apiKey } = profile.settings;
  if (provider === "local" || !apiKey) throw new Error("sin proveedor");
  const model = profile.settings.model.trim() || DEFAULT_MODEL[provider];
  const user = `${examples(ctx)}\n\nÚltimos mensajes del chat:\n${transcript(ctx)}\n\nEscribe la respuesta de ${ctx.me.name}:`;
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 15_000);
  try {
    if (provider === "groq") {
      const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        signal: ctrl.signal,
        headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model,
          temperature: 0.9,
          max_tokens: 120,
          messages: [
            { role: "system", content: systemPrompt(ctx) },
            { role: "user", content: user },
          ],
        }),
      });
      if (!r.ok) throw new Error(`Groq ${r.status}`);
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
        generationConfig: { temperature: 0.9, maxOutputTokens: 120 },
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
  let t = text.trim().replace(/^["'«]|["'»]$/g, "");
  t = t.replace(new RegExp(`^${ctx.me.name}\\s*(\\(tú\\))?\\s*:\\s*`, "i"), "").split("\n")[0]!.trim();
  return t.slice(0, 400);
}

/** Genera la respuesta del gemelo para `ctx` (LLM si hay key; si no o si falla, motor local). */
export async function generateReply(ctx: Ctx): Promise<{ text: string; engine: "llm" | "local" }> {
  if (profile.settings.provider !== "local" && profile.settings.apiKey) {
    try {
      const t = clean(await llmReply(ctx), ctx);
      if (t && !(AWAY.test(t) && intentOf(ctx.incoming) !== "botcheck")) return { text: t, engine: "llm" };
    } catch {
      /* fallback local */
    }
  }
  let t = localReply(ctx);
  for (let i = 0; i < 3 && AWAY.test(t); i++) t = localReply(ctx);
  return { text: t, engine: "local" };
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
