// 🔊 Llamadas de voz, video y pantalla compartida (estilo Discord) — 100% P2P y sin servidores de pago.
//
// Arquitectura (malla WebRTC): cada participante tiene una conexión directa con cada otro. El
// servidor solo lleva la lista de quién está en la llamada (voice_state) y reenvía SDP/ICE. El
// audio/video viaja cifrado (DTLS-SRTP) de dispositivo a dispositivo.
//
// Estabilidad:
// - 4 transceptores fijos por conexión (micrófono, cámara, pantalla, audio de pantalla): activar o
//   desactivar cámara/pantalla es un replaceTrack, sin renegociar.
// - Solo un lado (el de vid mayor) ofrece → sin colisiones de oferta. Reinicio de ICE automático si
//   la red cambia (wifi ↔ datos) o la conexión se cae; si no se recupera, se rehace.
// - El puesto en la llamada sobrevive a cortes breves del WebSocket (el servidor lo guarda 20 s y
//   la media P2P sigue fluyendo mientras tanto).
//
// Optimizado para jugar:
// - Opus mono con FEC + DTX (casi 0 kbps en silencio); prioridad alta de red para la voz.
// - Pantalla en H.264 (codificación por hardware → menos CPU robada al juego), preset "juego" con
//   prioridad a los FPS; solo se envía a quien pulsa "Ver stream" (como Discord).
// - Detector de voz ligero (cada 120 ms; 400 ms con la app en segundo plano).
// - Pulsar para hablar y atajos globales (escritorio): funcionan con el juego en primer plano.
import { api } from "./api";
import { chatRing, loopChoice, loopSfx, playSfx, soundPrefs } from "./sounds";
import { socket } from "./ws";

// ---------------- tipos y estado ----------------

export interface VMember {
  vid: string;
  user_id: string;
  conn: string;
  muted: boolean;
  deaf: boolean;
  video: boolean;
  screen: boolean;
  /** está grabando la llamada */
  rec?: boolean;
  since: number;
  away: boolean;
}

export interface Quality {
  rtt: number; // ms
  loss: number; // % pérdida de audio recibido
  state: RTCPeerConnectionState | "new";
}

export interface PeerView {
  vid: string;
  user_id: string;
  cam: MediaStream | null;
  screen: MediaStream | null;
  watching: boolean; // yo veo su pantalla
  quality: Quality;
}

export type ScreenPreset = "hd720" | "fhd30" | "fhd60" | "game" | "game1440" | "smooth720" | "text";
export const SCREEN_PRESETS: Record<ScreenPreset, { label: string; hint: string; w: number; h: number; fps: number; kbps: number; motion: boolean; content?: "detail" | "text" | "motion" }> = {
  // nítidos (contentHint "detail" + mantener resolución): lo que se recomienda para ver texto / interfaces
  hd720: { label: "720p 30 FPS", hint: "Nítido y ligero. Para conexiones normales.", w: 1280, h: 720, fps: 30, kbps: 2500, motion: false, content: "detail" },
  fhd30: { label: "1080p 30 FPS", hint: "Recomendado: texto y pantallas legibles.", w: 1920, h: 1080, fps: 30, kbps: 4000, motion: false, content: "detail" },
  fhd60: { label: "1080p 60 FPS", hint: "Nítido y fluido. Necesita buena subida (≈ 6 Mbps por espectador).", w: 1920, h: 1080, fps: 60, kbps: 6000, motion: false, content: "detail" },
  game: { label: "Juego fluido · 1080p 60 FPS", hint: "Prioriza los FPS. Ideal para mostrar partidas.", w: 1920, h: 1080, fps: 60, kbps: 8000, motion: true },
  game1440: { label: "Máxima calidad · 1440p 60 FPS", hint: "Necesita buena subida (≈ 12 Mbps por espectador).", w: 2560, h: 1440, fps: 60, kbps: 12000, motion: true },
  smooth720: { label: "Ligero · 720p 60 FPS", hint: "Para conexiones lentas o PCs modestos.", w: 1280, h: 720, fps: 60, kbps: 3500, motion: true },
  text: { label: "Texto nítido · 1080p 30 FPS", hint: "Código, documentos: prioriza la nitidez.", w: 1920, h: 1080, fps: 30, kbps: 5000, motion: false, content: "text" },
};
/** Presets del selector rápido (antes y durante la transmisión). */
export const QUICK_SCREEN_PRESETS: ScreenPreset[] = ["hd720", "fhd30", "fhd60"];
/** Preset válido aunque en localStorage quede uno viejo o desconocido. */
export const screenPresetOf = (k?: string) => SCREEN_PRESETS[(k && k in SCREEN_PRESETS ? k : "fhd30") as ScreenPreset];
/** contentHint del track de pantalla: "detail"/"text" = el encoder prioriza nitidez. */
const screenHint = (pr: (typeof SCREEN_PRESETS)[ScreenPreset]) => pr.content || (pr.motion ? "motion" : "detail");

export interface VoiceSettings {
  input: string; // deviceId
  output: string;
  camera: string;
  noiseSuppression: boolean;
  echoCancellation: boolean;
  autoGain: boolean;
  mode: "voice" | "ptt";
  pttKey: string; // KeyboardEvent.code o "Mouse3"/"Mouse4"
  pttRelease: number; // ms de cola al soltar
  globalKeys: boolean; // atajos globales (escritorio)
  volumes: Record<string, number>; // user_id → 0..1
  screenPreset: ScreenPreset;
  screenAudio: boolean;
  // ---- avanzado (perfiles de llamada) ----
  /** ganancia del micrófono 0..3 (1 = tal cual) */
  micGain: number;
  /** puerta de ruido en dB (-100 = apagada): por debajo, el micro se corta */
  gateDb: number;
  /** filtro de graves (corta zumbidos / golpes de escritorio < 90 Hz) */
  highpass: boolean;
  /** compresor: iguala voz fuerte y suave */
  compressor: boolean;
  /** bitrate de voz (kbps) */
  voiceKbps: number;
  /** corrección de pérdidas (Opus FEC) */
  fec: boolean;
  /** no enviar silencio (Opus DTX): ahorra datos */
  dtx: boolean;
  /** sensibilidad del indicador "hablando" (nivel 0..0.1) */
  vadLevel: number;
  /** volumen general de lo que escuchas 0..2 */
  outVolume: number;
  camHeight: number;
  camFps: number;
  /** 0 = automático */
  camKbps: number;
  codec: "auto" | "h264" | "vp8" | "vp9" | "av1";
  degradation: "balanced" | "maintain-framerate" | "maintain-resolution";
  mirror: boolean;
  /** perfil activo (nombre) */
  profile: string;
  /** realce suave de presencia vocal (2–4 kHz) en el micrófono */
  presence: boolean;
  /** limitador de picos del micrófono (gritos, golpes) */
  peakLimit: boolean;
  /** 🎧/🔊 procesado de lo que escuchas: auto (detecta), audífonos, altavoz u off (sin procesar) */
  outMode: "auto" | "headphones" | "speaker" | "off";
}

