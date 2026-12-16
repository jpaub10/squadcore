// 📡 Transferencia P2P de adjuntos (WebRTC DataChannel) — sin costo, sin servidor de archivos.
//
// - El archivo ya va CIFRADO E2EE (AES-256-GCM, la llave solo viaja dentro del mensaje cifrado);
//   se identifica por el SHA-256 del cifrado y el receptor verifica que coincida.
// - Señalización (SDP/ICE) por el WebSocket de SquadCore, solo entre miembros de la sala; el
//   servidor nunca ve el archivo. STUN públicos gratuitos (Google, Cloudflare); sin TURN de pago.
// - Swarm: todo dispositivo que tiene el archivo lo guarda cifrado en IndexedDB y puede servirlo
//   (el que lo envió, el destinatario, tus otros dispositivos…).
// - Respaldo honesto: si la conexión directa falla (NAT estricto en algunas redes móviles), quien
//   tiene el archivo lo sube cifrado al servidor en ese momento y el otro lo descarga de ahí.
import { socket } from "./ws";

let ICE: RTCIceServer[] = [{ urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] }, { urls: "stun:stun.cloudflare.com:3478" }];
// STUN gratuitos + TURN propio si el admin lo configura (mismos servidores que las llamadas)
let iceLoaded = false;
function loadIce() {
  if (iceLoaded) return;
  iceLoaded = true;
  void import("./voice")
    .then((v) => v.iceServers())
    .then((l) => (ICE = l))
    .catch(() => (iceLoaded = false));
}
const MAX_FILES = 400;

// ---------------- almacén local (IndexedDB) ----------------

let dbp: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  return (dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open("sc-p2p", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("files");
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
}
function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return db().then(
    (d) =>
      new Promise<T>((res, rej) => {
        const req = fn(d.transaction("files", mode).objectStore("files"));
        req.onsuccess = () => res(req.result);
        req.onerror = () => rej(req.error);
      }),
  );
}
export async function getLocal(h: string): Promise<Uint8Array | null> {
  try {
    const v = await tx<{ b: ArrayBuffer; t: number } | undefined>("readonly", (s) => s.get(h));
    return v ? new Uint8Array(v.b) : null;
  } catch {
    return null;
  }
}
export async function putLocal(h: string, bytes: Uint8Array) {
  try {
    await tx("readwrite", (s) => s.put({ b: bytes.slice().buffer, t: Date.now() }, h));
    const n = await tx<number>("readonly", (s) => s.count());
    if (n > MAX_FILES) {
      // olvidar los más antiguos
      const all = await tx<{ b: ArrayBuffer; t: number }[]>("readonly", (s) => s.getAll());
      const keys = await tx<IDBValidKey[]>("readonly", (s) => s.getAllKeys());
      const order = keys.map((k, i) => [k, all[i]!.t] as const).sort((a, b) => a[1] - b[1]);
      for (const [k] of order.slice(0, n - MAX_FILES)) await tx("readwrite", (s) => s.delete(k));
    }
  } catch {
    /* sin IndexedDB: solo se pierde la caché */
  }
}

export async function hashOf(bytes: Uint8Array): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes.slice().buffer));
  let s = "";
  for (const b of d) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// ---------------- señalización ----------------
//
// Protocolo v2 (compatible con v1):
// - Una conexión WebRTC por par de dispositivos, REUTILIZADA para varios archivos durante un rato:
//   cada archivo es un DataChannel nuevo con etiqueta "f:<hash>" (abrir un canal en una conexión ya
//   establecida es casi instantáneo; no repite ICE/STUN).
// - El que sirve responde en el canal {size} y luego los trozos, o {miss} si no lo tiene.
// - Un cliente v1 sirve d.h en cualquier canal que se abra: por eso el primer canal ya es "f:<h>" y
//   solo se reutiliza la conexión si la respuesta trae v:2.

type Sig = { k: "want" | "have" | "offer" | "answer" | "ice" | "relay" | "relayed" | "nope"; h?: string; req: string; sdp?: string; c?: RTCIceCandidateInit | null; url?: string; v?: number };
type Peer = { user: string; conn: string };

const send = (room: string, data: Sig, to?: Peer) => socket.send({ type: "rtc", room, to: to?.user, to_conn: to?.conn, data });

const CONNECT_MS = 8_000; // si no conecta en este tiempo, probar otro / respaldo
const IDLE_MS = 12_000; // sin recibir datos durante este tiempo → fallo
const LINK_IDLE_MS = 90_000; // conexión reutilizable abierta sin uso
const SERVE_IDLE_MS = 120_000;

