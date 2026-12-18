// 🧠 Motor local del gemelo digital — modelo de respuesta heurístico con aprendizaje continuo.
//
// Sin redes neuronales, sin autoatención y sin razonamiento: solo memoria + estadística ligera,
// pensado para correr y aprender en un móvil modesto (todo es O(pares candidatos), < 5 ms).
//
//  1. Memoria episódica: pares (lo que me escribieron → lo que respondí), deduplicados con
//     frecuencia, por interlocutor y con fecha (los recientes pesan más).
//  2. Rasgos dispersos con feature hashing: palabras, bigramas, trigramas de caracteres (tolera
//     faltas: "jugams" ≈ "jugamos"), jerga normalizada (q→que, holaaa→hola, jajaja→_risa) y
//     etiquetas de intención (saludo, plan, hora…). IDF que se actualiza con cada mensaje.
//  3. Recuperación: coseno TF-IDF sobre un índice invertido + bonos por mismo chat, contexto
//     (mensaje anterior) y recencia.
//  4. Clasificador incremental de "acto de respuesta" (Naive Bayes multinomial): aprende si ante
//     cierto tipo de mensaje sueles afirmar, negar, reír, saludar, dudar, agradecer… Sirve para
//     generalizar cuando no hay un par parecido, eligiendo una respuesta TUYA de ese acto (solo
//     actos genéricos; una respuesta con contenido concreto nunca se usa fuera de contexto).
//  5. Adaptación de huecos: horas, días y números del mensaje nuevo sustituyen a los del par
//     original ("¿a las 8?"→"dale a las 8" ⇒ "¿a las 9?"→"dale a las 9").
//  6. Sin respuestas por defecto: si la confianza es baja devuelve null y el gemelo calla.
//
// Módulo puro (sin DOM ni red) para poder probarlo en Node: scripts/twin-eval.ts.

export interface Pair {
  q: string; // lo que me escribieron
  a: string; // lo que respondí
  p: string; // interlocutor (clave de chat)
  t: number; // minutos desde epoch del último uso/aprendizaje
  n: number; // veces vista
  c?: string; // contexto: mensaje anterior a q (opcional)
}

export type Act = "laugh" | "greet" | "farewell" | "thanks_resp" | "reassure" | "thanks" | "support" | "status" | "deny" | "doubt" | "affirm" | "question" | "emote" | "info";
const GENERIC: Set<Act> = new Set(["laugh", "greet", "farewell", "thanks_resp", "reassure", "thanks", "support", "status", "deny", "doubt", "affirm", "emote"]);

export interface Reply {
  text: string;
  conf: number; // 0..1
  via: "memoria" | "patrón";
  act: Act;
  from?: string; // el mensaje original con el que se emparejó (para el simulador)
}

const BITS = 15;
const MASK = (1 << BITS) - 1;
export const MAX_PAIRS = 1500;

// ---------------- normalización ----------------

const SLANG: Record<string, string> = {
  q: "que", k: "que", ke: "que", qe: "que", xq: "porque", pq: "porque", porq: "porque", xk: "porque",
  tb: "tambien", tmb: "tambien", tbn: "tambien", d: "de", x: "por", bn: "bien", bno: "bueno", ntp: "no te preocupes",
  dnd: "donde", cmo: "como", tqm: "te quiero mucho", ps: "pues", pss: "pues", pa: "para", toy: "estoy", tas: "estas",
  ta: "esta", aki: "aqui", ahy: "ahi", nd: "nada", nda: "nada", msj: "mensaje", grax: "gracias", grs: "gracias",
  thx: "gracias", ok: "okey", oki: "okey", okis: "okey", va: "vale", sip: "si", sisas: "si", simon: "si", nop: "no",
  nel: "no", ola: "hola", holi: "hola", wenas: "buenas", weno: "bueno", mñn: "manana", mna: "manana", hrs: "horas",
  min: "minutos", porfa: "por favor", pls: "por favor", plis: "por favor", u: "tu", vos: "tu", ud: "usted",
};
const STOP = new Set("de la el en y a los las un una que es por para con no se lo me te mi tu le ya al del su o pero como mas muy eso esto esta este ese esa yo si".split(" "));
const DAYS = ["lunes", "martes", "miercoles", "jueves", "viernes", "sabado", "domingo", "hoy", "manana", "pasado manana", "ahorita", "ahora", "luego", "tarde", "noche"];
const LAUGH_RE = /^(?:[jh][aeiou]){2,}[jh]?$|^(?:j[sk]){2,}j?$|^x+d+$|^lol+$|^lmao+$|^jaj\w*$|^aja(ja)+$/;
const EMOJI_RE = /\p{Extended_Pictographic}/u;