export type CallProfile = { name: string; builtin?: boolean; s: Partial<VoiceSettings> };
export const PROFILE_KEYS = ["noiseSuppression", "echoCancellation", "autoGain", "micGain", "gateDb", "highpass", "compressor", "voiceKbps", "fec", "dtx", "vadLevel", "camHeight", "camFps", "camKbps", "codec", "degradation", "screenPreset"] as const;
export const BUILTIN_PROFILES: CallProfile[] = [
  { name: "Equilibrado", builtin: true, s: { noiseSuppression: true, echoCancellation: true, autoGain: true, micGain: 1, gateDb: -100, highpass: true, compressor: false, voiceKbps: 64, fec: true, dtx: true, camHeight: 720, camFps: 30, camKbps: 0, codec: "auto", degradation: "balanced" } },
  { name: "Gaming (mínima CPU)", builtin: true, s: { noiseSuppression: true, echoCancellation: true, autoGain: true, micGain: 1, gateDb: -55, highpass: true, compressor: false, voiceKbps: 48, fec: true, dtx: true, camHeight: 480, camFps: 24, camKbps: 600, codec: "h264", degradation: "maintain-framerate", screenPreset: "game" } },
  { name: "Alta fidelidad (podcast / música)", builtin: true, s: { noiseSuppression: false, echoCancellation: false, autoGain: false, micGain: 1, gateDb: -100, highpass: false, compressor: true, voiceKbps: 128, fec: false, dtx: false, camHeight: 1080, camFps: 30, camKbps: 2500, codec: "vp9", degradation: "maintain-resolution" } },
  { name: "Conexión mala / datos móviles", builtin: true, s: { noiseSuppression: true, echoCancellation: true, autoGain: true, micGain: 1, gateDb: -50, highpass: true, compressor: false, voiceKbps: 24, fec: true, dtx: true, camHeight: 360, camFps: 15, camKbps: 300, codec: "vp8", degradation: "maintain-framerate", screenPreset: "smooth720" } },
  { name: "Lugar ruidoso", builtin: true, s: { noiseSuppression: true, echoCancellation: true, autoGain: true, micGain: 1.2, gateDb: -42, highpass: true, compressor: true, voiceKbps: 48, fec: true, dtx: true } },
];

const DEFAULTS: VoiceSettings = {
  input: "",
  output: "",
  camera: "",
  noiseSuppression: true,
  echoCancellation: true,
  autoGain: true,
  mode: "voice",
  pttKey: "KeyV",
  pttRelease: 200,
  globalKeys: true,
  volumes: {},
  screenPreset: "fhd30",
  screenAudio: true,
  micGain: 1,
  gateDb: -100,
  highpass: true,
  compressor: false,
  voiceKbps: 64,
  fec: true,
  dtx: true,
  vadLevel: 0.018,
  outVolume: 1,
  camHeight: 720,
  camFps: 30,
  camKbps: 0,
  codec: "auto",
  degradation: "balanced",
  mirror: true,
  profile: "Equilibrado",
  presence: true,
  peakLimit: true,
  outMode: "auto",
};

export interface VState {
  rooms: Record<string, VMember[]>;
  current: string | null;
  joining: boolean;
  muted: boolean;
  deaf: boolean;
  video: boolean;
  screen: boolean;
  pttDown: boolean;
  /** yo estoy grabando */
  rec: boolean;
  speaking: Record<string, boolean>; // vid → hablando (incluye el mío)
  peers: Record<string, PeerView>;
  localCam: MediaStream | null;
  localScreen: MediaStream | null;
  ringing: { room: string; from: string; video: boolean } | null;
  outgoing: string | null; // sala a la que estoy llamando (DM sin respuesta aún)
  error: string;
  settings: VoiceSettings;
  noMic: boolean;
  /** salida detectada (por el nombre del dispositivo) para el modo automático */
  outDetected: "headphones" | "speaker";
}

function loadSettings(): VoiceSettings {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem("sc_voice") || "{}") };
  } catch {
    return { ...DEFAULTS };
  }
}

let state: VState = {
  rooms: {},
  current: null,
  joining: false,
  muted: false,
  deaf: false,
  video: false,
  screen: false,
  pttDown: false,
  rec: false,
  speaking: {},
  peers: {},
  localCam: null,
  localScreen: null,
  ringing: null,
  outgoing: null,
  error: "",
  settings: loadSettings(),
  noMic: false,
  outDetected: "speaker",
};
const subs = new Set<() => void>();
function set(patch: Partial<VState>) {
  state = { ...state, ...patch };
  subs.forEach((f) => f());
}
export function voiceState() {
  return state;
}
export function subscribeVoice(f: () => void) {
  subs.add(f);
  return () => void subs.delete(f);
}

export const myVid = (() => {
  const a = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
})();
let myUser = "";

// ---------------- servidores ICE ----------------

let icePromise: Promise<RTCIceServer[]> | null = null;
const DEFAULT_ICE: RTCIceServer[] = [{ urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] }, { urls: "stun:stun.cloudflare.com:3478" }];
export function iceServers(): Promise<RTCIceServer[]> {
  return (icePromise ??= api<{ ice: RTCIceServer[] }>("/api/rtc/config")
    .then((r) => (Array.isArray(r.ice) && r.ice.length ? r.ice : DEFAULT_ICE))
    .catch(() => {
      icePromise = null;
      return DEFAULT_ICE;
    }));
}

// ---------------- medios locales ----------------

let mic: MediaStream | null = null;
let ctx: AudioContext | null = null;

function audioConstraints(): MediaTrackConstraints {
  const s = state.settings;
  return {
    deviceId: s.input ? { exact: s.input } : undefined,
    // con altavoz la cancelación de eco va siempre activa (si no, los demás se oyen a sí mismos)
    echoCancellation: s.echoCancellation || outputKind() === "speaker",
    noiseSuppression: s.noiseSuppression,
    autoGainControl: s.autoGain,
    channelCount: 1,
    sampleRate: 48000,
  };
}

let rawMic: MediaStream | null = null;
let chain: { stop(): void } | null = null;

/** Cadena de procesado del micro (solo si hace falta): filtro de graves → ganancia → compresor → puerta de ruido. */
function processMic(raw: MediaStream): MediaStream {
  const s = state.settings;
  chain?.stop();
  chain = null;
  rawMic = raw;
  if (!ctx || (s.micGain === 1 && s.gateDb <= -100 && !s.highpass && !s.compressor && !s.presence && !s.peakLimit)) return raw;
  try {
    const src = ctx.createMediaStreamSource(raw);
    let node: AudioNode = src;
    if (s.highpass) {
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = 90;
      hp.Q.value = 0.7;
      node = node.connect(hp);
    }
    if (s.presence) {
      // realce de presencia: la voz se entiende mejor sin subir el volumen (más con altavoz)
      const pk = ctx.createBiquadFilter();
      pk.type = "peaking";
      pk.frequency.value = 3000;
      pk.Q.value = 0.9;
      pk.gain.value = outputKind() === "speaker" ? 4.5 : 2.5;
      node = node.connect(pk);
    }
    const gain = ctx.createGain();
    gain.gain.value = s.micGain;
    node = node.connect(gain);
    if (s.compressor) {
      const c = ctx.createDynamicsCompressor();
      c.threshold.value = -24;
      c.knee.value = 12;
      c.ratio.value = 4;
      c.attack.value = 0.004;
      c.release.value = 0.2;
      const makeup = ctx.createGain();
      makeup.gain.value = 1.6;
      node = node.connect(c).connect(makeup);
    }
    if (s.peakLimit) {
      // limitador: recorta solo los picos muy fuertes (gritos, golpes al micro)
      const lim = ctx.createDynamicsCompressor();
      lim.threshold.value = -8;
      lim.knee.value = 4;
      lim.ratio.value = 14;
      lim.attack.value = 0.002;
      lim.release.value = 0.15;
      node = node.connect(lim);
    }
    const gate = ctx.createGain();
    node.connect(gate);
    const dest = ctx.createMediaStreamDestination();
    gate.connect(dest);
    let timer = 0;
    if (s.gateDb > -100) {
      const an = ctx.createAnalyser();
      an.fftSize = 512;
      node.connect(an);
      const buf = new Float32Array(an.fftSize);
      let openUntil = 0;
      const c = ctx;
      timer = window.setInterval(() => {
        an.getFloatTimeDomainData(buf);
        let sum = 0;
        for (const v of buf) sum += v * v;
        const db = 20 * Math.log10(Math.sqrt(sum / buf.length) + 1e-9);
        const now = performance.now();
        if (db > s.gateDb) openUntil = now + 280;
        const target = openUntil > now ? 1 : 0;
        if (gate.gain.value !== target) gate.gain.setTargetAtTime(target, c.currentTime, target ? 0.004 : 0.05);
      }, 15);
    }
    chain = {
      stop: () => {
        window.clearInterval(timer);
        try {
          src.disconnect();
          gate.disconnect();
        } catch {
          /* */
        }
      },
    };
    const out = dest.stream;
    out.getAudioTracks()[0]!.contentHint = "speech";
    return out;
  } catch {
    return raw;
  }
}

