// 🃏 Sonidos de la app estilo mesa de póker, sintetizados con WebAudio (sin archivos: originales,
// pesan 0 KB y suenan igual en web, escritorio y Android).
//
//   send      → ficha que se pone sobre la mesa (un "clack" cerámico)
//   receive   → dos fichas que se apilan
//   mention   → carta que se voltea + ficha
//   react     → ficha que gira y cae
//   join      → barajar (riffle corto)
//   leave     → fichas que se retiran
//   mute/unmute → una ficha grave / aguda
//   ring      → cascada de fichas "all-in" (llamada entrante, se repite)
//   dial      → carta repartida (llamada saliente, se repite)
//   notify    → carta repartida sobre el fieltro
//   error     → golpe sordo en la mesa
//   rec       → campanita de crupier (empieza/termina una grabación)
export type Sfx = "send" | "receive" | "mention" | "react" | "join" | "leave" | "mute" | "unmute" | "ring" | "dial" | "notify" | "error" | "rec";

export interface SoundPrefs {
  on: boolean;
  /** "mesa" = fichas y cartas realistas · "retro" = póker de celular clásico (8 bits) */
  pack?: "mesa" | "retro";
  volume: number; // 0..1
  /** sonidos de mensajes del chat abierto */
  chat: boolean;
  /** 🔔 sonidos elegidos por tipo ("" = el del paquete, "none", "tone:x" o "custom:id") */
  msg?: string;
  mention?: string;
  group?: string;
  ring?: string;
}
const KEY = "sc_sounds";
export function soundPrefs(): SoundPrefs {
  try {
    return { on: true, volume: 0.7, chat: true, ...JSON.parse(localStorage.getItem(KEY) || "{}") };
  } catch {
    return { on: true, volume: 0.7, chat: true };
  }
}
export function setSoundPrefs(p: Partial<SoundPrefs>) {
  localStorage.setItem(KEY, JSON.stringify({ ...soundPrefs(), ...p }));
}

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noiseBuf: AudioBuffer | null = null;
/** "No molestar": sin sonidos (salvo los de la llamada en curso). */
let dnd = false;
export function setSoundDnd(v: boolean) {
  dnd = v;
}

function ac(): AudioContext | null {
  if (!ctx) {
    try {
      ctx = new AudioContext({ latencyHint: "interactive" });
    } catch {
      return null;
    }
    master = ctx.createGain();
    // compresor suave: varias fichas a la vez no saturan
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    master.connect(comp).connect(ctx.destination);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === "suspended") void ctx.resume().catch(() => {});
  return ctx;
}
// el navegador solo deja sonar tras una interacción: despertar el audio con el primer toque
for (const ev of ["pointerdown", "keydown"]) window.addEventListener(ev, () => ctx?.state === "suspended" && void ctx.resume().catch(() => {}), { passive: true });

/** Un "clack" de ficha: ruido muy corto filtrado + dos resonancias cerámicas inarmónicas. */
function chip(t: number, pitch = 1, vol = 1, pan = 0) {
  const c = ctx!;
  const out = c.createGain();
  out.gain.value = vol;
  let node: AudioNode = out;
  if (c.createStereoPanner) {
    const p = c.createStereoPanner();
    p.pan.value = pan;
    out.connect(p);
    node = p;
  }
  node.connect(master!);
  // impacto
  const n = c.createBufferSource();
  n.buffer = noiseBuf;
  const bp = c.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.value = 3200 * pitch;
  bp.Q.value = 1.4;
  const ng = c.createGain();
  ng.gain.setValueAtTime(0.0001, t);
  ng.gain.exponentialRampToValueAtTime(0.9, t + 0.0015);
  ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.035);
  n.connect(bp).connect(ng).connect(out);
  n.start(t, Math.random() * 0.5, 0.05);
  // cuerpo de arcilla: dos parciales que decaen rápido
  for (const [f, a, d] of [
    [2350, 0.32, 0.06],
    [4100, 0.18, 0.04],
    [5600, 0.08, 0.025],
  ] as const) {
    const o = c.createOscillator();
    o.type = "sine";
    o.frequency.setValueAtTime(f * pitch * (0.985 + Math.random() * 0.03), t);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(a, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + d + 0.02);
  }
}