interface Want {
  h: string;
  haves: Peer[];
  onHave?: () => void;
  onRelayed?: (url: string) => void;
}
const wants = new Map<string, Want>(); // req → petición mía

/** Conexión saliente (yo pido) hacia un dispositivo concreto, reutilizable. */
interface Link {
  id: string;
  room: string;
  peer: Peer;
  pc: RTCPeerConnection;
  v2: boolean;
  open: Promise<void>;
  busy: number;
  idle?: number;
}
const links = new Map<string, Link>(); // id (req) → enlace
const linkTo = new Map<string, Link>(); // conn del otro → enlace v2 reutilizable

/** Conexión entrante (yo sirvo). */
interface Serving {
  pc: RTCPeerConnection;
  h?: string;
  idle?: number;
}
const serving = new Map<string, Serving>();

socket.on((ev: any) => {
  if (ev.type === "hello") loadIce();
  if (ev.type !== "rtc" || !ev.data || typeof ev.data.req !== "string") return;
  const d = ev.data as Sig;
  const from: Peer = { user: ev.from, conn: ev.from_conn };
  const room = ev.room as string;
  void handle(room, d, from);
});

function touchServe(req: string) {
  const s = serving.get(req);
  if (!s) return;
  window.clearTimeout(s.idle);
  s.idle = window.setTimeout(() => {
    s.pc.close();
    serving.delete(req);
  }, SERVE_IDLE_MS);
}

async function handle(room: string, d: Sig, from: Peer) {
  switch (d.k) {
    case "want": {
      if (d.h && (await getLocal(d.h))) send(room, { k: "have", h: d.h, req: d.req }, from);
      break;
    }
    case "have": {
      const w = wants.get(d.req);
      if (w && d.h === w.h && !w.haves.some((p) => p.conn === from.conn)) {
        w.haves.push(from);
        w.onHave?.();
      }
      break;
    }
    case "offer": {
      if (!d.sdp) return;
      const pc = new RTCPeerConnection({ iceServers: ICE });
      const sv: Serving = { pc, h: d.h };
      serving.set(d.req, sv);
      touchServe(d.req);
      pc.onicecandidate = (e) => send(room, { k: "ice", req: d.req, c: e.candidate?.toJSON() ?? null }, from);
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "failed" || pc.connectionState === "closed") {
          window.clearTimeout(sv.idle);
          serving.delete(d.req);
        }
      };
      pc.ondatachannel = (e) => {
        const dc = e.channel;
        dc.binaryType = "arraybuffer";
        const h = dc.label.startsWith("f:") ? dc.label.slice(2) : sv.h; // "f" a secas = cliente v1
        const serve = async () => {
          touchServe(d.req);
          const bytes = h ? await getLocal(h) : null;
          if (!bytes) {
            dc.send(JSON.stringify({ miss: 1 }));
            return;
          }
          await stream(pc, dc, bytes, () => touchServe(d.req));
        };
        if (dc.readyState === "open") void serve();
        else dc.onopen = () => void serve();
      };
      await pc.setRemoteDescription({ type: "offer", sdp: d.sdp });
      const ans = await pc.createAnswer();
      await pc.setLocalDescription(ans);
      send(room, { k: "answer", req: d.req, sdp: ans.sdp, v: 2 }, from);
      break;
    }
    case "nope":
      links.get(d.req)?.pc.close();
      break;
    case "answer": {
      const l = links.get(d.req);
      if (l && d.sdp) {
        l.v2 = d.v === 2;
        await l.pc.setRemoteDescription({ type: "answer", sdp: d.sdp }).catch(() => {});
      }
      break;
    }
    case "ice": {
      const pc = links.get(d.req)?.pc ?? serving.get(d.req)?.pc;
      if (pc) await pc.addIceCandidate(d.c ?? null).catch(() => {});
      break;
    }
    // "relay"/"relayed" (versiones ≤ 1.5): ya no se sube nada al servidor; todo viaja P2P
    case "relay":
    case "relayed":
      break;
  }
}

/** Envía {size} + trozos con control de flujo (trozos de 64 KB si el otro lo admite). */
async function stream(pc: RTCPeerConnection, dc: RTCDataChannel, bytes: Uint8Array, onTick: () => void) {
  const max = pc.sctp?.maxMessageSize || 65536;
  const chunk = Math.max(16 * 1024, Math.min(64 * 1024, max));
  dc.bufferedAmountLowThreshold = 256 * 1024;
  dc.send(JSON.stringify({ size: bytes.length }));
  for (let i = 0; i < bytes.length; i += chunk) {
    if (dc.readyState !== "open") return;
    if (dc.bufferedAmount > 1024 * 1024) {
      await new Promise<void>((r) => {
        dc.onbufferedamountlow = () => r();
        dc.onclose = () => r();
      });
      onTick();
    }
    dc.send(bytes.slice(i, i + chunk).buffer);
  }
}