export function deaccent(s: string) {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ñ/g, "n");
}

/** Tokens normalizados ("Holaaa q tal!! 😂" → ["hola","que","tal","_emo:😂"]). */
export function tokens(text: string): string[] {
  const out: string[] = [];
  const low = deaccent(text.toLowerCase()).replace(/https?:\/\/\S+/g, " _url ");
  for (const raw of low.match(/_url|[\p{L}\p{N}]+|\p{Extended_Pictographic}/gu) || []) {
    if (raw === "_url") {
      out.push("_url");
      continue;
    }
    if (EMOJI_RE.test(raw)) {
      out.push(/😂|🤣|😹|😆|😅/u.test(raw) ? "_risa" : `_emo:${raw}`);
      continue;
    }
    let w = raw.replace(/(\p{L})\1{2,}/gu, "$1"); // holaaa → hola, siii → si
    if (LAUGH_RE.test(w)) {
      out.push("_risa");
      continue;
    }
    if (/^\d+$/.test(w)) {
      out.push("_num");
      continue;
    }
    w = SLANG[w] ?? w;
    for (const p of w.split(" ")) out.push(p);
  }
  return out;
}

/** Etiquetas de intención del mensaje entrante (rasgos de alto nivel). */
export function intents(text: string): string[] {
  // mismas normalizaciones que tokens(): letras repetidas y jerga (q → que)
  const s = " " + deaccent(text.toLowerCase()).replace(/(\p{L})\1{2,}/gu, "$1").replace(/\b(q|k|ke)\b/g, "que") + " ";
  const t: string[] = [];
  if (/\b(hola|holi|hey|ey|buenas|buenos dias|epa|wenas|que mas|q mas|que tal|q tal|quiubo|hello|hi|ola)\b/.test(s)) t.push("saludo");
  if (/\b(chao|adios|bye|nos vemos|hablamos|me voy|cuidate|buenas noches|hasta luego|me despido)\b/.test(s)) t.push("despedida");
  if (/\b(gracias|grax|thx|thanks|te pasaste|te debo una|mil gracias)\b/.test(s)) t.push("gracias");
  if (/\b(como estas|como vas|como te fue|como andas|todo bien|como va|que haces|en que andas|que cuentas|como sigues)\b/.test(s)) t.push("estado");
  if (/\b(vamos|salimos|quedamos|plan|parche|juntamos|caes|te animas|te apuntas|jugamos|jugar|vienes|pasas|nos vemos|sale|hacemos|vas)\b/.test(s)) t.push("plan");
  if (/\b(cuando|a que hora|que hora|que dia|a las \d|hoy|manana)\b/.test(s)) t.push("cuando");
  if (/\b(donde|en que parte|por donde|en tu casa|en la mia)\b/.test(s)) t.push("donde");
  if (/\b(por que|porque\?)\b/.test(s)) t.push("porque");
  if (/\b(viste|ya viste|mira|miren|checa|ve esto)\b|_url|https?:/.test(s)) t.push("mira");
  if (/\b(perdon|lo siento|sorry|disculpa|mala mia)\b/.test(s)) t.push("disculpa");
  if (/\b(felicidades|feliz cumple|felicitaciones|lo lograste)\b/.test(s)) t.push("felicita");
  if (/\b(triste|mal|cansad|estresad|aburrid|enferm|me duele)\w*/.test(s)) t.push("animo");
  if (/\b(me prestas|me pasas|me ayudas|puedes|podrias|me haces el favor|me mandas)\b/.test(s)) t.push("favor");
  if (/\b(eres|sos|es) (un )?(bot|robot|ia|clon|ai|maquina)\b|\bbot\?|hablo con (un )?(bot|ia|maquina)/.test(s)) t.push("botcheck");
  if (/\?\s*$/.test(text.trim())) t.push("pregunta");
  if (/^\s*((?:[jh][aeiou]){2,}|x+d+|lol)\b|😂|🤣/i.test(text)) t.push("risa");
  return t;
}