/** Carta que se desliza sobre el fieltro (siseo filtrado con barrido). */
function card(t: number, dur = 0.12, vol = 0.6) {
  const c = ctx!;
  const n = c.createBufferSource();
  n.buffer = noiseBuf;
  const hp = c.createBiquadFilter();
  hp.type = "bandpass";
  hp.Q.value = 0.8;
  hp.frequency.setValueAtTime(1800, t);
  hp.frequency.exponentialRampToValueAtTime(5200, t + dur);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + dur * 0.25);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  n.connect(hp).connect(g).connect(master!);
  n.start(t, Math.random() * 0.5, dur + 0.05);
  // "tap" final de la carta al caer
  const n2 = c.createBufferSource();
  n2.buffer = noiseBuf;
  const lp = c.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = 900;
  const g2 = c.createGain();
  g2.gain.setValueAtTime(0.0001, t + dur * 0.85);
  g2.gain.exponentialRampToValueAtTime(vol * 0.9, t + dur * 0.87);
  g2.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.04);
  n2.connect(lp).connect(g2).connect(master!);
  n2.start(t + dur * 0.85, Math.random() * 0.5, 0.08);
}

/** Golpe sordo (error). */
function thud(t: number) {
  const c = ctx!;
  const o = c.createOscillator();
  o.frequency.setValueAtTime(160, t);
  o.frequency.exponentialRampToValueAtTime(60, t + 0.18);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.7, t + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
  o.connect(g).connect(master!);
  o.start(t);
  o.stop(t + 0.25);
}

/** Campanita de crupier. */
function bell(t: number, f = 1760) {
  const c = ctx!;
  for (const [m, a] of [
    [1, 0.25],
    [2.76, 0.08],
    [5.4, 0.03],
  ] as const) {
    const o = c.createOscillator();
    o.frequency.value = f * m;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(a, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.9 / m);
    o.connect(g).connect(master!);
    o.start(t);
    o.stop(t + 1);
  }
}

const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const lastAt: Partial<Record<Sfx, number>> = {};

/** Reproduce un sonido. `force`: suena aunque estés en No molestar (sonidos de la llamada en curso). */
export function playSfx(s: Sfx, force = false) {
  const p = soundPrefs();
  if (!p.on || p.volume <= 0 || (dnd && !force)) return;
  // no amontonar el mismo sonido (p. ej. 10 mensajes llegando juntos)
  const now = performance.now();
  if ((lastAt[s] ?? 0) > now - 90) return;
  lastAt[s] = now;
  const c = ac();
  if (!c || !master) return;
  master.gain.value = p.volume;
  const t = c.currentTime + 0.01;
  if (p.pack === "retro") return retro(s, t);
  switch (s) {
    case "send":
      chip(t, 1, 0.9);
      break;
    case "receive":
      chip(t, 0.92, 0.75, -0.15);
      chip(t + rnd(0.055, 0.075), 1.04, 0.6, 0.15);
      break;
    case "mention":
      card(t, 0.11, 0.55);
      chip(t + 0.13, 1.08, 0.8);
      break;
    case "react":
      for (let i = 0; i < 4; i++) chip(t + i * (0.03 - i * 0.004), 1.15 - i * 0.03, 0.45 - i * 0.07);
      break;
    case "join": {
      // riffle: muchas cartas muy seguidas que se aceleran
      let x = t;
      for (let i = 0; i < 14; i++) {
        card(x, 0.03, 0.22 + Math.random() * 0.12);
        x += 0.034 - i * 0.0012;
      }
      chip(x + 0.03, 1.05, 0.7);
      break;
    }
    case "leave":
      chip(t, 1.0, 0.7, 0.2);
      chip(t + 0.09, 0.86, 0.55, -0.2);
      chip(t + 0.2, 0.74, 0.4);
      break;
    case "mute":
      chip(t, 0.78, 0.7);
      break;
    case "unmute":
      chip(t, 1.2, 0.7);
      break;
    case "ring":
      // cascada "all-in": una torre de fichas que cae
      for (let i = 0; i < 9; i++) chip(t + i * rnd(0.045, 0.06), rnd(0.9, 1.15), 0.75 - i * 0.05, rnd(-0.5, 0.5));
      chip(t + 0.62, 0.95, 0.9);
      chip(t + 0.68, 1.1, 0.7);
      break;
    case "dial":
      card(t, 0.14, 0.5);
      break;
    case "notify":
      card(t, 0.12, 0.5);
      chip(t + 0.14, 1, 0.55);
      break;
    case "error":
      thud(t);
      break;
    case "rec":
      bell(t);
      break;
  }
}