// ---------------- pedir un archivo ----------------

const wait = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));
const newReq = () => crypto.getRandomValues(new Uint32Array(3)).join("-");

function dropLink(l: Link) {
  window.clearTimeout(l.idle);
  l.pc.close();
  links.delete(l.id);
  if (linkTo.get(l.peer.conn) === l) linkTo.delete(l.peer.conn);
}

function release(l: Link) {
  l.busy--;
  if (!l.v2) return dropLink(l);
  if (l.busy > 0) return;
  window.clearTimeout(l.idle);
  l.idle = window.setTimeout(() => dropLink(l), LINK_IDLE_MS);
}

/** Abre (o reutiliza) la conexión con `peer`; el primer canal ya pide `h`. */
function connect(room: string, peer: Peer, h: string): { l: Link; dc: RTCDataChannel } {
  const old = linkTo.get(peer.conn);
  if (old && old.pc.connectionState === "connected") {
    old.busy++;
    window.clearTimeout(old.idle);
    return { l: old, dc: old.pc.createDataChannel(`f:${h}`, { ordered: true }) };
  }
  const id = newReq();
  const pc = new RTCPeerConnection({ iceServers: ICE });
  const dc = pc.createDataChannel(`f:${h}`, { ordered: true });
  const open = new Promise<void>((res, rej) => {
    const t = window.setTimeout(() => rej(new Error("p2p-connect-timeout")), CONNECT_MS);
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "connected") {
        window.clearTimeout(t);
        res();
      } else if (pc.connectionState === "failed" || pc.connectionState === "closed") {
        window.clearTimeout(t);
        rej(new Error("p2p-failed"));
        dropLink(l);
      }
    };
  });
  open.catch(() => {});
  const l: Link = { id, room, peer, pc, v2: false, open, busy: 1 };
  links.set(id, l);
  pc.onicecandidate = (e) => send(room, { k: "ice", req: id, c: e.candidate?.toJSON() ?? null }, peer);
  pc.createOffer()
    .then((o) => pc.setLocalDescription(o).then(() => send(room, { k: "offer", h, req: id, sdp: o.sdp }, peer)))
    .catch(() => dropLink(l));
  open.then(() => l.v2 && linkTo.set(peer.conn, l)).catch(() => {});
  return { l, dc };
}

/** Recibe `h` por un canal; informa del progreso (0–1). Lanza "miss" si el otro ya no lo tiene. */
function receive(room: string, peer: Peer, h: string, onPct?: (p: number) => void): Promise<Uint8Array> {
  const { l, dc } = connect(room, peer, h);
  dc.binaryType = "arraybuffer";
  return new Promise<Uint8Array>((resolve, reject) => {
    let size = -1;
    let got = 0;
    let buf: Uint8Array | null = null;
    let idle = 0;
    let settled = false;
    const done = (err?: Error, v?: Uint8Array) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(idle);
      try {
        dc.close();
      } catch {
        /* ya cerrado */
      }
      if (err && err.message !== "miss") dropLink(l);
      else release(l);
      if (err) reject(err);
      else resolve(v!);
    };
    const kick = () => {
      window.clearTimeout(idle);
      idle = window.setTimeout(() => done(new Error("p2p-idle")), IDLE_MS);
    };
    l.open.then(kick, (e) => done(e));
    dc.onmessage = (e) => {
      kick();
      if (typeof e.data === "string") {
        const m = JSON.parse(e.data);
        if (m.miss) return done(new Error("miss"));
        size = m.size;
        if (!(size > 0 && size < 64 * 1024 * 1024)) return done(new Error("tamaño inválido"));
        buf = new Uint8Array(size);
        onPct?.(0);
        return;
      }
      if (!buf) return;
      const chunk = new Uint8Array(e.data as ArrayBuffer);
      if (got + chunk.length > size) return done(new Error("demasiados datos"));
      buf.set(chunk, got);
      got += chunk.length;
      onPct?.(got / size);
      if (got === size) done(undefined, buf);
    };
    dc.onclose = () => !settled && got < size && done(new Error("p2p-closed"));
  });
}

export type P2PStatus = "buscando" | "conectando" | "recibiendo" | "respaldo";

const inflight = new Map<string, Promise<Uint8Array>>();