async function openMic(): Promise<MediaStream | null> {
  const raw = await openRawMic();
  return raw ? processMic(raw) : null;
}
function stopMic() {
  chain?.stop();
  chain = null;
  rawMic?.getTracks().forEach((t) => t.stop());
  rawMic = null;
  mic?.getTracks().forEach((t) => t.stop());
  mic = null;
}
async function openRawMic(): Promise<MediaStream | null> {
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: audioConstraints(), video: false });
  } catch (e) {
    if (state.settings.input) {
      // el micrófono elegido ya no existe: probar con el predeterminado
      try {
        return await navigator.mediaDevices.getUserMedia({ audio: { ...audioConstraints(), deviceId: undefined } });
      } catch {
        /* sin micrófono */
      }
    }
    set({ error: micError(e) });
    return null;
  }
}

function micError(e: unknown): string {
  const n = (e as DOMException)?.name;
  if (n === "NotAllowedError") return "Permiso de micrófono denegado: actívalo en los ajustes del navegador o del sistema. Entraste solo para escuchar.";
  if (n === "NotFoundError") return "No se encontró ningún micrófono. Entraste solo para escuchar.";
  return "No se pudo abrir el micrófono. Entraste solo para escuchar.";
}

/** ¿Debe salir mi voz ahora? (silenciado, ensordecido o pulsar-para-hablar sin pulsar) */
function micLive() {
  if (state.muted || state.deaf) return false;
  if (state.settings.mode === "ptt") return state.pttDown;
  return true;
}
function applyMicGate() {
  const t = mic?.getAudioTracks()[0];
  if (t) t.enabled = micLive();
}

// ---------------- 🎧/🔊 salida: cuidado de oídos y claridad ----------------

const HEADPHONE_RE = /head|auric|aud[ií]fon|earphone|earbud|buds|airpods|headset|casco|bluetooth|hands-?free|manos libres|\bbt\b/i;

/** Tipo de salida efectivo (modo elegido o detectado). */
export function outputKind(): "headphones" | "speaker" {
  const m = state.settings.outMode;
  return m === "headphones" || m === "speaker" ? m : state.outDetected;
}

/** Detecta audífonos por el nombre del dispositivo de salida (si el navegador lo expone). */
export async function detectOutput() {
  try {
    const devs = await navigator.mediaDevices.enumerateDevices();
    const outs = devs.filter((d) => d.kind === "audiooutput");
    const chosen = outs.find((d) => d.deviceId === (state.settings.output || "default")) || outs[0];
    // sin salidas listadas (Firefox/Safari): se mira el micrófono (unos audífonos con micro suelen aparecer ahí)
    const label = chosen?.label || devs.find((d) => d.kind === "audioinput" && (d.deviceId === state.settings.input || d.deviceId === "default"))?.label || "";
    const kind = HEADPHONE_RE.test(label) ? "headphones" : "speaker";
    if (kind !== state.outDetected) {
      set({ outDetected: kind });
      if (state.settings.outMode === "auto") onOutputKindChanged();
    }
  } catch {
    /* sin permiso para listar */
  }
}
function onOutputKindChanged() {
  master = null;
  Object.values(peers).forEach((p) => p.applyOutput());
  if (state.current) void reopenMic();
}
let devWatch = false;
function watchDevices() {
  if (devWatch || !navigator.mediaDevices?.addEventListener) return;
  devWatch = true;
  navigator.mediaDevices.addEventListener("devicechange", () => void detectOutput());
}

/** Cadena común de salida: audífonos = limitador + techo de volumen; altavoz = claridad vocal. */
let master: { input: GainNode; kind: string; sink: string } | null = null;
function outputGraph(): GainNode | null {
  if (state.settings.outMode === "off" || !ctx) return null;
  const kind = outputKind();
  const sink = state.settings.output;
  // ¿salida elegida a mano y el contexto de audio no puede enviarla ahí? → camino clásico
  if (sink && !(ctx as any).setSinkId) return null;
  if (master && master.kind === kind && master.sink === sink) return master.input;
  try {
    master?.input.disconnect();
  } catch {
    /* */
  }
  const input = ctx.createGain();
  let node: AudioNode = input;
  if (kind === "headphones") {
    // protección auditiva: normaliza fuerte y nunca supera el techo
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -24;
    comp.knee.value = 10;
    comp.ratio.value = 6;
    comp.attack.value = 0.003;
    comp.release.value = 0.25;
    const lim = ctx.createDynamicsCompressor();
    lim.threshold.value = -6;
    lim.knee.value = 0;
    lim.ratio.value = 20;
    lim.attack.value = 0.001;
    lim.release.value = 0.1;
    const ceil = ctx.createGain();
    ceil.gain.value = 0.85;
    node = node.connect(comp).connect(ceil).connect(lim);
  } else {
    // altavoz: menos graves retumbando y más claridad de voz
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 110;
    const pk = ctx.createBiquadFilter();
    pk.type = "peaking";
    pk.frequency.value = 2500;
    pk.Q.value = 0.8;
    pk.gain.value = 3;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -20;
    comp.ratio.value = 3;
    comp.knee.value = 12;
    node = node.connect(hp).connect(pk).connect(comp);
  }
  node.connect(ctx.destination);
  if ((ctx as any).setSinkId) void (ctx as any).setSinkId(sink || "").catch(() => {});
  master = { input, kind, sink };
  return input;
}

// ---------------- conexiones (malla) ----------------

const MID = { mic: 0, cam: 1, screen: 2, sAudio: 3 } as const;

class Peer {
  pc!: RTCPeerConnection;
  vid: string;
  user: string;
  conn: string;
  initiator: boolean;
  tx: RTCRtpTransceiver[] = [];
  pendingIce: RTCIceCandidateInit[] = [];
  remoteReady = false;
  audio = new Audio();
  sAudio = new Audio();
  micStream: MediaStream | null = null;
  analyser: AnalyserNode | null = null;
  theyWatch = false; // quiere ver mi pantalla
  restarts = 0;
  discTimer = 0;
  closed = false;
  lastLost = 0;
  lastRecv = 0;
  /** generación de la conexión: si el ofertante la rehace, el otro lado también */
  gen = "";
  ready: Promise<void> = Promise.resolve();

  constructor(m: VMember) {
    this.vid = m.vid;
    this.user = m.user_id;
    this.conn = m.conn;
    this.initiator = myVid > m.vid;
    if (this.initiator) this.gen = Math.random().toString(36).slice(2, 10);
    this.audio.autoplay = true;
    this.sAudio.autoplay = true;
  }

  async start() {
    const ice = await iceServers();
    if (this.closed) return;
    this.pc = new RTCPeerConnection({ iceServers: ice, bundlePolicy: "max-bundle", rtcpMuxPolicy: "require" });
    this.pc.onicecandidate = (e) => this.signal({ c: e.candidate?.toJSON() ?? null });
    this.pc.ontrack = (e) => this.onTrack(e);
    this.pc.onconnectionstatechange = () => this.onState();
    if (this.initiator) {
      for (const kind of ["audio", "video", "video", "audio"] as const) this.tx.push(this.pc.addTransceiver(kind, { direction: "sendrecv" }));
      this.prefs();
      await this.attachLocal();
      await this.offer();
    }
  }

