// 🤖 Auto-Clon local: aprende tu estilo SOLO en tu dispositivo (de tus mensajes ya descifrados)
// y guarda el perfil cifrado con tu llave personal. Las respuestas se generan aquí y salen
// cifradas y firmadas como cualquier mensaje tuyo (marcadas como 🤖).
// Como el servidor ya no puede leer nada, el clon responde mientras alguno de tus dispositivos
// tenga SquadCore abierto (aunque esté en segundo plano o inactivo).
import { openPersonal, sealPersonal } from "../crypto/messages";
import { api } from "./api";

interface Profile {
  msg_count: number;
  total_words: number;
  words: Record<string, number>;
  emojis: Record<string, number>;
  openers: Record<string, number>;
  closers: Record<string, number>;
  chain: Record<string, Record<string, number>>;
  samples: string[];
  lowercase_ratio: number;
  per_partner: Record<string, number>;
}

const empty = (): Profile => ({ msg_count: 0, total_words: 0, words: {}, emojis: {}, openers: {}, closers: {}, chain: {}, samples: [], lowercase_ratio: 0, per_partner: {} });

const STOP = new Set(
  "de la que el en y a los se del las un por con no una su para es al lo como más mas o pero sus le ha me si sin sobre este ya entre cuando todo esta ser son dos también fue había era muy años hasta desde está mi porque qué sólo han yo hay vez puede todos así nos ni parte tiene él uno donde bien tiempo mismo ese ahora cada e vida otro después te otros aunque esa eso hace otra tan durante siempre día tanto ella tres sí dijo sido gran según menos the and to is it you of tu mis tus".split(" "),
);

let profile: Profile = empty();
let loaded = false;
let saveTimer: number | undefined;

const isEmoji = (c: string) => /\p{Extended_Pictographic}/u.test(c);
const tokenize = (t: string) =>
  t
    .split(/\s+/)
    .map((w) => w.replace(/^[^\p{L}\p{N}\p{Extended_Pictographic}?!]+|[^\p{L}\p{N}\p{Extended_Pictographic}?!]+$/gu, ""))
    .filter((w) => w && !w.startsWith("http"));
const bump = (m: Record<string, number>, k: string) => (m[k] = (m[k] || 0) + 1);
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

export async function loadClone() {
  try {
    const r = await api<{ blob: { n: string; c: string } | null }>("/api/me/clone");
    profile = (r.blob && (await openPersonal<Profile>("clone", r.blob))) || empty();
  } catch {
    profile = empty();
  }
  loaded = true;
}

function scheduleSave() {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(async () => {
    try {
      await api("/api/me/clone", { method: "PUT", body: await sealPersonal("clone", profile) });
    } catch {
      /* reintenta en el próximo aprendizaje */
    }
  }, 20_000);
}

/** Aprende de un mensaje TUYO (texto plano, ya descifrado). */
export function learn(text: string, partner?: string) {
  const t = text.trim();
  if (!loaded || !t || t.length > 2000) return;
  const toks = tokenize(t);
  if (!toks.length) return;
  const p = profile;
  p.msg_count++;
  p.total_words += toks.length;
  const letters = [...t].filter((c) => /\p{L}/u.test(c));
  if (letters.length) {
    const lower = letters.filter((c) => c === c.toLowerCase()).length / letters.length;
    p.lowercase_ratio = (p.lowercase_ratio * (p.msg_count - 1) + lower) / p.msg_count;
  }
  for (const c of [...t].filter(isEmoji)) bump(p.emojis, c);
  const low = toks.map((x) => x.toLowerCase());
  bump(p.openers, low[0]!);
  bump(p.closers, low[low.length - 1]!);
  for (const w of low) bump(p.words, w);
  for (let i = 0; i + 1 < low.length; i++) {
    const next = (p.chain[low[i]!] ||= {});
    bump(next, low[i + 1]!);
    p.chain[low[i]!] = prune(next, 40);
  }
  bump((p.chain[low[low.length - 1]!] ||= {}), "<end>");
  p.words = prune(p.words, 3000);
  p.openers = prune(p.openers, 200);
  p.closers = prune(p.closers, 200);
  p.emojis = prune(p.emojis, 60);
  if (Object.keys(p.chain).length > 3000) for (const k of Object.keys(p.chain)) if (!(k in p.words)) delete p.chain[k];
  p.samples.push(t.slice(0, 280));
  if (p.samples.length > 200) p.samples.splice(0, p.samples.length - 200);
  if (partner) bump(p.per_partner, partner);
  scheduleSave();
}