// ---------------- paquete "clásico de celular" ----------------
// Pitidos de onda cuadrada muy cortos y ruido "crujiente" de baja resolución, como los juegos de
// cartas de los teléfonos de los 2000 (sonido original, hecho aquí).
function beep(t: number, f: number, d: number, vol = 0.18, type: OscillatorType = "square", slide = 0) {
  const c = ctx!;
  const o = c.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(f, t);
  if (slide) o.frequency.linearRampToValueAtTime(f + slide, t + d);
  const g = c.createGain();
  g.gain.setValueAtTime(vol, t);
  g.gain.setValueAtTime(vol, t + d * 0.7);
  g.gain.linearRampToValueAtTime(0.0001, t + d);
  o.connect(g).connect(master!);
  o.start(t);
  o.stop(t + d + 0.01);
}
function crunch(t: number, d: number, f = 2400, vol = 0.3) {
  const c = ctx!;
  const n = c.createBufferSource();
  n.buffer = noiseBuf;
  n.playbackRate.value = 0.25; // "baja resolución"
  const bp = c.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.value = f;
  bp.Q.value = 2;
  const g = c.createGain();
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + d);
  n.connect(bp).connect(g).connect(master!);
  n.start(t, Math.random() * 0.5, d + 0.02);
}
function retro(s: Sfx, t: number) {
  const chipR = (x: number, f = 1) => {
    crunch(x, 0.03, 3000 * f, 0.35);
    beep(x, 1568 * f, 0.025, 0.08);
  };
  switch (s) {
    case "send":
      chipR(t);
      break;
    case "receive":
      chipR(t, 0.9);
      chipR(t + 0.07, 1.05);
      break;
    case "mention":
      crunch(t, 0.06, 1800, 0.25);
      beep(t + 0.07, 988, 0.05);
      beep(t + 0.13, 1319, 0.08);
      break;
    case "notify":
      crunch(t, 0.05, 1800, 0.25);
      beep(t + 0.06, 1175, 0.06);
      break;
    case "react":
      for (let i = 0; i < 3; i++) chipR(t + i * 0.05, 1 + i * 0.08);
      break;
    case "join":
      for (let i = 0; i < 8; i++) crunch(t + i * 0.035, 0.03, 1500 + i * 150, 0.2);
      beep(t + 0.32, 784, 0.06);
      beep(t + 0.39, 1047, 0.1);
      break;
    case "leave":
      beep(t, 784, 0.07);
      beep(t + 0.08, 523, 0.12);
      break;
    case "mute":
      beep(t, 440, 0.05);
      break;
    case "unmute":
      beep(t, 880, 0.05);
      break;
    case "ring":
      // "all-in" de celular: arpegio + fichas
      [523, 659, 784, 1047, 784, 1047].forEach((f, i) => beep(t + i * 0.09, f, 0.08, 0.16));
      for (let i = 0; i < 4; i++) chipR(t + 0.6 + i * 0.05, 0.95 + i * 0.05);
      break;
    case "dial":
      beep(t, 698, 0.12, 0.1, "square");
      break;
    case "error":
      beep(t, 196, 0.16, 0.2, "square", -60);
      break;
    case "rec":
      beep(t, 1568, 0.06, 0.12, "triangle");
      beep(t + 0.08, 2093, 0.2, 0.1, "triangle");
      break;
  }
}

/** Repite un sonido cada `ms` (timbres). Devuelve la función para pararlo. */
export function loopSfx(s: Sfx, ms: number, force = true): () => void {
  playSfx(s, force);
  const id = window.setInterval(() => {
    lastAt[s] = 0;
    playSfx(s, force);
  }, ms);
  return () => window.clearInterval(id);
}

