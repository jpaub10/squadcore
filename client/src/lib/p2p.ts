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
import { api } from "./api";
import { socket } from "./ws";

const ICE: RTCIceServer[] = [{ urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] }, { urls: "stun:stun.cloudflare.com:3478" }];
const CHUNK = 16 * 1024;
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

type Sig = { k: "want" | "have" | "offer" | "answer" | "ice" | "relay" | "relayed" | "nope"; h?: string; req: string; sdp?: string; c?: RTCIceCandidateInit | null; url?: string };
type Peer = { user: string; conn: string };

const send = (room: string, data: Sig, to?: Peer) => socket.send({ type: "rtc", room, to: to?.user, to_conn: to?.conn, data });

interface Want {
  room: string;
  h: string;
  haves: Peer[];
  onHave?: () => void;
  pc?: RTCPeerConnection;
  onRelayed?: (url: string) => void;
}
const wants = new Map<string, Want>(); // req → petición mía
const serving = new Map<string, RTCPeerConnection>(); // req → conexión donde yo sirvo

socket.on((ev: any) => {
  if (ev.type !== "rtc" || !ev.data || typeof ev.data.req !== "string") return;
  const d = ev.data as Sig;
  const from: Peer = { user: ev.from, conn: ev.from_conn };
  const room = ev.room as string;
  void handle(room, d, from);
});

async function handle(room: string, d: Sig, from: Peer) {
  switch (d.k) {
    case "want": {
      if (d.h && (await getLocal(d.h))) send(room, { k: "have", h: d.h, req: d.req }, from);
      break;
    }
    case "have": {
      const w = wants.get(d.req);
      if (w && d.h === w.h) {
        w.haves.push(from);
        w.onHave?.();
      }
      break;
    }
    case "offer": {
      if (!d.h || !d.sdp) return;
      const bytes = await getLocal(d.h);
      if (!bytes) return send(room, { k: "nope", req: d.req }, from);
      const pc = new RTCPeerConnection({ iceServers: ICE });
      serving.set(d.req, pc);
      pc.onicecandidate = (e) => send(room, { k: "ice", req: d.req, c: e.candidate?.toJSON() ?? null }, from);
      pc.ondatachannel = (e) => {
        const dc = e.channel;
        dc.binaryType = "arraybuffer";
        dc.onopen = () => void stream(dc, bytes).finally(() => window.setTimeout(() => (pc.close(), serving.delete(d.req)), 3000));
      };
      window.setTimeout(() => {
        if (serving.get(d.req) === pc) {
          pc.close();
          serving.delete(d.req);
        }
      }, 60_000);
      await pc.setRemoteDescription({ type: "offer", sdp: d.sdp });
      const ans = await pc.createAnswer();
      await pc.setLocalDescription(ans);
      send(room, { k: "answer", req: d.req, sdp: ans.sdp }, from);
      break;
    }
    case "answer": {
      const pc = wants.get(d.req)?.pc;
      if (pc && d.sdp) await pc.setRemoteDescription({ type: "answer", sdp: d.sdp }).catch(() => {});
      break;
    }
    case "ice": {
      const pc = wants.get(d.req)?.pc ?? serving.get(d.req);
      if (pc) await pc.addIceCandidate(d.c ?? null).catch(() => {});
      break;
    }
    case "relay": {
      // respaldo: la conexión directa falló → subo el CIFRADO al servidor y paso la URL
      if (!d.h) return;
      const bytes = await getLocal(d.h);
      if (!bytes) return;
      try {
        const fd = new FormData();
        fd.append("file", new Blob([bytes.slice().buffer], { type: "application/octet-stream" }), "blob.sce");
        const { url } = await api<{ url: string }>("/api/upload/encrypted", { method: "POST", form: fd });
        send(room, { k: "relayed", req: d.req, url }, from);
      } catch {
        /* sin subida posible */
      }
      break;
    }
    case "relayed": {
      const w = wants.get(d.req);
      if (w && d.url) w.onRelayed?.(d.url);
      break;
    }
  }
}