/**
 * Consigue el cifrado `h` de algún dispositivo de la sala. Verifica el hash y lo guarda localmente.
 * Lanza "no-peers" si nadie conectado lo tiene. Peticiones simultáneas del mismo archivo se unen.
 */
export function fetchP2P(room: string, h: string, onStatus?: (s: P2PStatus, pct?: number) => void): Promise<Uint8Array> {
  const cur = inflight.get(h);
  if (cur) {
    onStatus?.("conectando");
    return cur;
  }
  const p = fetchP2PInner(room, h, onStatus).finally(() => inflight.delete(h));
  inflight.set(h, p);
  return p;
}

async function fetchP2PInner(room: string, h: string, onStatus?: (s: P2PStatus, pct?: number) => void): Promise<Uint8Array> {
  loadIce();
  const local = await getLocal(h);
  if (local) return local;
  const got = async (bytes: Uint8Array) => {
    if ((await hashOf(bytes)) !== h) throw new Error("hash");
    await putLocal(h, bytes);
    return bytes;
  };
  // 1º P2P directo; si no llega en 5 s o falla, también se pide al buzón cifrado: gana lo primero
  let openGate!: () => void;
  const gate = new Promise<void>((r) => (openGate = r));
  const timer = window.setTimeout(() => openGate(), 5000);
  const direct = fetchDirect(room, h, got, onStatus);
  direct.catch(() => openGate());
  const viaMailbox = gate.then(async () => {
    const b = await got(await mailboxGet(room, h));
    onStatus?.("respaldo");
    return b;
  });
  viaMailbox.catch(() => {});
  try {
    const bytes = await Promise.any([direct, viaMailbox]);
    mailboxAck(room, h);
    return bytes;
  } catch {
    // ninguno: el error del P2P explica por qué ("no-peers" / "p2p-failed")
    throw await direct.then(
      () => new Error("p2p-failed"),
      (e) => e,
    );
  } finally {
    window.clearTimeout(timer);
  }
}

async function fetchDirect(room: string, h: string, got: (b: Uint8Array) => Promise<Uint8Array>, onStatus?: (s: P2PStatus, pct?: number) => void): Promise<Uint8Array> {
  const pct = (p: number) => onStatus?.("recibiendo", p);

  // 1) conexiones ya abiertas con dispositivos de esta sala: pedir directamente, sin señalización
  for (const l of [...linkTo.values()]) {
    if (l.room !== room || l.pc.connectionState !== "connected") continue;
    try {
      onStatus?.("conectando");
      return await got(await receive(room, l.peer, h, pct));
    } catch {
      /* no lo tiene: seguir */
    }
  }

  // 2) preguntar a la sala quién lo tiene
  const req = newReq();
  const w: Want = { h, haves: [] };
  wants.set(req, w);
  try {
    onStatus?.("buscando");
    send(room, { k: "want", h, req });
    if (!w.haves.length) await Promise.race([new Promise<void>((r) => (w.onHave = r)), wait(3000)]);
    if (!w.haves.length) throw new Error("no-peers");

    // 3) conectar al primero que responde (sin esperas extra); si falla, probar con el siguiente
    //    dispositivo que lo tenga (en paralelo, fetchP2PInner prueba el buzón cifrado).
    for (let i = 0; i < 3; i++) {
      if (!w.haves[i]) {
        await Promise.race([new Promise<void>((r) => (w.onHave = r)), wait(600)]);
        if (!w.haves[i]) break;
      }
      onStatus?.("conectando");
      try {
        return await receive(room, w.haves[i]!, h, pct).then(got);
      } catch {
        /* siguiente dispositivo */
      }
    }
    throw new Error("p2p-failed");
  } finally {
    wants.delete(req);
  }
}

/** Trae a la caché local, en segundo plano, un adjunto solo-P2P recién recibido (así al abrir el chat ya está). */
// adjuntos que aún no pudieron llegar (nadie que los tenga estaba conectado): se reintentan cuando
// alguien se conecta y cada 30 s, durante 7 días
const pendingFetch = new Map<string, { room: string; until: number }>();
export function prefetchP2P(room: string, h: string) {
  void getLocal(h).then(async (b) => {
    if (b) return;
    try {
      await fetchP2P(room, h);
      pendingFetch.delete(h);
    } catch {
      if (!pendingFetch.has(h)) pendingFetch.set(h, { room, until: Date.now() + 7 * 86400_000 });
    }
  });
}
let retrying = false;
export function retryPendingP2P() {
  if (retrying || !pendingFetch.size) return;
  retrying = true;
  const now = Date.now();
  const jobs = [...pendingFetch].filter(([h, j]) => (j.until < now ? (pendingFetch.delete(h), false) : true)).slice(0, 12);
  void Promise.allSettled(jobs.map(([h, j]) => fetchP2P(j.room, h).then(() => pendingFetch.delete(h)))).finally(() => (retrying = false));
}
socket.on((ev: any) => {
  if ((ev.type === "presence" && ev.online) || ev.type === "hello") window.setTimeout(retryPendingP2P, 1500);
});
window.setInterval(retryPendingP2P, 30_000);