// ---------------- tonos extra (originales, sintetizados) ----------------
export const TONES: [string, string][] = [
  ["tone:pop", "Pop"],
  ["tone:bubble", "Burbuja"],
  ["tone:chime", "Campanitas"],
  ["tone:marimba", "Marimba"],
  ["tone:bell", "Campana"],
  ["tone:coin", "Moneda"],
  ["tone:harp", "Arpa"],
  ["tone:drop", "Gota"],
  ["tone:knock", "Toc toc"],
  ["tone:whistle", "Silbido"],
  ["tone:synth", "Synthwave"],
  ["tone:bloop", "Bloop retro"],
];
function sine(t: number, f: number, d: number, vol = 0.25, type: OscillatorType = "sine", slide = 0) {
  const c = ctx!;
  const o = c.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(f, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, f + slide), t + d);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + d);
  o.connect(g).connect(master!);
  o.start(t);
  o.stop(t + d + 0.02);
}
function playTone(name: string, t: number) {
  switch (name) {
    case "pop":
      sine(t, 520, 0.09, 0.35, "sine", 380);
      break;
    case "bubble":
      sine(t, 300, 0.12, 0.3, "sine", 600);
      sine(t + 0.1, 450, 0.12, 0.25, "sine", 700);
      break;
    case "chime":
      [1319, 1568, 2093].forEach((f, i) => sine(t + i * 0.09, f, 0.9, 0.14, "triangle"));
      break;
    case "marimba":
      [523, 659, 784].forEach((f, i) => (sine(t + i * 0.11, f, 0.35, 0.3), sine(t + i * 0.11, f * 4, 0.08, 0.08)));
      break;
    case "bell":
      sine(t, 880, 1.6, 0.22);
      sine(t, 880 * 2.76, 0.9, 0.08);
      sine(t, 880 * 5.4, 0.4, 0.04);
      break;
    case "coin":
      sine(t, 988, 0.08, 0.2, "square");
      sine(t + 0.08, 1319, 0.35, 0.18, "square");
      break;
    case "harp":
      [392, 494, 587, 784, 988].forEach((f, i) => sine(t + i * 0.06, f, 0.7, 0.16, "triangle"));
      break;
    case "drop":
      sine(t, 1400, 0.18, 0.3, "sine", -900);
      break;
    case "knock":
      sine(t, 180, 0.08, 0.5, "sine", -60);
      sine(t + 0.16, 180, 0.08, 0.5, "sine", -60);
      break;
    case "whistle":
      sine(t, 1200, 0.18, 0.18, "sine", 700);
      sine(t + 0.22, 1000, 0.3, 0.18, "sine", 900);
      break;
    case "synth":
      [220, 277, 330, 440].forEach((f, i) => sine(t + i * 0.08, f, 0.5, 0.12, "sawtooth"));
      break;
    case "bloop":
      sine(t, 660, 0.1, 0.25, "square", -300);
      sine(t + 0.12, 880, 0.12, 0.22, "square", 200);
      break;
  }
}

// ---------------- sonidos por chat (Personalizar chat) ----------------
export const SFX_CHOICES: [string, string][] = [
  ["", "Predeterminado"],
  ["receive", "Fichas"],
  ["notify", "Carta + ficha"],
  ["mention", "Carta volteada"],
  ["react", "Ficha girando"],
  ["join", "Barajada"],
  ["ring", "All-in"],
  ["rec", "Campanita del crupier"],
  ...TONES,
  ["none", "Ninguno"],
];