  signal(data: Record<string, unknown>) {
    if (!state.current) return;
    socket.send({ type: "rtc", room: state.current, to: this.user, to_conn: this.conn, data: { k: "vc", vid: myVid, to: this.vid, gen: this.gen, ...data } });
  }

  /** H.264 primero en video (codificación por hardware); VP8/VP9 como respaldo. */
  prefs() {
    const caps = RTCRtpReceiver.getCapabilities?.("video");
    if (!caps) return;
    const want = state.settings.codec;
    const rank = (c: RTCRtpCodec) => {
      const m = c.mimeType.toLowerCase();
      if (want !== "auto" && m === `video/${want}`) return -1;
      if (m === "video/h264") return /packetization-mode=1/.test(c.sdpFmtpLine || "") ? (/profile-level-id=42e01f/.test(c.sdpFmtpLine || "") ? 0 : 1) : 2;
      if (m === "video/vp8") return 3;
      if (m === "video/vp9") return 4;
      if (m === "video/av1") return 5;
      return 6; // rtx/red/ulpfec al final, pero presentes
    };
    const sorted = [...caps.codecs].sort((a, b) => rank(a) - rank(b));
    // pantalla nítida (texto / interfaces): VP9 → H.264 → AV1 → VP8 (VP9 conserva mejor el texto
    // con el mismo bitrate); en los presets de juego (motion) se mantiene H.264 por hardware.
    const crisp = !screenPresetOf(state.settings.screenPreset).motion && want === "auto";
    const rankScreen = (c: RTCRtpCodec) => {
      const m = c.mimeType.toLowerCase();
      if (m === "video/vp9") return 0;
      if (m === "video/h264") return 1 + rank(c) / 10;
      if (m === "video/av1") return 2;
      if (m === "video/vp8") return 3;
      return 6;
    };
    const sortedScreen = crisp ? [...caps.codecs].sort((a, b) => rankScreen(a) - rankScreen(b)) : sorted;
    for (const i of [MID.cam, MID.screen]) {
      try {
        this.tx[i]?.setCodecPreferences(i === MID.screen ? sortedScreen : sorted);
      } catch {
        /* navegador sin soporte */
      }
    }
  }

  async attachLocal() {
    const [m, c] = this.tx;
    await m?.sender.replaceTrack(mic?.getAudioTracks()[0] ?? null);
    await c?.sender.replaceTrack(state.localCam?.getVideoTracks()[0] ?? null);
    await this.syncScreen();
    this.tune();
  }

  /** Mi pantalla solo va a quien la está viendo. */
  async syncScreen() {
    const s = this.tx[MID.screen];
    const sa = this.tx[MID.sAudio];
    const on = this.theyWatch && !!state.localScreen;
    await s?.sender.replaceTrack(on ? state.localScreen!.getVideoTracks()[0] ?? null : null);
    await sa?.sender.replaceTrack(on ? state.localScreen!.getAudioTracks()[0] ?? null : null);
    this.tune();
  }

  /** Bitrates y prioridades: la voz nunca se corta por culpa del video. */
  tune() {
    const set = async (t: RTCRtpTransceiver | undefined, f: (e: RTCRtpEncodingParameters) => void, deg?: string) => {
      if (!t) return;
      const p = t.sender.getParameters();
      if (!p.encodings?.length) return;
      f(p.encodings[0]!);
      if (deg) (p as any).degradationPreference = deg;
      await t.sender.setParameters(p).catch(() => {});
    };
    const n = Math.max(1, Object.keys(peers).length);
    const vs = state.settings;
    void set(this.tx[MID.mic], (e) => {
      e.maxBitrate = (vs.voiceKbps || 64) * 1000;
      e.priority = "high";
      e.networkPriority = "high";
    });
    void set(
      this.tx[MID.cam],
      (e) => {
        const auto = n <= 2 ? 1_500_000 : n <= 4 ? 900_000 : 500_000;
        e.maxBitrate = vs.camKbps ? Math.min(vs.camKbps * 1000, n <= 2 ? 1e9 : auto * 2) : auto;
        e.maxFramerate = vs.camFps || 30;
        e.scaleResolutionDownBy = n <= 2 ? 1 : n <= 4 ? 1.5 : 2;
        e.priority = "low";
        e.networkPriority = "low";
      },
      vs.degradation,
    );
    const pr = screenPresetOf(state.settings.screenPreset);
    void set(
      this.tx[MID.screen],
      (e) => {
        e.maxBitrate = pr.kbps * 1000;
        e.maxFramerate = pr.fps;
        e.scaleResolutionDownBy = 1;
        e.priority = "medium";
        e.networkPriority = "medium";
      },
      pr.motion ? "maintain-framerate" : "maintain-resolution",
    );
    void set(this.tx[MID.sAudio], (e) => {
      e.maxBitrate = 128_000;
    });
  }

  async offer(iceRestart = false) {
    if (this.closed) return;
    const o = await this.pc.createOffer({ iceRestart });
    const sdp = mungeOpus(o.sdp || "");
    await this.pc.setLocalDescription({ type: "offer", sdp });
    this.signal({ type: "offer", sdp });
  }

  async onSignal(d: any) {
    await this.ready;
    if (this.closed || !this.pc) return;
    if (d.type === "offer") {
      if (!this.gen) this.gen = String(d.gen || "");
      await this.pc.setRemoteDescription({ type: "offer", sdp: d.sdp });
      if (!this.tx.length) {
        // contestador: mismos 4 transceptores, en orden de mid
        this.tx = [...this.pc.getTransceivers()].sort((a, b) => Number(a.mid) - Number(b.mid));
        for (const t of this.tx) t.direction = "sendrecv";
        this.prefs();
        await this.attachLocal();
      }
      const a = await this.pc.createAnswer();
      const sdp = mungeOpus(a.sdp || "");
      await this.pc.setLocalDescription({ type: "answer", sdp });
      this.signal({ type: "answer", sdp });
      this.flushIce();
    } else if (d.type === "answer") {
      await this.pc.setRemoteDescription({ type: "answer", sdp: d.sdp }).catch(() => {});
      this.flushIce();
      this.tune();
    } else if ("c" in d) {
      if (!this.remoteReady && !this.pc.remoteDescription) this.pendingIce.push(d.c);
      else await this.pc.addIceCandidate(d.c ?? null).catch(() => {});
    } else if (d.watch !== undefined) {
      this.theyWatch = !!d.watch;
      await this.syncScreen();
    } else if (d.restart && this.initiator) {
      void this.restart();
    }
  }

  flushIce() {
    this.remoteReady = true;
    for (const c of this.pendingIce.splice(0)) void this.pc.addIceCandidate(c).catch(() => {});
  }

  onTrack(e: RTCTrackEvent) {
    const mid = this.tx.length ? this.tx.indexOf(e.transceiver) : Number(e.transceiver.mid);
    const stream = new MediaStream([e.track]);
    if (mid === MID.mic) {
      this.micStream = stream;
      this.audio.srcObject = stream;
      this.applyOutput();
      void this.audio.play().catch(() => {});
      this.analyser = analyserFor(stream);
    } else if (mid === MID.sAudio) {
      this.sAudio.srcObject = stream;
      this.applyOutput();
      void this.sAudio.play().catch(() => {});
    } else if (mid === MID.cam || mid === MID.screen) {
      const key = mid === MID.cam ? "cam" : "screen";
      e.track.onunmute = () => updatePeer(this.vid, { [key]: stream } as Partial<PeerView>);
      e.track.onmute = () => updatePeer(this.vid, { [key]: null } as Partial<PeerView>);
      e.track.onended = () => updatePeer(this.vid, { [key]: null } as Partial<PeerView>);
      if (!e.track.muted) updatePeer(this.vid, { [key]: stream } as Partial<PeerView>);
    }
  }