async function stream(dc: RTCDataChannel, bytes: Uint8Array) {
  dc.bufferedAmountLowThreshold = 256 * 1024;
  dc.send(JSON.stringify({ size: bytes.length }));
  for (let i = 0; i < bytes.length; i += CHUNK) {
    if (dc.readyState !== "open") return;
    if (dc.bufferedAmount > 1024 * 1024) await new Promise<void>((r) => (dc.onbufferedamountlow = () => r()));
    dc.send(bytes.slice(i, i + CHUNK).buffer);
  }
}

// ---------------- pedir un archivo ----------------

const wait = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));
const newReq = () => crypto.getRandomValues(new Uint32Array(3)).join("-");

/** Recibe el archivo por un DataChannel desde `peer`. */
function receive(w: Want, req: string, peer: Peer, timeoutMs: number): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const pc = new RTCPeerConnection({ iceServers: ICE });
    w.pc = pc;
    const dc = pc.createDataChannel("f", { ordered: true });
    dc.binaryType = "arraybuffer";
    let size = -1;
    let got = 0;
    let buf: Uint8Array | null = null;
    const done = (err?: Error, v?: Uint8Array) => {
      window.clearTimeout(t);
      pc.close();
      w.pc = undefined;
      if (err) reject(err);
      else resolve(v!);
    };
    const t = window.setTimeout(() => done(new Error("p2p-timeout")), timeoutMs);
    dc.onmessage = (e) => {
      if (typeof e.data === "string") {
        size = JSON.parse(e.data).size;
        if (!(size > 0 && size < 64 * 1024 * 1024)) return done(new Error("tamaño inválido"));
        buf = new Uint8Array(size);
        return;
      }
      if (!buf) return;
      const chunk = new Uint8Array(e.data as ArrayBuffer);
      if (got + chunk.length > size) return done(new Error("demasiados datos"));
      buf.set(chunk, got);
      got += chunk.length;
      if (got === size) done(undefined, buf);
    };
    pc.onicecandidate = (e) => send(w.room, { k: "ice", req, c: e.candidate?.toJSON() ?? null }, peer);
    pc.onconnectionstatechange = () => pc.connectionState === "failed" && done(new Error("p2p-failed"));
    pc.createOffer()
      .then((o) => pc.setLocalDescription(o).then(() => send(w.room, { k: "offer", h: w.h, req, sdp: o.sdp }, peer)))
      .catch((e) => done(e));
  });
}

export type P2PStatus = "buscando" | "conectando" | "respaldo";

/**
 * Consigue el cifrado `h` de algún dispositivo de la sala. Verifica el hash y lo guarda localmente.
 * Lanza "no-peers" si nadie conectado lo tiene.
 */
export async function fetchP2P(room: string, h: string, onStatus?: (s: P2PStatus) => void): Promise<Uint8Array> {
  const local = await getLocal(h);
  if (local) return local;
  const req = newReq();
  const w: Want = { room, h, haves: [] };
  wants.set(req, w);
  try {
    onStatus?.("buscando");
    send(room, { k: "want", h, req });
    if (!w.haves.length) await Promise.race([new Promise<void>((r) => (w.onHave = r)), wait(3500)]);
    if (!w.haves.length) throw new Error("no-peers");
    await wait(250); // dar opción a varios: se prueba el primero y luego los demás
    for (const peer of w.haves.slice(0, 3)) {
      const sub = `${req}.${peer.conn}`.slice(0, 80);
      wants.set(sub, w); // las respuestas answer/ice llegan con este identificador
      try {
        onStatus?.("conectando");
        const bytes = await receive(w, sub, peer, 20_000);
        if ((await hashOf(bytes)) !== h) throw new Error("hash");
        await putLocal(h, bytes);
        return bytes;
      } catch {
        /* siguiente */
      } finally {
        wants.delete(sub);
      }
    }
    // respaldo: que el primero lo suba cifrado al servidor
    onStatus?.("respaldo");
    const url = await Promise.race([
      new Promise<string>((r) => {
        w.onRelayed = r;
        send(room, { k: "relay", h, req }, w.haves[0]);
      }),
      wait(30_000).then(() => ""),
    ]);
    if (!url) throw new Error("no-peers");
    return await fetchVerified(url, h);
  } finally {
    wants.delete(req);
  }
}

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