// sonidos propios del usuario (archivo de audio guardado en este dispositivo)
function customDb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open("sc-sounds", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("s");
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
export async function saveCustomSound(file: File, maxMb = 1): Promise<string> {
  if (file.size > maxMb * 1024 * 1024) throw new Error(`El sonido pesa demasiado (máx. ${maxMb} MB)`);
  if (!/^audio\//.test(file.type)) throw new Error("Elige un archivo de audio (mp3, ogg, wav…)");
  const id = `custom:${Date.now().toString(36)}`;
  const db = await customDb();
  await new Promise((res, rej) => {
    const t = db.transaction("s", "readwrite");
    t.objectStore("s").put({ name: file.name, blob: file }, id);
    t.oncomplete = res;
    t.onerror = () => rej(t.error);
  });
  return id;
}
const decoded = new Map<string, AudioBuffer>();
async function customBuffer(id: string): Promise<AudioBuffer | null> {
  if (decoded.has(id)) return decoded.get(id)!;
  const db = await customDb();
  const rec = await new Promise<{ blob: Blob } | undefined>((res) => {
    const g = db.transaction("s").objectStore("s").get(id);
    g.onsuccess = () => res(g.result);
    g.onerror = () => res(undefined);
  });
  const c = ac();
  if (!rec || !c) return null;
  const buf = await c.decodeAudioData(await rec.blob.arrayBuffer()).catch(() => null);
  if (buf) decoded.set(id, buf);
  return buf;
}

/** Sonido de un chat concreto ("" = el normal). */
export async function playChatSound(choice: string | undefined, fallback: Sfx, force = false) {
  if (choice === "none") return;
  if (!choice) return playSfx(fallback, force);
  const p = soundPrefs();
  if (choice.startsWith("tone:")) {
    if (!p.on || p.volume <= 0 || (dnd && !force)) return;
    const c = ac();
    if (!c || !master) return;
    master.gain.value = p.volume;
    return playTone(choice.slice(5), c.currentTime + 0.01);
  }
  if (!choice.startsWith("custom:")) return playSfx(choice as Sfx, force);
  if (!p.on || (dnd && !force)) return;
  const buf = await customBuffer(choice);
  const c = ac();
  if (!buf || !c || !master) return playSfx(fallback, force);
  master.gain.value = p.volume;
  const s = c.createBufferSource();
  s.buffer = buf;
  s.connect(master);
  s.start();
  s.stop(c.currentTime + Math.min(buf.duration, 4));
}

/** Sonido de un mensaje según el chat y su tipo: lo del chat > mención > grupo > mensajes. */
export function messageChoice(chatChoice: string | undefined, mentioned: boolean, group: boolean): string | undefined {
  if (chatChoice) return chatChoice;
  const p = soundPrefs();
  if (mentioned && p.mention) return p.mention;
  if (group && p.group) return p.group;
  return p.msg || undefined;
}

/** Tono de llamada en bucle (paquete, tono o archivo propio). Devuelve la función para pararlo. */
export function loopChoice(choice: string | undefined, fallback: Sfx, ms: number, force = true): () => void {
  if (choice === "none") return () => {};
  if (!choice || (!choice.startsWith("custom:") && !choice.startsWith("tone:"))) return loopSfx((choice as Sfx) || fallback, ms, force);
  if (choice.startsWith("tone:")) {
    void playChatSound(choice, fallback, force);
    const id = window.setInterval(() => void playChatSound(choice, fallback, force), ms);
    return () => window.clearInterval(id);
  }
  // archivo propio: suena entero y se repite
  let src: AudioBufferSourceNode | null = null;
  let stopped = false;
  const p = soundPrefs();
  if (!p.on || (dnd && !force)) return () => {};
  void customBuffer(choice).then((buf) => {
    const c = ac();
    if (stopped || !c || !master) return;
    if (!buf) {
      stopped = true;
      fallbackStop = loopSfx(fallback, ms, force);
      return;
    }
    master.gain.value = p.volume;
    src = c.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.connect(master);
    src.start();
  });
  let fallbackStop: (() => void) | null = null;
  return () => {
    stopped = true;
    try {
      src?.stop();
    } catch {
      /* */
    }
    fallbackStop?.();
  };
}

// ---------------- mis sonidos (biblioteca de este dispositivo) ----------------
export async function listCustomSounds(): Promise<{ id: string; name: string }[]> {
  const db = await customDb();
  return new Promise((res) => {
    const out: { id: string; name: string }[] = [];
    const cur = db.transaction("s").objectStore("s").openCursor();
    cur.onsuccess = () => {
      const c = cur.result;
      if (!c) return res(out.sort((a, b) => (a.id < b.id ? 1 : -1)));
      out.push({ id: String(c.key), name: (c.value as { name: string }).name });
      c.continue();
    };
    cur.onerror = () => res(out);
  });
}
export async function deleteCustomSound(id: string) {
  const db = await customDb();
  decoded.delete(id);
  await new Promise((res) => {
    const t = db.transaction("s", "readwrite");
    t.objectStore("s").delete(id);
    t.oncomplete = res;
    t.onerror = res;
  });
}

// tonos de llamada por chat (los pone store.ts al cambiar las preferencias)
let rings: Record<string, string> = {};
export function setChatRings(chat: Record<string, { ring?: string }> | undefined) {
  rings = Object.fromEntries(Object.entries(chat || {}).flatMap(([k, v]) => (v?.ring ? [[k, v.ring]] : [])));
}
export const chatRing = (room: string) => rings[room];
