// 🔴 Grabación de llamadas (solo audio, o video + audio) guardada EN EL DISPOSITIVO.
//
// - Audio: mi micro + el audio de cada participante (y el de las pantallas compartidas) mezclados
//   con WebAudio en una sola pista.
// - Video: un lienzo 1280×720 con la cuadrícula de la llamada (cámaras, pantallas o avatar +
//   nombre de quien no tiene cámara, con aro verde al hablar) + el audio mezclado.
// - MediaRecorder escribe trozos de 1 s en IndexedDB (no se pierde nada si la app se cierra de
//   golpe: al abrir, la grabación aparece como "recuperada").
// - Al terminar: en escritorio (Tauri) y Android se guarda además en Descargas/SquadCore; en la
//   web queda en "Grabaciones" con un botón para descargarla.
// - Nada pasa por el servidor; los demás solo ven "🔴 X está grabando".
import { isTauri } from "./api";
import { getState, toast } from "./store";
import { playSfx } from "./sounds";
import { recordingSources, setRecording, subscribeVoice, voiceState } from "./voice";
import { roomTitle } from "./util";

export interface RecMeta {
  id: string;
  name: string;
  room: string;
  roomName: string;
  mode: "audio" | "video";
  mime: string;
  started: number;
  duration: number;
  size: number;
  chunks: number;
  done: boolean;
  savedTo?: string;
}