  /** ruta por Web Audio de cada elemento (para el procesado 🎧/🔊) */
  routes = new Map<HTMLAudioElement, { stream: MediaStream; src: MediaStreamAudioSourceNode; gain: GainNode; to: GainNode }>();

  applyOutput() {
    // 🪩 voiceMix: el mezclador de la Discoteca sube/baja todas las voces (con Web Audio puede pasar de 100 %)
    const max = outputGraph() ? 1.6 : 1;
    const vol = state.deaf ? 0 : Math.min(max, (state.settings.volumes[this.user] ?? 1) * (state.settings.outVolume ?? 1) * voiceMix);
    const graph = outputGraph();
    for (const el of [this.audio, this.sAudio]) {
      const stream = el.srcObject as MediaStream | null;
      let r = this.routes.get(el);
      if (r && (!graph || r.stream !== stream || r.to !== graph)) {
        this.unroute(el);
        r = undefined;
      }
      if (graph && stream?.getAudioTracks().length && !r) {
        try {
          const src = ctx!.createMediaStreamSource(stream);
          const gain = ctx!.createGain();
          src.connect(gain).connect(graph);
          r = { stream, src, gain, to: graph };
          this.routes.set(el, r);
          void ctx!.resume().catch(() => {});
        } catch {
          r = undefined;
        }
      }
      if (r) {
        // el elemento sigue sonando en silencio (Chrome lo necesita para entregar el audio remoto)
        el.muted = true;
        r.gain.gain.value = vol;
      } else {
        el.volume = vol;
        el.muted = state.deaf;
      }
    }
    const sink = state.settings.output;
    for (const el of [this.audio, this.sAudio] as any[]) if (sink && el.setSinkId) el.setSinkId(sink).catch(() => {});
  }
  unroute(el: HTMLAudioElement) {
    const r = this.routes.get(el);
    if (!r) return;
    try {
      r.src.disconnect();
      r.gain.disconnect();
    } catch {
      /* */
    }
    this.routes.delete(el);
  }

  onState() {
    const s = this.pc.connectionState;
    updatePeer(this.vid, { quality: { ...(state.peers[this.vid]?.quality ?? { rtt: 0, loss: 0 }), state: s } });
    window.clearTimeout(this.discTimer);
    if (s === "connected") this.restarts = 0;
    else if (s === "disconnected") this.discTimer = window.setTimeout(() => this.recover(), 2500);
    else if (s === "failed") this.recover();
  }

  recover() {
    if (this.closed) return;
    if (this.initiator) void this.restart();
    else this.signal({ restart: 1 });
  }

  async restart() {
    if (this.closed) return;
    this.restarts++;
    if (this.restarts > 3) {
      // no se recupera: rehacer la conexión desde cero
      rebuildPeer(this.vid);
      return;
    }
    this.pc.restartIce?.();
    await this.offer(true).catch(() => {});
  }

  close() {
    this.closed = true;
    window.clearTimeout(this.discTimer);
    try {
      this.pc?.close();
    } catch {
      /* ya cerrada */
    }
    this.unroute(this.audio);
    this.unroute(this.sAudio);
    this.audio.srcObject = null;
    this.sAudio.srcObject = null;
  }
}

/** Opus: voz mono con FEC y DTX; audio de pantalla en estéreo y con más bitrate. */
function mungeOpus(sdp: string): string {
  const sections = sdp.split(/(?=^m=)/m);
  return sections
    .map((sec) => {
      if (!sec.startsWith("m=audio")) return sec;
      const mid = /^a=mid:(\S+)/m.exec(sec)?.[1];
      const pt = /^a=rtpmap:(\d+) opus\/48000/im.exec(sec)?.[1];
      if (!pt) return sec;
      const vs = state.settings;
      const extra =
        mid === String(MID.sAudio)
          ? "stereo=1;sprop-stereo=1;maxaveragebitrate=128000;useinbandfec=1"
          : `useinbandfec=${vs.fec ? 1 : 0};usedtx=${vs.dtx ? 1 : 0};maxaveragebitrate=${(vs.voiceKbps || 64) * 1000};stereo=0`;
      const re = new RegExp(`^a=fmtp:${pt} (.*)$`, "m");
      if (re.test(sec)) {
        return sec.replace(re, (_l, params: string) => {
          const kept = params.split(";").filter((p) => !/^(stereo|sprop-stereo|maxaveragebitrate|useinbandfec|usedtx)=/.test(p.trim()));
          return `a=fmtp:${pt} ${[...kept, extra].join(";")}`;
        });
      }
      return sec.replace(new RegExp(`^(a=rtpmap:${pt} .*)$`, "m"), `$1\r\na=fmtp:${pt} ${extra}`);
    })
    .join("");
}

const peers: Record<string, Peer> = {};

function updatePeer(vid: string, patch: Partial<PeerView>) {
  const cur = state.peers[vid];
  if (!cur) return;
  set({ peers: { ...state.peers, [vid]: { ...cur, ...patch } } });
}

function ensurePeer(m: VMember) {
  const p = peers[m.vid];
  if (p) {
    p.conn = m.conn; // se reconectó con otro WebSocket: misma conexión P2P
    return;
  }
  const np = new Peer(m);
  peers[m.vid] = np;
  np.ready = np.start().catch(() => {});
  set({
    peers: {
      ...state.peers,
      [m.vid]: { vid: m.vid, user_id: m.user_id, cam: null, screen: null, watching: false, quality: { rtt: 0, loss: 0, state: "new" } },
    },
  });
}

function dropPeer(vid: string) {
  peers[vid]?.close();
  delete peers[vid];
  const next = { ...state.peers };
  delete next[vid];
  const sp = { ...state.speaking };
  delete sp[vid];
  set({ peers: next, speaking: sp });
}

function rebuildPeer(vid: string) {
  const m = (state.current && state.rooms[state.current]?.find((x) => x.vid === vid)) || null;
  dropPeer(vid);
  if (m) ensurePeer(m);
}

function syncPeers() {
  const room = state.current;
  const list = room ? state.rooms[room] || [] : [];
  const others = list.filter((m) => m.vid !== myVid);
  for (const m of others) ensurePeer(m);
  for (const vid of Object.keys(peers)) if (!others.some((m) => m.vid === vid)) dropPeer(vid);
  for (const p of Object.values(peers)) p.tune();
}

// ---------------- detector de voz ----------------

let localAnalyser: AnalyserNode | null = null;
let vadTimer = 0;
const holdUntil: Record<string, number> = {};

function analyserFor(stream: MediaStream): AnalyserNode | null {
  if (!ctx) return null;
  try {
    const src = ctx.createMediaStreamSource(stream);
    const a = ctx.createAnalyser();
    a.fftSize = 512;
    a.smoothingTimeConstant = 0.3;
    src.connect(a);
    return a;
  } catch {
    return null;
  }
}

const buf = new Float32Array(512);
function level(a: AnalyserNode | null): number {
  if (!a) return 0;
  a.getFloatTimeDomainData(buf);
  let s = 0;
  for (let i = 0; i < buf.length; i++) s += buf[i]! * buf[i]!;
  return Math.sqrt(s / buf.length);
}

