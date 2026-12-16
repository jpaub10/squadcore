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
  volume: number; // 0..1
  /** sonidos de mensajes del chat abierto */
  chat: boolean;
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

/** Repite un sonido cada `ms` (timbres). Devuelve la función para pararlo. */
export function loopSfx(s: Sfx, ms: number, force = true): () => void {
  playSfx(s, force);
  const id = window.setInterval(() => {
    lastAt[s] = 0;
    playSfx(s, force);
  }, ms);
  return () => window.clearInterval(id);
}