/** Acto de una respuesta mía (qué tipo de cosa contesté). */
export function actOf(reply: string): Act {
  const tk = tokens(reply);
  const s = deaccent(reply.toLowerCase()).trim();
  if (!tk.length) return "emote";
  if (tk.every((w) => w === "_risa" || w.startsWith("_emo:"))) return tk.includes("_risa") ? "laugh" : "emote";
  if (/^(chao|adios|bye|nos vemos|hablamos|cuidate|buenas noches|hasta luego|hasta manana|(dale|listo|bueno),? (hablamos|nos vemos|chao))\b/.test(s)) return "farewell";
  if (/^(hola|holi|hey|ey|buenas|epa|wenas|que mas|q mas|quiubo|que tal|q tal)\b/.test(s)) return "greet";
  if (/^(de nada|con gusto|a la orden|nada que agradecer|para eso estamos|no hay de que|con mucho gusto)\b/.test(s)) return "thanks_resp";
  if (/^(tranqui|tranquilo|tranquila|no pasa nada|no te preocupes|nada,? (parce|tranqui)|todo bien,? tranqui|relax)\b/.test(s)) return "reassure";
  if (/^(uy|uff|ay|que mal|que pesar|animo|fuerza|descansa|lo siento|que embarrada|mejorate|aguanta)\b/.test(s)) return "support";
  if (/^(bien|todo bien|melo|ahi vamos|ahi|normal|super bien|muy bien|mas o menos|regular|aqui|bacano|chevere)\b/.test(s)) return "status";
  if (/^(gracias|grax|mil gracias|thx)\b/.test(s)) return "thanks";
  if (/^(no|nel|nop|nah|ni modo|paila|imposible|para nada|que va)\b/.test(s) && !/^no se\b/.test(s)) return "deny";
  if (/^(no se|nose|puede ser|tal vez|quizas|depende|mmm+|ni idea|no estoy segur)/.test(s)) return "doubt";
  if (/^(si|sii|sip|dale|de una|claro|obvio|va|vale|listo|ok|okey|bueno|sale|hagale|perfecto|me parece|seguro|por supuesto|of course|yes|sisas|simon|eso|exacto|tal cual|me apunto|voy)\b/.test(s)) return "affirm";
  if (/\?\s*$/.test(reply.trim())) return "question";
  if (tk.length <= 2 && tk.includes("_risa")) return "laugh";
  return "info";
}

/** Intenciones que definen el "tipo" de mensaje (sin las genéricas pregunta/risa). */
function specific(text: string): string[] {
  const it = intents(text).filter((x) => x !== "pregunta" && x !== "risa");
  // si hay un interrogativo, ESE define el tipo de pregunta
  const wh = it.filter((x) => WH.has(x));
  return wh.length ? wh : it;
}
const WH = new Set(["donde", "cuando", "porque", "estado", "favor"]);

// ---------------- rasgos ----------------

function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) & MASK;
}

type Vec = Map<number, number>;

/** Rasgos ponderados de un texto (antes de IDF). */
export function features(text: string): Vec {
  const v: Vec = new Map();
  const add = (k: string, w: number) => {
    const h = hash(k);
    v.set(h, (v.get(h) || 0) + w);
  };
  const tk = tokens(text);
  for (let i = 0; i < tk.length; i++) {
    const w = tk[i]!;
    add("w:" + w, STOP.has(w) ? 0.35 : 1);
    if (i + 1 < tk.length) add("b:" + w + "_" + tk[i + 1], 0.7);
    if (w.length >= 4 && !w.startsWith("_")) {
      const g = `^${w}$`;
      const n = g.length - 2;
      for (let j = 0; j < n; j++) add("c:" + g.slice(j, j + 3), 0.6 / n);
    }
  }
  for (const it of intents(text)) add("i:" + it, 1.3);
  if (!tk.length) add("w:_vacio", 1);
  return v;
}

// ---------------- slots (horas, días, números) ----------------