// ---------------- IndexedDB ----------------
let dbp: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open("sc-recordings", 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore("meta", { keyPath: "id" });
      r.result.createObjectStore("chunks");
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((res, rej) => {
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function store(name: "meta" | "chunks", mode: IDBTransactionMode = "readonly") {
  return (await db()).transaction(name, mode).objectStore(name);
}
const ckey = (id: string, i: number) => `${id}:${String(i).padStart(7, "0")}`;

export async function listRecordings(): Promise<RecMeta[]> {
  const all = (await req((await store("meta")).getAll())) as RecMeta[];
  return all.sort((a, b) => b.started - a.started);
}
async function putMeta(m: RecMeta) {
  await req((await store("meta", "readwrite")).put(m));
  notify();
}
export async function recordingBlob(m: RecMeta): Promise<Blob> {
  const s = await store("chunks");
  const parts = (await req(s.getAll(IDBKeyRange.bound(`${m.id}:`, `${m.id}:￿`)))) as Blob[];
  return new Blob(parts, { type: m.mime });
}
export async function deleteRecording(id: string) {
  await req((await store("chunks", "readwrite")).delete(IDBKeyRange.bound(`${id}:`, `${id}:￿`)));
  await req((await store("meta", "readwrite")).delete(id));
  notify();
}
export async function renameRecording(id: string, name: string) {
  const m = (await req((await store("meta")).get(id))) as RecMeta | undefined;
  if (!m) return;
  await putMeta({ ...m, name: name.trim().slice(0, 80) || m.name });
}

const listeners = new Set<() => void>();
export function onRecordingsChange(f: () => void) {
  listeners.add(f);
  return () => void listeners.delete(f);
}
function notify() {
  for (const f of listeners) f();
}

// ---------------- grabación en curso ----------------
interface Active {
  meta: RecMeta;
  rec: MediaRecorder;
  ac: AudioContext;
  dest: MediaStreamAudioDestinationNode;
  wired: Set<string>;
  timer: number;
  draw: number;
  canvas?: HTMLCanvasElement;
  vids: Map<string, HTMLVideoElement>;
  idx: number;
  pending: Promise<void>;
  unsub: () => void;
}
let active: Active | null = null;

export function recordingNow(): { id: string; mode: "audio" | "video"; started: number } | null {
  return active ? { id: active.meta.id, mode: active.meta.mode, started: active.meta.started } : null;
}
export const canRecord = () => typeof MediaRecorder !== "undefined" && typeof AudioContext !== "undefined";

function pickMime(video: boolean): string {
  const opts = video
    ? ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm", "video/mp4;codecs=avc1,mp4a", "video/mp4"]
    : ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
  return opts.find((m) => MediaRecorder.isTypeSupported(m)) || "";
}
const extOf = (mime: string) => (mime.includes("mp4") ? (mime.startsWith("audio") ? "m4a" : "mp4") : mime.includes("ogg") ? "ogg" : "webm");

function stamp(ts: number) {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}`;
}

/** Conecta a la mezcla las fuentes de audio nuevas (gente que entra a mitad de la grabación). */
function wireAudio(a: Active) {
  const src = recordingSources();
  const add = (key: string, s: MediaStream | null) => {
    if (!s || !s.getAudioTracks().length) return;
    const k = `${key}:${s.id}:${s.getAudioTracks()[0].id}`;
    if (a.wired.has(k)) return;
    a.wired.add(k);
    try {
      a.ac.createMediaStreamSource(s).connect(a.dest);
    } catch {
      /* pista ya cerrada */
    }
  };
  add("me", src.mic);
  for (const p of src.peers) {
    add(p.vid, p.mic);
    add(p.vid + "s", p.screenAudio);
  }
}

// ---------------- lienzo del video ----------------
function videoFor(a: Active, s: MediaStream): HTMLVideoElement {
  let v = a.vids.get(s.id);
  if (!v) {
    v = document.createElement("video");
    v.muted = true;
    v.playsInline = true;
    v.srcObject = s;
    void v.play().catch(() => {});
    a.vids.set(s.id, v);
  }
  return v;
}

function drawFrame(a: Active) {
  const c = a.canvas!;
  const g = c.getContext("2d")!;
  const vs = voiceState();
  const users = getState().users;
  const meId = getState().me?.id || "";
  type Tile = { name: string; uid: string; stream: MediaStream | null; speaking: boolean; screen: boolean };
  const tiles: Tile[] = [];
  // pantallas primero (son lo que importa ver), luego cámaras / avatares
  if (vs.localScreen) tiles.push({ name: "Tu pantalla", uid: meId, stream: vs.localScreen, speaking: false, screen: true });
  for (const p of Object.values(vs.peers)) if (p.screen) tiles.push({ name: `Pantalla de ${users[p.user_id]?.display_name || "…"}`, uid: p.user_id, stream: p.screen, speaking: false, screen: true });
  tiles.push({ name: getState().me?.display_name || "Tú", uid: meId, stream: vs.localCam, speaking: !!vs.speaking[recordingSources().myVid], screen: false });
  for (const p of Object.values(vs.peers)) tiles.push({ name: users[p.user_id]?.display_name || "…", uid: p.user_id, stream: p.cam, speaking: !!vs.speaking[p.vid], screen: false });

  g.fillStyle = "#0b0f14";
  g.fillRect(0, 0, c.width, c.height);
  const n = tiles.length;
  const cols = Math.ceil(Math.sqrt(n));
  const rows = Math.ceil(n / cols);
  const gap = 8;
  const tw = (c.width - gap * (cols + 1)) / cols;
  const th = (c.height - gap * (rows + 1)) / rows;
  tiles.forEach((t, i) => {
    const x = gap + (i % cols) * (tw + gap);
    const y = gap + Math.floor(i / cols) * (th + gap);
    g.save();
    g.beginPath();
    g.roundRect(x, y, tw, th, 14);
    g.clip();
    g.fillStyle = "#17212b";
    g.fillRect(x, y, tw, th);
    const v = t.stream?.getVideoTracks().length ? videoFor(a, t.stream) : null;
    if (v && v.videoWidth) {
      // encajar sin deformar (pantallas: completas; cámaras: recortadas)
      const r = v.videoWidth / v.videoHeight;
      let w = tw,
        h = tw / r;
      if (t.screen ? h > th : h < th) {
        h = th;
        w = th * r;
      }
      g.drawImage(v, x + (tw - w) / 2, y + (th - h) / 2, w, h);
    } else {
      const R = Math.min(tw, th) * 0.22;
      g.fillStyle = `hsl(${[...t.uid].reduce((s, ch) => s + ch.charCodeAt(0), 0) % 360} 55% 45%)`;
      g.beginPath();
      g.arc(x + tw / 2, y + th / 2 - 10, R, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = "#fff";
      g.font = `600 ${Math.round(R * 0.8)}px system-ui, sans-serif`;
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText(
        t.name
          .split(" ")
          .map((w) => w[0])
          .join("")
          .slice(0, 2)
          .toUpperCase(),
        x + tw / 2,
        y + th / 2 - 10,
      );
    }
    g.restore();
    if (t.speaking) {
      g.strokeStyle = "#3ba55d";
      g.lineWidth = 4;
      g.beginPath();
      g.roundRect(x + 2, y + 2, tw - 4, th - 4, 12);
      g.stroke();
    }
    // nombre
    g.font = "600 18px system-ui, sans-serif";
    g.textAlign = "left";
    g.textBaseline = "alphabetic";
    const label = t.name.length > 34 ? t.name.slice(0, 33) + "…" : t.name;
    const lw = g.measureText(label).width + 16;
    g.fillStyle = "rgba(0,0,0,.55)";
    g.beginPath();
    g.roundRect(x + 10, y + th - 38, lw, 28, 8);
    g.fill();
    g.fillStyle = "#fff";
    g.fillText(label, x + 18, y + th - 18);
  });
  // marca de grabación + duración
  const secs = Math.floor((Date.now() - a.meta.started) / 1000);
  const tt = `● REC ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
  g.font = "700 18px system-ui, sans-serif";
  g.fillStyle = "rgba(0,0,0,.55)";
  g.beginPath();
  g.roundRect(c.width - 150, 14, 136, 30, 8);
  g.fill();
  g.fillStyle = "#ff4d4f";
  g.fillText(tt, c.width - 140, 35);
  // los <video> de quien ya no está se sueltan
  const live = new Set(tiles.map((t) => t.stream?.id).filter(Boolean));
  for (const [id, v] of a.vids)
    if (!live.has(id)) {
      v.srcObject = null;
      a.vids.delete(id);
    }
}

export async function startRecording(mode: "audio" | "video"): Promise<void> {
  if (active) return;
  const vs = voiceState();
  if (!vs.current) throw new Error("No estás en una llamada");
  if (!canRecord()) throw new Error("Este dispositivo no puede grabar");
  const mime = pickMime(mode === "video");
  if (!mime) throw new Error("Este dispositivo no admite el formato de grabación");
  const ac = new AudioContext();
  if (ac.state === "suspended") await ac.resume().catch(() => {});
  const dest = ac.createMediaStreamDestination();
  // silencio constante: la pista de audio existe aunque nadie hable (si no, algunos reproductores fallan)
  const o = ac.createConstantSource();
  const z = ac.createGain();
  z.gain.value = 0;
  o.connect(z).connect(dest);
  o.start();
  const st = getState();
  const room = st.rooms[vs.current];
  const roomName = room ? roomTitle(room, st.users, st.me?.id) : "Llamada";
  const started = Date.now();
  const meta: RecMeta = {
    id: `${started.toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    name: `${mode === "video" ? "Videollamada" : "Llamada"} · ${roomName} · ${stamp(started)}`,
    room: vs.current,
    roomName,
    mode,
    mime: mime.split(";")[0],
    started,
    duration: 0,
    size: 0,
    chunks: 0,
    done: false,
  };
  const tracks: MediaStreamTrack[] = [...dest.stream.getAudioTracks()];
  let canvas: HTMLCanvasElement | undefined;
  if (mode === "video") {
    canvas = document.createElement("canvas");
    canvas.width = 1280;
    canvas.height = 720;
    tracks.unshift(...canvas.captureStream(30).getVideoTracks());
  }
  const rec = new MediaRecorder(new MediaStream(tracks), {
    mimeType: mime,
    audioBitsPerSecond: 128_000,
    ...(mode === "video" ? { videoBitsPerSecond: 2_500_000 } : {}),
  });
  const a: Active = { meta, rec, ac, dest, wired: new Set(), timer: 0, draw: 0, canvas, vids: new Map(), idx: 0, pending: Promise.resolve(), unsub: () => {} };
  active = a;
  wireAudio(a);
  a.timer = window.setInterval(() => wireAudio(a), 1000);
  if (canvas) {
    drawFrame(a);
    a.draw = window.setInterval(() => drawFrame(a), 1000 / 30);
  }
  rec.ondataavailable = (e) => {
    if (!e.data.size) return;
    const i = a.idx++;
    meta.size += e.data.size;
    meta.chunks = a.idx;
    meta.duration = Date.now() - started;
    a.pending = a.pending.then(async () => {
      await req((await store("chunks", "readwrite")).put(e.data, ckey(meta.id, i)));
      await putMeta({ ...meta });
    }).catch((err) => console.warn("grabación: no se pudo guardar un trozo", err));
  };
  rec.onstop = () => void finish(a);
  await putMeta({ ...meta });
  rec.start(1000);
  // si sales de la llamada, la grabación termina sola
  a.unsub = subscribeVoice(() => {
    if (!voiceState().current) void stopRecording();
  });
  setRecording(true);
  playSfx("rec", true);
}

export async function stopRecording() {
  const a = active;
  if (!a) return;
  active = null;
  a.unsub();
  window.clearInterval(a.timer);
  window.clearInterval(a.draw);
  setRecording(false);
  if (a.rec.state !== "inactive") a.rec.stop();
  else void finish(a);
}

async function finish(a: Active) {
  await a.pending;
  for (const v of a.vids.values()) v.srcObject = null;
  void a.ac.close().catch(() => {});
  a.meta.done = true;
  a.meta.duration = Date.now() - a.meta.started;
  await putMeta({ ...a.meta });
  playSfx("rec", true);
  // escritorio / Android: también a la carpeta Descargas/SquadCore
  if (isTauri || androidFiles()) {
    try {
      const where = await exportRecording(a.meta);
      await putMeta({ ...a.meta, savedTo: where });
      toast(`💾 Grabación guardada en ${where}`);
      return;
    } catch (e) {
      console.warn("no se pudo exportar la grabación", e);
    }
  }
  toast("🔴 Grabación guardada en este dispositivo · Ajustes → Grabaciones");
}

/** Recupera grabaciones que quedaron a medias (la app se cerró grabando). */
export async function recoverRecordings() {
  try {
    for (const m of await listRecordings()) if (!m.done && m.id !== active?.meta.id) await putMeta({ ...m, done: true, name: m.name + " (recuperada)" });
  } catch {
    /* IndexedDB no disponible */
  }
}

// ---------------- exportar al sistema de archivos ----------------
type ScFiles = { saveBegin(name: string, mime: string): string; saveChunk(id: string, b64: string): boolean; saveEnd(id: string): string; openDownloads(): void };
const androidFiles = (): ScFiles | undefined => (window as any).SCFiles;

function fileName(m: RecMeta) {
  return `${m.name.replace(/[\\/:*?"<>|]+/g, "_")}.${extOf(m.mime)}`;
}

/** Guarda la grabación como archivo. Devuelve dónde quedó. */
export async function exportRecording(m: RecMeta): Promise<string> {
  const blob = await recordingBlob(m);
  const name = fileName(m);
  if (isTauri && !androidFiles()) {
    const { invoke } = await import("@tauri-apps/api/core");
    return await invoke<string>("save_recording", new Uint8Array(await blob.arrayBuffer()), { headers: { "x-name": encodeURIComponent(name) } });
  }
  const A = androidFiles();
  if (A) {
    const id = A.saveBegin(name, m.mime);
    if (!id) throw new Error("Android no dejó crear el archivo");
    const STEP = 384 * 1024; // múltiplo de 3 → base64 sin relleno intermedio
    for (let off = 0; off < blob.size; off += STEP) {
      const bytes = new Uint8Array(await blob.slice(off, off + STEP).arrayBuffer());
      let bin = "";
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      if (!A.saveChunk(id, btoa(bin))) throw new Error("error escribiendo el archivo");
    }
    const where = A.saveEnd(id);
    if (!where) throw new Error("error cerrando el archivo");
    return where;
  }
  // web: descarga normal del navegador
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return "Descargas";
}

/** Abre la carpeta donde se guardan (escritorio / Android). */
export async function openRecordingsFolder() {
  const A = androidFiles();
  if (A) return A.openDownloads();
  if (isTauri) {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("open_recordings");
  }
}
export const canOpenFolder = () => isTauri || !!androidFiles();