export function fillers(): string[] {
  const v = [...Object.entries(profile.openers), ...Object.entries(profile.closers)]
    .filter(([k, c]) => c >= 2 && [...k].length <= 10 && !STOP.has(k))
    .sort((a, b) => b[1] - a[1])
    .map(([k]) => k);
  return [...new Set(v)].slice(0, 8);
}

export function topEmojis(n: number): string[] {
  return Object.entries(profile.emojis)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([k]) => k);
}

export function stats() {
  const top = Object.entries(profile.words)
    .filter(([w]) => [...w].length > 3 && !STOP.has(w))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([w]) => w);
  return {
    messages_learned: profile.msg_count,
    avg_words: profile.msg_count ? profile.total_words / profile.msg_count : 0,
    fillers: fillers(),
    emojis: topEmojis(8),
    top_words: top,
    lowercase_ratio: profile.lowercase_ratio,
    ready: profile.msg_count >= 8,
  };
}

export function generate(context: string, partner = ""): string {
  const p = profile;
  if (p.msg_count < 8) return pick(["ahora no estoy, te respondo en un rato", "ando ocupado, ahorita te leo", "luego te escribo!"]);
  const avg = Math.min(30, Math.max(2, p.total_words / p.msg_count));
  const close = p.per_partner[partner] || 0;
  const target = Math.max(2, Math.round(avg * (close > 30 ? 1.2 : 0.9) + (Math.random() * 3 - 1.5)));
  const ctx = tokenize(context)
    .map((t) => t.toLowerCase())
    .filter((t) => !STOP.has(t) && t.length > 2);
  if (ctx.length && Math.random() < 0.35) {
    let best: [number, string] | null = null;
    for (const s of p.samples) {
      const low = s.toLowerCase();
      const score = ctx.filter((w) => low.includes(w)).length;
      if (score >= 1 && (!best || score > best[0])) best = [score, s];
    }
    if (best && [...best[1]].length > 3) return best[1];
  }
  const seed = ctx.find((w) => p.chain[w]) || weighted(p.openers) || "jaja";
  const words = [seed];
  const fills = fillers();
  if (fills.length && Math.random() < 0.4 && !fills.includes(seed)) words.unshift(pick(fills));
  let cur = seed;
  for (let i = 0; i < target * 2; i++) {
    const next = weighted(p.chain[cur]);
    if (!next) break;
    if (next === "<end>") {
      if (words.length >= Math.min(target, 3)) break;
      continue;
    }
    words.push(next);
    cur = next;
    if (words.length >= target + 3) break;
  }
  let out = words.join(" ");
  if (context.trimEnd().endsWith("?") && !out.endsWith("?") && Math.random() < 0.3) out += "?";
  if (p.lowercase_ratio < 0.85) out = out.charAt(0).toUpperCase() + out.slice(1);
  const emo = topEmojis(5);
  const rate = Math.min(0.9, Object.values(p.emojis).reduce((a, b) => a + b, 0) / p.msg_count);
  if (emo.length && Math.random() < Math.max(0.1, rate)) out += " " + pick(emo);
  return out;
}

export async function resetClone() {
  profile = empty();
  await api("/api/me/clone", { method: "DELETE" });
}

// ---------------- ¿estoy ausente? ----------------
let lastInput = Date.now();
for (const ev of ["pointerdown", "keydown", "touchstart"]) window.addEventListener(ev, () => (lastInput = Date.now()), { passive: true });

/** Ausente = app en segundo plano o sin interacción durante 3 minutos. */
export function isAway(): boolean {
  return document.visibilityState === "hidden" || Date.now() - lastInput > 3 * 60_000;
}