function vadTick() {
  const now = Date.now();
  const sp: Record<string, boolean> = {};
  const check = (vid: string, lv: number) => {
    if (lv > (state.settings.vadLevel || 0.018)) holdUntil[vid] = now + 350;
    sp[vid] = (holdUntil[vid] || 0) > now;
  };
  check(myVid, micLive() ? level(localAnalyser) : 0);
  for (const p of Object.values(peers)) check(p.vid, level(p.analyser));
  const changed = Object.keys(sp).some((k) => sp[k] !== state.speaking[k]) || Object.keys(state.speaking).length !== Object.keys(sp).length;
  if (changed) set({ speaking: sp });
  vadTimer = window.setTimeout(vadTick, document.visibilityState === "hidden" ? 400 : 120);
}

// ---------------- calidad (ping / pérdida) ----------------

let statsTimer = 0;
async function statsTick() {
  for (const p of Object.values(peers)) {
    if (!p.pc || p.closed) continue;
    try {
      const r = await p.pc.getStats();
      let rtt = 0;
      let lost = 0;
      let recv = 0;
      r.forEach((s: any) => {
        if (s.type === "candidate-pair" && s.nominated && s.state === "succeeded" && typeof s.currentRoundTripTime === "number") rtt = s.currentRoundTripTime * 1000;
        if (s.type === "inbound-rtp" && s.kind === "audio") {
          lost += s.packetsLost || 0;
          recv += s.packetsReceived || 0;
        }
      });
      const dl = lost - p.lastLost;
      const dr = recv - p.lastRecv;
      p.lastLost = lost;
      p.lastRecv = recv;
      const loss = dr + dl > 0 ? Math.max(0, (dl / (dr + dl)) * 100) : 0;
      updatePeer(p.vid, { quality: { rtt: Math.round(rtt), loss: Math.round(loss * 10) / 10, state: p.pc.connectionState } });
    } catch {
      /* conexión cerrándose */
    }
  }
  statsTimer = window.setTimeout(statsTick, 2000);
}

// ---------------- API pública ----------------

function sendState() {
  if (!state.current) return;
  socket.send({ type: "voice_update", vid: myVid, muted: state.muted || state.noMic, deaf: state.deaf, video: state.video, screen: state.screen, rec: state.rec });
}

/** Avisar a todos que grabo (🔴) o que dejé de grabar. */
export function setRecording(on: boolean) {
  if (state.rec === on) return;
  set({ rec: on });
  sendState();
}

/** Fuentes para la grabación: mi micro y lo que recibo de cada participante. */
export function recordingSources() {
  return {
    mic, // silenciado = pista desactivada = silencio en la grabación
    myVid,
    peers: Object.values(peers).map((p) => ({
      vid: p.vid,
      user: p.user,
      mic: p.micStream,
      screenAudio: (p.sAudio.srcObject as MediaStream | null) || null,
    })),
  };
}

let joinResolve: ((err: string) => void) | null = null;

export async function joinVoice(room: string, opts: { video?: boolean } = {}) {
  if (state.current === room) {
    if (opts.video && !state.video) void toggleCamera();
    return;
  }
  if (state.current) leaveVoice();
  set({ joining: true, error: "", ringing: state.ringing?.room === room ? null : state.ringing });
  stopRing();
  ctx ??= new AudioContext({ latencyHint: "interactive" });
  void ctx.resume().catch(() => {});
  watchDevices();
  await detectOutput();
  mic = await openMic();
  set({ noMic: !mic });
  localAnalyser = mic ? analyserFor(mic) : null;
  applyMicGate();
  const err = await new Promise<string>((res) => {
    joinResolve = res;
    socket.send({ type: "voice_join", room, vid: myVid, muted: state.muted || !mic, deaf: state.deaf, video: false, screen: false });
    window.setTimeout(() => joinResolve === res && res("El servidor no respondió. Revisa tu conexión."), 8000);
  });
  joinResolve = null;
  if (err) {
    stopLocal();
    set({ joining: false, error: err });
    return;
  }
  set({ current: room, joining: false });
  playSfx("join", true);
  syncPeers();
  window.clearTimeout(vadTimer);
  vadTick();
  window.clearTimeout(statsTimer);
  void statsTick();
  void import("./voice-keys").then((k) => k.enableVoiceKeys()).catch(() => {});
  const r = await roomKind(room);
  if (r === "dm" && (state.rooms[room]?.filter((m) => m.user_id !== myUser).length ?? 0) === 0) {
    set({ outgoing: room });
    startRing(true);
    window.setTimeout(() => state.outgoing === room && endOutgoing("No contestó"), 45_000);
  }
  if (opts.video) void toggleCamera();
}

function endOutgoing(msg?: string) {
  stopRing();
  set({ outgoing: null });
  const room = state.current;
  if (room && (state.rooms[room]?.filter((m) => m.vid !== myVid).length ?? 0) === 0) {
    leaveVoice();
    if (msg) set({ error: msg });
  }
}

async function roomKind(room: string): Promise<string> {
  const { getState } = await import("./store");
  return getState().rooms[room]?.kind || "";
}

function stopLocal() {
  stopMic();
  state.localCam?.getTracks().forEach((t) => t.stop());
  state.localScreen?.getTracks().forEach((t) => t.stop());
  localAnalyser = null;
}

export function leaveVoice() {
  if (!state.current && !state.joining) return;
  socket.send({ type: "voice_leave", vid: myVid });
  if (state.current) playSfx("leave", true);
  for (const vid of Object.keys(peers)) dropPeer(vid);
  stopLocal();
  stopRing();
  window.clearTimeout(vadTimer);
  window.clearTimeout(statsTimer);
  set({ current: null, joining: false, video: false, screen: false, rec: false, localCam: null, localScreen: null, speaking: {}, peers: {}, outgoing: null });
  void import("./voice-keys").then((k) => k.disableVoiceKeys()).catch(() => {});
}

export function toggleMute() {
  if (state.noMic) return set({ error: "No hay micrófono disponible." });
  // quitar el silencio también quita el ensordecido (como Discord)
  const muted = !state.muted;
  set({ muted, deaf: muted ? state.deaf : false });
  applyMicGate();
  Object.values(peers).forEach((p) => p.applyOutput());
  sendState();
  playSfx(muted ? "mute" : "unmute", true);
}

export function toggleDeaf() {
  const deaf = !state.deaf;
  set({ deaf, muted: deaf ? true : false });
  applyMicGate();
  Object.values(peers).forEach((p) => p.applyOutput());
  sendState();
  playSfx(deaf ? "mute" : "unmute", true);
}

/** Pulsar para hablar: llamado por voice-keys (ventana o atajo global). */
let pttRelease = 0;
export function setPtt(down: boolean) {
  if (state.settings.mode !== "ptt" || !state.current) return;
  window.clearTimeout(pttRelease);
  if (down) {
    if (!state.pttDown) set({ pttDown: true });
    applyMicGate();
  } else {
    pttRelease = window.setTimeout(() => {
      set({ pttDown: false });
      applyMicGate();
    }, state.settings.pttRelease);
  }
}

export async function toggleCamera() {
  if (!state.current) return;
  if (state.localCam) {
    state.localCam.getTracks().forEach((t) => t.stop());
    set({ localCam: null, video: false });
  } else {
    try {
      const s = await navigator.mediaDevices.getUserMedia({
        video: {
          deviceId: state.settings.camera ? { exact: state.settings.camera } : undefined,
          width: { ideal: Math.round(((state.settings.camHeight || 720) * 16) / 9) },
          height: { ideal: state.settings.camHeight || 720 },
          frameRate: { ideal: state.settings.camFps || 30, max: state.settings.camFps || 30 },
        },
      });
      const t = s.getVideoTracks()[0];
      if (t) t.contentHint = "motion";
      set({ localCam: s, video: true });
    } catch (e) {
      const n = (e as DOMException)?.name;
      return set({ error: n === "NotAllowedError" ? "Permiso de cámara denegado." : "No se pudo abrir la cámara." });
    }
  }
  for (const p of Object.values(peers)) void p.tx[MID.cam]?.sender.replaceTrack(state.localCam?.getVideoTracks()[0] ?? null);
  sendState();
}