const SLOT_RE = [
  { k: "hora", re: /\b(\d{1,2}(?::\d{2})?\s?(?:am|pm|a\.m\.|p\.m\.)?)(?=\s|$|[?!.,])/i },
  { k: "dia", re: new RegExp(`\\b(${DAYS.join("|")})\\b`, "i") },
];
function slots(text: string): Record<string, string> {
  const s = deaccent(text.toLowerCase());
  const out: Record<string, string> = {};
  for (const { k, re } of SLOT_RE) {
    const m = s.match(re);
    if (m) out[k] = m[1]!;
  }
  return out;
}
/** Sustituye en la respuesta los huecos del par original por los del mensaje nuevo. */
function adapt(reply: string, origQ: string, newQ: string): string {
  const a = slots(origQ);
  const b = slots(newQ);
  let out = reply;
  for (const k of Object.keys(a)) {
    if (!b[k] || a[k] === b[k]) continue;
    const re = new RegExp(`\\b${a[k]!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
    if (re.test(deaccent(out.toLowerCase()))) {
      // reemplazo sobre el texto sin tildes para encontrar la posición, conservando el resto
      const idx = deaccent(out.toLowerCase()).search(re);
      out = out.slice(0, idx) + b[k] + out.slice(idx + a[k]!.length);
    }
  }
  return out;
}

// ---------------- modelo ----------------

export class TwinEngine {
  pairs: Pair[] = [];
  private fv: Vec[] = []; // rasgos de q por par
  private cv: (Vec | null)[] = []; // rasgos del contexto
  private df = new Map<number, number>();
  private index = new Map<number, number[]>(); // rasgo → pares
  private keyIdx = new Map<string, number>();
  // Naive Bayes de actos
  private actCount = new Map<Act, number>();
  private actFeat = new Map<Act, Map<number, number>>();
  private actTotal = new Map<Act, number>();
  private vocab = new Set<number>();
  private acts: Act[] = [];
  private its: string[][] = []; // intenciones específicas de q por par
  private recent: string[] = [];
  private dirty = false;

  constructor(pairs: Pair[] = []) {
    this.load(pairs);
  }

  load(pairs: Pair[]) {
    this.pairs = [];
    this.fv = [];
    this.cv = [];
    this.acts = [];
    this.its = [];
    this.df.clear();
    this.index.clear();
    this.keyIdx.clear();
    this.actCount.clear();
    this.actFeat.clear();
    this.actTotal.clear();
    this.vocab.clear();
    for (const p of pairs) if (p && typeof p.q === "string" && typeof p.a === "string") this.insert({ ...p, n: p.n || 1 });
  }

  get size() {
    return this.pairs.length;
  }

  private key(q: string, a: string) {
    return tokens(q).join(" ") + "\u0001" + deaccent(a.toLowerCase()).trim();
  }

  private insert(p: Pair) {
    const i = this.pairs.length;
    const f = features(p.q);
    this.pairs.push(p);
    this.fv.push(f);
    this.cv.push(p.c ? features(p.c) : null);
    const act = actOf(p.a);
    this.acts.push(act);
    this.its.push(specific(p.q));
    this.keyIdx.set(this.key(p.q, p.a), i);
    for (const h of f.keys()) {
      this.df.set(h, (this.df.get(h) || 0) + 1);
      let l = this.index.get(h);
      if (!l) this.index.set(h, (l = []));
      l.push(i);
    }
    this.trainAct(f, act, p.n);
  }

  private trainAct(f: Vec, act: Act, w: number) {
    this.actCount.set(act, (this.actCount.get(act) || 0) + w);
    let m = this.actFeat.get(act);
    if (!m) this.actFeat.set(act, (m = new Map()));
    let tot = 0;
    for (const [h, x] of f) {
      m.set(h, (m.get(h) || 0) + x * w);
      tot += x * w;
      this.vocab.add(h);
    }
    this.actTotal.set(act, (this.actTotal.get(act) || 0) + tot);
  }

  /** Aprende un par (aprendizaje continuo). Devuelve false si se ignoró. */
  learn(q: string, a: string, peer: string, now = Date.now(), ctx?: string): boolean {
    q = q.trim().slice(0, 240);
    a = a.trim().slice(0, 240);
    if (!q || !a || a.startsWith("/") || tokens(q).length === 0) return false;
    if (tokens(a).length > 40) return false; // respuestas larguísimas no son "patrones"
    const t = Math.floor(now / 60_000);
    const k = this.key(q, a);
    const ex = this.keyIdx.get(k);
    if (ex !== undefined) {
      const p = this.pairs[ex]!;
      p.n++;
      p.t = t;
      p.p = peer;
      this.trainAct(this.fv[ex]!, this.acts[ex]!, 1);
      return true;
    }
    this.insert({ q, a, p: peer, t, n: 1, c: ctx?.trim().slice(0, 160) || undefined });
    if (this.pairs.length > MAX_PAIRS + 100) this.evict(now);
    this.dirty = true;
    return true;
  }

  /** Olvida los pares menos valiosos (viejos y vistos una vez) y reconstruye índices. */
  evict(now = Date.now()) {
    const t = now / 60_000;
    const scored = this.pairs.map((p) => ({ p, s: Math.log2(1 + p.n) + 1 / (1 + (t - p.t) / (60 * 24 * 30)) }));
    scored.sort((a, b) => b.s - a.s);
    this.load(scored.slice(0, MAX_PAIRS).map((x) => x.p));
  }

  private idf(h: number) {
    return Math.log((this.pairs.length + 1) / ((this.df.get(h) || 0) + 1)) + 1;
  }
  private weigh(v: Vec): { m: Map<number, number>; norm: number } {
    const m = new Map<number, number>();
    let n = 0;
    for (const [h, x] of v) {
      const w = x * this.idf(h);
      m.set(h, w);
      n += w * w;
    }
    return { m, norm: Math.sqrt(n) || 1 };
  }
  private cos(a: { m: Map<number, number>; norm: number }, b: Vec): number {
    const wb = this.weigh(b);
    let dot = 0;
    for (const [h, x] of a.m) {
      const y = wb.m.get(h);
      if (y) dot += x * y;
    }
    return dot / (a.norm * wb.norm);
  }

  /** Probabilidades de acto para un mensaje (Naive Bayes multinomial con suavizado). */
  actProbs(q: string): [Act, number][] {
    const f = features(q);
    const V = this.vocab.size + 1;
    const total = [...this.actCount.values()].reduce((a, b) => a + b, 0) || 1;
    const logs: [Act, number][] = [];
    for (const [act, c] of this.actCount) {
      const m = this.actFeat.get(act)!;
      const tot = this.actTotal.get(act)! + 0.5 * V;
      let l = Math.log(c / total);
      for (const [h, x] of f) l += x * Math.log(((m.get(h) || 0) + 0.5) / tot);
      logs.push([act, l]);
    }
    const mx = Math.max(...logs.map((x) => x[1]));
    const ex = logs.map(([a, l]) => [a, Math.exp(l - mx)] as [Act, number]);
    const z = ex.reduce((a, b) => a + b[1], 0);
    return ex.map(([a, e]) => [a, e / z] as [Act, number]).sort((a, b) => b[1] - a[1]);
  }

  /** Candidatos por similitud (índice invertido). */
  private retrieve(q: string, peer: string, ctx: string | undefined, now: number) {
    const qf = features(q);
    const qw = this.weigh(qf);
    const cf = ctx ? this.weigh(features(ctx)) : null;
    const cand = new Map<number, number>();
    for (const h of qf.keys()) {
      const l = this.index.get(h);
      if (!l || l.length > this.pairs.length * 0.5 + 5) {
        // rasgos demasiado comunes: solo si es de los pocos que hay
        if (!l || qf.size > 3) continue;
      }
      for (const i of l) cand.set(i, 1);
    }
    const t = now / 60_000;
    const qi = specific(q);
    const out: { i: number; sim: number; score: number; same: boolean }[] = [];
    for (const i of cand.keys()) {
      const sim = this.cos(qw, this.fv[i]!);
      if (sim < 0.12) continue;
      const p = this.pairs[i]!;
      const ageDays = (t - p.t) / (60 * 24);
      let score = sim + (p.p === peer ? 0.08 : 0) + 0.04 / (1 + ageDays / 30) + Math.min(0.06, Math.log2(1 + p.n) * 0.02);
      const pc = this.cv[i];
      if (cf && pc) score += 0.12 * this.cos(cf, pc);
      const pi = this.its[i]!;
      const same = qi.length > 0 && pi.length === qi.length && qi.every((x) => pi.includes(x));
      out.push({ i, sim, score, same });
    }
    return out.sort((a, b) => b.score - a.score);
  }

  /** Respuesta para `q` en el chat `peer` (null = no sé qué responderías: el gemelo calla). */
  reply(q: string, peer: string, opts: { ctx?: string; now?: number; minPairs?: number; random?: () => number; avoid?: string[] } = {}): Reply | null {
    const now = opts.now ?? Date.now();
    const rnd = opts.random ?? Math.random;
    if (this.pairs.length < (opts.minPairs ?? 15) || !tokens(q).length) return null;
    const cands = this.retrieve(q, peer, opts.ctx, now);
    // anti-repetición: lo dicho hace poco (global) + lo que el gemelo ya respondió en ESE chat
    const avoid = (opts.avoid || []).map((t) => deaccent(t.toLowerCase()));
    const fresh = (txt: string) => !this.recent.includes(deaccent(txt.toLowerCase())) && !avoid.includes(deaccent(txt.toLowerCase()));
    const done = (r: Reply) => {
      this.recent.push(deaccent(r.text.toLowerCase()));
      if (this.recent.length > 4) this.recent.shift();
      return r;
    };

    // 1) memoria: un par muy parecido → tu respuesta de entonces (adaptada)
    // umbral: 0.5 en general; 0.4 si es el mismo tipo de mensaje (mismas intenciones: "¿dónde…?", "¿cómo estás?")
    const top = cands.filter((c) => c.sim >= 0.5 || (c.same && c.sim >= 0.4)).slice(0, 4);
    if (top.length) {
      const best = top[0]!;
      // variedad entre empates (respuestas distintas a mensajes casi iguales)
      const ties = top.filter((c) => c.score >= best.score - 0.06 && fresh(this.pairs[c.i]!.a));
      const pickC = ties.length ? ties[Math.floor(rnd() * ties.length)]! : best;
      const p = this.pairs[pickC.i]!;
      const act = this.acts[pickC.i]!;
      // las respuestas con contenido exigen más parecido que las genéricas
      if (GENERIC.has(act) || act === "question" || pickC.sim >= 0.62 || (pickC.same && pickC.sim >= 0.4)) {
        return done({ text: adapt(p.a, p.q, q), conf: Math.min(1, pickC.sim), via: "memoria", act, from: p.q });
      }
    }

    // 2) patrón: predecir el acto de respuesta y usar una respuesta TUYA genérica de ese acto
    const probs = this.actProbs(q);
    const bestSim = cands[0]?.sim ?? 0;
    for (const [act, pr] of probs.slice(0, 2)) {
      if (!GENERIC.has(act) || pr < 0.4) continue;
      const pool: { i: number; s: number }[] = [];
      for (let i = 0; i < this.pairs.length; i++) {
        if (this.acts[i] !== act) continue;
        const p = this.pairs[i]!;
        if (tokens(p.a).length > 6) continue;
        pool.push({ i, s: Math.log2(1 + p.n) * 0.3 + (p.p === peer ? 0.5 : 0) + this.cos(this.weigh(features(q)), this.fv[i]!) });
      }
      if (!pool.length) continue;
      pool.sort((a, b) => b.s - a.s);
      const pickable = pool.slice(0, 4).filter((x) => fresh(this.pairs[x.i]!.a));
      const ch = (pickable.length ? pickable : pool)[Math.floor(rnd() * Math.min(3, (pickable.length || pool.length)))]!;
      const conf = pr * 0.7 + bestSim * 0.3;
      if (conf < 0.38) return null;
      return done({ text: this.pairs[ch.i]!.a, conf, via: "patrón", act, from: this.pairs[ch.i]!.q });
    }
    return null;
  }

  takeDirty() {
    const d = this.dirty;
    this.dirty = false;
    return d;
  }

  /** Estadísticas para la interfaz. */
  stats(peer?: string) {
    const acts: Record<string, number> = {};
    let mine = 0;
    for (let i = 0; i < this.pairs.length; i++) {
      if (peer && this.pairs[i]!.p !== peer) continue;
      mine++;
      acts[this.acts[i]!] = (acts[this.acts[i]!] || 0) + 1;
    }
    return { pairs: mine, acts };
  }
}