/** Descarga un cifrado de una URL del servidor, verifica el hash (si se conoce) y lo guarda. */
export async function fetchVerified(src: string, h?: string): Promise<Uint8Array> {
  const { mediaUrl } = await import("./api");
  const res = await fetch(mediaUrl(src), { credentials: "omit", referrerPolicy: "no-referrer" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (h) {
    if ((await hashOf(bytes)) !== h) throw new Error("el archivo no coincide con su hash");
    await putLocal(h, bytes);
  }
  return bytes;
}


// ---------------- 📬 buzón cifrado (respaldo del P2P) ----------------
// Quien envía deja en el servidor una copia YA CIFRADA (el servidor no tiene la llave), para que
// llegue aunque cierre la app o la red no permita conexión directa. Se borra sola al entregarse.

type MbJob = { room: string; h: string; t: number };
const MB_KEY = "sc_mbox";
const mbJobs = (): MbJob[] => {
  try {
    return (JSON.parse(localStorage.getItem(MB_KEY) || "[]") as MbJob[]).filter((j) => Date.now() - j.t < 7 * 86400_000);
  } catch {
    return [];
  }
};
const saveJobs = (l: MbJob[]) => localStorage.setItem(MB_KEY, JSON.stringify(l.slice(-200)));

async function mbFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const { bearer, isTauri, serverUrl } = await import("./api");
  const headers: Record<string, string> = { ...((init.headers as Record<string, string>) || {}) };
  const b = bearer();
  if (b) headers.Authorization = `Bearer ${b}`;
  return fetch(serverUrl() + path, { ...init, headers, credentials: isTauri ? "omit" : "include" });
}

/** Encola la subida de la copia cifrada de un adjunto (se reintenta hasta lograrlo). */
export function mailboxStash(room: string, h: string) {
  const l = mbJobs();
  if (!l.some((j) => j.h === h && j.room === room)) l.push({ room, h, t: Date.now() });
  saveJobs(l);
  void flushMailbox();
}

let flushing: Promise<void> | null = null;
let flushAgain = false;
export function flushMailbox(): Promise<void> {
  if (flushing) {
    flushAgain = true; // llegó un trabajo nuevo mientras subía: otra pasada al terminar
    return flushing;
  }
  // ojo: el "finally" debe correr DESPUÉS de asignar `flushing` (si no, queda bloqueado para siempre)
  flushing = runFlush().finally(() => {
    flushing = null;
    if (flushAgain) {
      flushAgain = false;
      void flushMailbox();
    }
  });
  return flushing;
}

async function runFlush(): Promise<void> {
  await Promise.resolve();
  for (const j of mbJobs()) {
    const bytes = await getLocal(j.h);
    let done = !bytes;
    if (bytes) {
      try {
        const r = await mbFetch(`/api/mailbox/${encodeURIComponent(j.room)}/${j.h}`, { method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: bytes.slice().buffer });
        // 4xx definitivos (muy grande, buzón lleno, sin acceso): queda solo P2P
        done = r.ok || (r.status >= 400 && r.status < 500 && r.status !== 429 && r.status !== 401);
      } catch {
        /* sin red: se reintenta luego */
      }
    }
    if (done) saveJobs(mbJobs().filter((x) => !(x.h === j.h && x.room === j.room)));
  }
}

async function mailboxGet(room: string, h: string): Promise<Uint8Array> {
  const r = await mbFetch(`/api/mailbox/${encodeURIComponent(room)}/${h}/get`);
  if (!r.ok) throw new Error(`mailbox ${r.status}`);
  return new Uint8Array(await r.arrayBuffer());
}

function mailboxAck(room: string, h: string) {
  void mbFetch(`/api/mailbox/${encodeURIComponent(room)}/${h}/ack`, { method: "POST" }).catch(() => {});
}

socket.on((ev: any) => {
  if (ev.type === "hello") window.setTimeout(() => void flushMailbox(), 2000);
});
window.addEventListener("online", () => void flushMailbox());