const androidScreen = (): { start(side: number, fps: number): void; stop(): void; active(): boolean } | undefined => (window as any).SCScreen;
export const canShareScreen = () => !!androidScreen() || (!!navigator.mediaDevices?.getDisplayMedia && !/android|iphone|ipad/i.test(navigator.userAgent));

/** Android (APK): la pantalla llega como JPEG desde MediaProjection (ScScreen.kt) → canvas → pista. */
export const hasAndroidScreen = () => !!androidScreen();
export function androidScreenStream(side: number, fps: number): Promise<MediaStream> {
  const A = androidScreen()!;
  return new Promise((resolve, reject) => {
    const canvas = document.createElement("canvas");
    canvas.width = 2;
    canvas.height = 2;
    const g = canvas.getContext("2d", { alpha: false })!;
    const stream = canvas.captureStream(fps);
    const track = stream.getVideoTracks()[0]!;
    let first = true;
    let busy = false;
    const w = window as any;
    w.__scScreenFrame = (b64: string) => {
      if (busy) return; // si el anterior aún se decodifica, se salta este cuadro
      busy = true;
      const bin = atob(b64);
      const u = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      void createImageBitmap(new Blob([u], { type: "image/jpeg" }))
        .then((bmp) => {
          if (canvas.width !== bmp.width || canvas.height !== bmp.height) {
            canvas.width = bmp.width;
            canvas.height = bmp.height;
          }
          g.drawImage(bmp, 0, 0);
          bmp.close();
          (track as any).requestFrame?.();
          if (first) {
            first = false;
            resolve(stream);
          }
        })
        .catch(() => {})
        .finally(() => (busy = false));
    };
    const onEv = (e: Event) => {
      const t = (e as CustomEvent).detail?.type;
      if (t === "denied" && first) {
        window.removeEventListener("sc-screen", onEv);
        reject(Object.assign(new Error("denied"), { name: "NotAllowedError" }));
      }
      if (t === "ended") {
        window.removeEventListener("sc-screen", onEv);
        w.__scScreenFrame = null;
        track.stop();
        track.dispatchEvent(new Event("ended"));
      }
    };
    window.addEventListener("sc-screen", onEv);
    const stopNative = track.stop.bind(track);
    track.stop = () => {
      stopNative();
      if (A.active()) A.stop();
    };
    A.start(side, fps);
  });
}

export async function startScreen(preset: ScreenPreset, withAudio: boolean) {
  if (!state.current) return;
  stopScreen(false);
  const pr = screenPresetOf(preset);
  saveSettings({ screenPreset: preset, screenAudio: withAudio });
  try {
    if (androidScreen()) {
      // teléfono: lado máx. y fps según el preset (más bajos para no calentar el celular)
      const s = await androidScreenStream(Math.min(1280, Math.max(pr.w, pr.h)), Math.min(15, pr.fps));
      const v = s.getVideoTracks()[0]!;
      v.contentHint = screenHint(pr);
      v.onended = () => stopScreen();
      set({ localScreen: s, screen: true });
      for (const p of Object.values(peers)) void p.syncScreen();
      sendState();
      return;
    }
    const s = await navigator.mediaDevices.getDisplayMedia({
      video: { width: { ideal: pr.w, max: pr.w }, height: { ideal: pr.h, max: pr.h }, frameRate: { ideal: pr.fps, max: pr.fps } },
      audio: withAudio ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false } : false,
      // opciones de Chrome/Edge: ofrecer audio del sistema y no capturar la propia pestaña
      systemAudio: withAudio ? "include" : "exclude",
      selfBrowserSurface: "exclude",
      surfaceSwitching: "include",
    } as DisplayMediaStreamOptions);
    const v = s.getVideoTracks()[0];
    if (!v) return;
    v.contentHint = screenHint(pr);
    v.onended = () => stopScreen();
    set({ localScreen: s, screen: true });
    for (const p of Object.values(peers)) void p.syncScreen();
    sendState();
  } catch (e) {
    if ((e as DOMException)?.name !== "NotAllowedError") set({ error: "No se pudo compartir la pantalla." });
  }
}

/** Cambiar la calidad de la pantalla que ya se está compartiendo (sin volver a elegir ventana). */
export async function setScreenQuality(preset: ScreenPreset) {
  const prev = screenPresetOf(state.settings.screenPreset);
  const pr = screenPresetOf(preset);
  saveSettings({ screenPreset: preset });
  const v = state.localScreen?.getVideoTracks()[0];
  if (v && !androidScreen()) {
    await v.applyConstraints({ width: { ideal: pr.w, max: pr.w }, height: { ideal: pr.h, max: pr.h }, frameRate: { ideal: pr.fps, max: pr.fps } }).catch(() => {});
  }
  if (v) v.contentHint = screenHint(pr);
  for (const p of Object.values(peers)) {
    p.tune();
    // el orden de códecs solo cambia al renegociar: únicamente si pasamos de "juego" a "nítido" o al revés
    if (prev.motion !== pr.motion) {
      p.prefs();
      if (p.initiator) void p.offer();
    }
  }
}

export function stopScreen(notify = true) {
  if (!state.localScreen) return;
  state.localScreen.getTracks().forEach((t) => t.stop());
  set({ localScreen: null, screen: false });
  for (const p of Object.values(peers)) void p.syncScreen();
  if (notify) sendState();
}

/** Ver / dejar de ver la pantalla de alguien (solo se transmite a quien la ve). */
export function watchScreen(vid: string, on: boolean) {
  const p = peers[vid];
  if (!p) return;
  p.signal({ watch: on });
  updatePeer(vid, { watching: on, ...(on ? {} : { screen: null }) });
}

let voiceMix = 1;
/** 🪩 Discoteca: multiplicador de todas las voces de la llamada (0–1.6). 1 = normal. */
export function setVoiceMix(f: number) {
  const v = Math.max(0, Math.min(1.6, f));
  if (Math.abs(v - voiceMix) < 0.01) return;
  voiceMix = v;
  Object.values(peers).forEach((p) => p.applyOutput());
}
export function setUserVolume(uid: string, v: number) {
  saveSettings({ volumes: { ...state.settings.volumes, [uid]: Math.max(0, Math.min(1, v)) } });
  Object.values(peers).forEach((p) => p.applyOutput());
}

export function saveSettings(patch: Partial<VoiceSettings>) {
  const settings = { ...state.settings, ...patch };
  localStorage.setItem("sc_voice", JSON.stringify(settings));
  set({ settings });
  const audioChanged = ["input", "noiseSuppression", "echoCancellation", "autoGain", "micGain", "gateDb", "highpass", "compressor", "presence", "peakLimit", "outMode"].some((k) => k in patch);
  if ("outMode" in patch || "output" in patch) master = null;
  if ("output" in patch || "input" in patch) void detectOutput();
  if (["voiceKbps", "camKbps", "camFps", "degradation"].some((k) => k in patch)) Object.values(peers).forEach((p) => p.tune());
  if (("fec" in patch || "dtx" in patch || "codec" in patch) && state.current)
    Object.values(peers).forEach((p) => {
      if ("codec" in patch) p.prefs();
      if (p.initiator) void p.offer();
    });
  if (("camHeight" in patch || "camFps" in patch) && state.localCam) void toggleCamera().then(() => toggleCamera());
  if (audioChanged && state.current) void reopenMic();
  if ("output" in patch || "volumes" in patch || "outVolume" in patch || "outMode" in patch) Object.values(peers).forEach((p) => p.applyOutput());
  if ("mode" in patch) {
    set({ pttDown: false });
    applyMicGate();
  }
  if ("globalKeys" in patch || "pttKey" in patch || "mode" in patch) void import("./voice-keys").then((k) => {
      if (state.current) void k.enableVoiceKeys();
    });
}

async function reopenMic() {
  const raw = await openRawMic();
  if (!raw) return;
  const oldRaw = rawMic;
  const oldMic = mic;
  const n = processMic(raw);
  if (oldMic !== oldRaw) oldMic?.getTracks().forEach((t) => t.stop());
  oldRaw?.getTracks().forEach((t) => t.stop());
  mic = n;
  localAnalyser = analyserFor(n);
  applyMicGate();
  set({ noMic: false });
  for (const p of Object.values(peers)) void p.tx[MID.mic]?.sender.replaceTrack(n.getAudioTracks()[0] ?? null);
}

export function clearVoiceError() {
  set({ error: "" });
}

export function declineCall() {
  const r = state.ringing;
  if (!r) return;
  socket.send({ type: "call_decline", room: r.room });
  stopRing();
  set({ ringing: null });
}

// ---------------- sonidos (estilo póker, ver sounds.ts) ----------------

let stopRingLoop: (() => void) | null = null;
function startRing(outgoing: boolean, room?: string) {
  stopRing();
  // la llamada entrante respeta "No molestar"; el tono de "llamando…" siempre suena
  if (outgoing) stopRingLoop = loopSfx("dial", 2600, true);
  else if (document.visibilityState === "hidden" && (window as any).SCCall?.listening?.()) {
    // Android en segundo plano: ya suena el tono del sistema (notificación nativa)
  } else {
    // tono propio de ese contacto (Personalizar chat) o el general (Ajustes → Sonidos)
    const choice = (room && chatRing(room)) || soundPrefs().ring;
    stopRingLoop = loopChoice(choice, "ring", 2000, false);
  }
}
function stopRing() {
  stopRingLoop?.();
  stopRingLoop = null;
}

// ---------------- eventos del servidor ----------------

function onRoomState(room: string, members: VMember[]) {
  const prev = state.rooms[room] || [];
  const rooms = { ...state.rooms };
  if (members.length) rooms[room] = members;
  else delete rooms[room];
  set({ rooms });
  if (room === state.current) {
    // sonidos de entrada/salida
    const others = (l: VMember[]) => l.filter((m) => m.vid !== myVid);
    if (others(members).length > others(prev).length) playSfx("join", true);
    else if (others(members).length < others(prev).length) {
      playSfx("leave", true);
      // DM (como WhatsApp): si el otro cuelga, la llamada termina para los dos
      if (!others(members).length && !others(members).some((m) => m.away)) {
        void roomKind(room).then((k) => k === "dm" && state.current === room && !others(state.rooms[room] || []).length && leaveVoice());
      }
    }
    // alguien empezó a grabar: campanita (consentimiento: que todos se enteren)
    if (others(members).some((m) => m.rec && !prev.find((p) => p.vid === m.vid)?.rec)) playSfx("rec", true);
    if (state.outgoing === room && others(members).length) {
      stopRing();
      set({ outgoing: null });
    }
    syncPeers();
  }
  // me estaban llamando y ya no hay nadie
  if (state.ringing?.room === room && !members.length) {
    stopRing();
    set({ ringing: null });
  }
}

socket.on((ev: any) => {
  switch (ev.type) {
    case "hello": {
      myUser = ev.user_id || myUser;
      const snap = (ev.voice || {}) as Record<string, VMember[]>;
      set({ rooms: snap });
      // el WebSocket se reconectó en mitad de una llamada: recuperar el puesto (misma media P2P)
      if (state.current) socket.send({ type: "voice_join", room: state.current, vid: myVid, muted: state.muted || state.noMic, deaf: state.deaf, video: state.video, screen: state.screen });
      if (state.current) syncPeers();
      checkCallParam(snap);
      break;
    }
    case "voice_state":
      onRoomState(ev.room, ev.members || []);
      break;
    case "voice_joined":
      if (ev.vid === myVid) joinResolve?.("");
      break;
    case "voice_error":
      if (ev.vid === myVid) {
        if (joinResolve) joinResolve(ev.error || "No se pudo entrar a la llamada");
        else set({ error: ev.error || "Error de llamada" });
      }
      break;
    case "call_ring":
      if (state.current === ev.room) break;
      set({ ringing: { room: ev.room, from: ev.from, video: !!ev.video } });
      startRing(false, ev.room);
      window.setTimeout(() => state.ringing?.room === ev.room && (stopRing(), set({ ringing: null })), 40_000);
      break;
    case "call_ended":
      if (state.ringing?.room === ev.room) {
        stopRing();
        set({ ringing: null });
      }
      break;
    case "call_declined":
      if (state.outgoing === ev.room) endOutgoing("Rechazó la llamada");
      break;
    case "rtc": {
      const d = ev.data;
      if (!d || d.k !== "vc" || d.to !== myVid || ev.room !== state.current) break;
      let p = peers[d.vid];
      if (!p) break;
      if (!p.initiator && p.gen && d.gen && d.gen !== p.gen) {
        // el otro rehízo la conexión: rehacer la mía con su nueva oferta (y descartar restos viejos)
        if (d.type !== "offer") break;
        const m = state.rooms[state.current!]?.find((x) => x.vid === d.vid);
        if (!m) break;
        dropPeer(d.vid);
        ensurePeer(m);
        p = peers[d.vid]!;
      } else if (p.initiator && d.gen && d.gen !== p.gen) break; // respuesta a una conexión vieja
      void p.onSignal(d).catch(() => {});
      break;
    }
  }
});

/** Abierto desde la notificación de llamada (?call=1): mostrar la llamada entrante. */
function checkCallParam(snap: Record<string, VMember[]>) {
  const q = new URLSearchParams(location.search);
  const room = q.get("room");
  if (q.get("call") !== "1" || !room) return;
  history.replaceState(null, "", location.pathname);
  const m = snap[room];
  if (m?.length && state.current !== room) {
    set({ ringing: { room, from: m[0]!.user_id, video: m.some((x) => x.video) } });
    startRing(false, room);
  }
}

// salir limpio al cerrar la pestaña/app
window.addEventListener("pagehide", () => state.current && socket.send({ type: "voice_leave", vid: myVid }));

// diagnóstico (consola / pruebas automáticas): estado y estadísticas de las conexiones
(globalThis as any).__scVoice = {
  state: () => state,
  stats: async () => {
    const out: Record<string, unknown> = {};
    for (const [vid, p] of Object.entries(peers)) {
      const r = await p.pc?.getStats();
      const rows: any[] = [];
      r?.forEach((s: any) => {
        if (s.type === "outbound-rtp" || s.type === "inbound-rtp") {
          const codec = s.codecId ? (r.get(s.codecId) as any)?.mimeType : "";
          rows.push({ type: s.type, kind: s.kind, mid: s.mid, bytes: s.bytesSent ?? s.bytesReceived, fps: s.framesPerSecond, w: s.frameWidth, h: s.frameHeight, codec, enc: s.encoderImplementation });
        }
      });
      out[vid] = { state: p.pc?.connectionState, rows };
    }
    return out;
  },
  reconnect: () => socket.reconnectNow(),
  tracks: () =>
    Object.values(peers).map((p) => ({
      init: p.initiator,
      tx: p.tx.map((t) => ({ mid: t.mid, dir: t.currentDirection, track: t.sender.track ? `${t.sender.track.kind}:${t.sender.track.readyState}:${t.sender.track.enabled}:${t.sender.track.muted}` : null })),
      all: p.pc?.getTransceivers().map((t) => t.mid),
    })),
  mic: () => (mic ? mic.getTracks().map((t) => `${t.readyState}:${t.enabled}:${t.muted}:${t.label}`) : null),
};
