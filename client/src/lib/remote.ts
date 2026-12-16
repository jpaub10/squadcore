// 🖥️ Escritorio remoto entre amigos (P2P, WebRTC), siempre con permiso explícito.
//
// Dos formas de empezar (en un chat directo):
//   • "Pedir ver su pantalla"  → la otra persona decide si comparte y si además da el control.
//   • "Ofrecer mi pantalla"    → yo comparto (y elijo si doy el control) para que me ayude.
// Quien comparte ve SIEMPRE un aviso rojo con "Quitar control" y "Terminar" (y Ctrl+Shift+F12 en PC).
// El control (ratón/teclado) solo funciona si quien comparte usa la app de PC (Windows/macOS/Linux);
// desde el navegador se puede ver la pantalla pero no controlarla.
import { isTauri } from "./api";
import { getState, toast } from "./store";
import { socket } from "./ws";
import { androidScreenStream, hasAndroidScreen, iceServers } from "./voice";
import { playSfx } from "./sounds";

export type RdMode = "view" | "control";
export interface RdState {
  /** solicitud pendiente que debo responder */
  incoming: { sid: string; room: string; from: string; conn: string; kind: "ask" | "offer"; mode: RdMode } | null;
  /** sesión activa */
  session: { sid: string; room: string; peer: string; role: "host" | "viewer"; control: boolean; stream: MediaStream | null; state: string } | null;
  /** esperando respuesta a mi solicitud */
  waiting: { sid: string; peer: string; room: string } | null;
}
let st: RdState = { incoming: null, session: null, waiting: null };
const subs = new Set<() => void>();
const set = (p: Partial<RdState>) => {
  st = { ...st, ...p };
  subs.forEach((f) => f());
};
export const rdState = () => st;
export const subscribeRd = (f: () => void) => (subs.add(f), () => void subs.delete(f));

export const canHostControl = () => isTauri && !(window as any).SCFiles && !/android|iphone|ipad/i.test(navigator.userAgent);
export const canShare = () => hasAndroidScreen() || (!!navigator.mediaDevices?.getDisplayMedia && !/android|iphone|ipad/i.test(navigator.userAgent));

let pc: RTCPeerConnection | null = null;
let dc: RTCDataChannel | null = null;
let peerConn = "";
let localStream: MediaStream | null = null;
let pendingIce: RTCIceCandidateInit[] = [];

const sid = () => Math.random().toString(36).slice(2, 10);
function send(room: string, to: string, data: Record<string, unknown>, conn = peerConn) {
  socket.send({ type: "rtc", room, to, ...(conn ? { to_conn: conn } : {}), data: { k: "rd", ...data } });
}

/** Pedir ver (y opcionalmente controlar) la pantalla de alguien. */
export function askRemote(room: string, peer: string, mode: RdMode) {
  if (st.session) return toast("Ya hay una sesión de escritorio remoto");
  const id = sid();
  peerConn = "";
  set({ waiting: { sid: id, peer, room } });
  send(room, peer, { a: "ask", sid: id, mode }, "");
  setTimeout(() => st.waiting?.sid === id && (set({ waiting: null }), toast("Sin respuesta a la solicitud de escritorio remoto")), 45_000);
}
/** Ofrecer mi pantalla (y opcionalmente el control) a alguien. */
export function offerRemote(room: string, peer: string, mode: RdMode) {
  if (!canShare()) return toast("Compartir la pantalla solo funciona en PC");
  if (mode === "control" && !canHostControl()) return toast("Para dar el control usa la app de PC de SquadCore");
  if (st.session) return toast("Ya hay una sesión de escritorio remoto");
  const id = sid();
  peerConn = "";
  set({ waiting: { sid: id, peer, room } });
  send(room, peer, { a: "offer", sid: id, mode }, "");
  setTimeout(() => st.waiting?.sid === id && (set({ waiting: null }), toast("Sin respuesta al ofrecimiento")), 45_000);
}

/** Responder a una solicitud. Para "ask": allowControl decide si también doy el control. */
export async function answerRemote(accept: boolean, allowControl = false) {
  const inc = st.incoming;
  if (!inc) return;
  set({ incoming: null });
  peerConn = inc.conn;
  if (!accept) return send(inc.room, inc.from, { a: "deny", sid: inc.sid });
  if (inc.kind === "ask") {
    // yo comparto
    const ok = await startHost(inc.room, inc.from, inc.sid, allowControl && inc.mode === "control");
    if (!ok) send(inc.room, inc.from, { a: "deny", sid: inc.sid, why: "cancelado" });
  } else {
    // la otra persona comparte: le aviso que acepto y espero su conexión
    set({ session: { sid: inc.sid, room: inc.room, peer: inc.from, role: "viewer", control: inc.mode === "control", stream: null, state: "conectando" } });
    send(inc.room, inc.from, { a: "accept", sid: inc.sid });
  }
}

async function startHost(room: string, peer: string, id: string, control: boolean): Promise<boolean> {
  try {
    localStream = hasAndroidScreen()
      ? await androidScreenStream(1280, 15)
      : await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 30, max: 60 }, width: { max: 2560 }, height: { max: 1440 } }, audio: false } as DisplayMediaStreamOptions);
  } catch {
    return false;
  }
  const track = localStream.getVideoTracks()[0]!;
  track.contentHint = "detail";
  // el control solo tiene sentido compartiendo la pantalla completa (las coordenadas son de la pantalla)
  const surface = (track.getSettings() as any).displaySurface;
  if (control && surface && surface !== "monitor") {
    control = false;
    toast("El control remoto solo funciona compartiendo la pantalla completa: compartirás solo la vista");
  }
  track.onended = () => endRemote();
  set({ session: { sid: id, room, peer, role: "host", control, stream: localStream, state: "conectando" }, waiting: null });
  await makePc(room, peer, true);
  pc!.addTrack(track, localStream);
  const tx = pc!.getTransceivers()[0];
  try {
    const caps = RTCRtpSender.getCapabilities?.("video")?.codecs || [];
    tx?.setCodecPreferences([...caps].sort((a, b) => Number(b.mimeType === "video/H264") - Number(a.mimeType === "video/H264")));
  } catch {
    /* */
  }
  dc = pc!.createDataChannel("ctl", { ordered: true });
  dc.onmessage = (e) => onControl(e.data);
  const o = await pc!.createOffer();
  await pc!.setLocalDescription(o);
  send(room, peer, { a: "sdp", sid: id, sdp: pc!.localDescription, control });
  const p = pc!.getSenders()[0]?.getParameters();
  if (p?.encodings?.[0]) {
    p.encodings[0].maxBitrate = 6_000_000;
    (p as any).degradationPreference = "maintain-resolution";
    void pc!.getSenders()[0]!.setParameters(p).catch(() => {});
  }
  playSfx("rec", true);
  return true;
}

async function makePc(room: string, peer: string, host: boolean) {
  pc?.close();
  pendingIce = [];
  pc = new RTCPeerConnection({ iceServers: await iceServers() });
  pc.onicecandidate = (e) => e.candidate && send(room, peer, { a: "ice", sid: st.session?.sid, c: e.candidate.toJSON() });
  pc.onconnectionstatechange = () => {
    const s = pc?.connectionState || "";
    if (st.session) set({ session: { ...st.session, state: s === "connected" ? "conectado" : s === "failed" ? "falló" : s } });
    if (s === "failed" || s === "closed") endRemote(false);
  };
  if (!host) {
    pc.ontrack = (e) => st.session && set({ session: { ...st.session, stream: e.streams[0] || new MediaStream([e.track]) } });
    pc.ondatachannel = (e) => {
      dc = e.channel;
    };
  }
}

/** Terminar (cualquiera de los dos). */
export function endRemote(notify = true) {
  const w = st.waiting;
  if (w) {
    if (notify) send(w.room, w.peer, { a: "end", sid: w.sid }, "");
    set({ waiting: null });
  }
  const s = st.session;
  if (s && notify) send(s.room, s.peer, { a: "end", sid: s.sid });
  localStream?.getTracks().forEach((t) => t.stop());
  localStream = null;
  dc?.close();
  dc = null;
  pc?.close();
  pc = null;
  if (s?.role === "host" && canHostControl()) void import("@tauri-apps/api/core").then(({ invoke }) => invoke("rd_stop").catch(() => {}));
  if (s) {
    set({ session: null });
    toast("🖥️ Escritorio remoto terminado");
  }
}
/** Quien comparte retira el control (sigue compartiendo solo la vista). */
export function revokeControl() {
  const s = st.session;
  if (!s || s.role !== "host") return;
  set({ session: { ...s, control: false } });
  send(s.room, s.peer, { a: "control", sid: s.sid, on: false });
  if (canHostControl()) void import("@tauri-apps/api/core").then(({ invoke }) => invoke("rd_stop").catch(() => {}));
}

// ---------------- control: lado de quien mira ----------------
let batch: unknown[] = [];
let flushQueued = false;
export function sendControl(ev: Record<string, unknown>) {
  if (!dc || dc.readyState !== "open" || !st.session?.control) return;
  // los movimientos se agrupan por cuadro; solo vale el último
  if (ev.t === "m" && batch.length && (batch[batch.length - 1] as any).t === "m") batch[batch.length - 1] = ev;
  else batch.push(ev);
  if (!flushQueued) {
    flushQueued = true;
    requestAnimationFrame(() => {
      flushQueued = false;
      if (batch.length && dc?.readyState === "open") dc.send(JSON.stringify(batch));
      batch = [];
    });
  }
}

// ---------------- control: lado de quien comparte ----------------
let invokeFn: ((cmd: string, args: unknown) => Promise<unknown>) | null = null;
async function onControl(raw: string) {
  const s = st.session;
  if (!s || s.role !== "host" || !s.control || !canHostControl()) return;
  let evs: unknown[];
  try {
    evs = JSON.parse(raw);
  } catch {
    return;
  }
  if (!Array.isArray(evs) || evs.length > 200) return;
  if (!invokeFn) invokeFn = (await import("@tauri-apps/api/core")).invoke as any;
  await invokeFn!("rd_input", { events: evs }).catch(() => {});
}

// ---------------- señalización ----------------
socket.on(async (ev: any) => {
  if (ev.type !== "rtc" || ev.data?.k !== "rd") return;
  const d = ev.data;
  const me = getState().me?.id;
  if (!me || ev.from === me) return;
  switch (d.a) {
    case "ask":
    case "offer":
      if (st.session || st.incoming) return send(ev.room, ev.from, { a: "deny", sid: d.sid, why: "ocupado" }, ev.from_conn);
      set({ incoming: { sid: d.sid, room: ev.room, from: ev.from, conn: ev.from_conn, kind: d.a, mode: d.mode === "control" ? "control" : "view" } });
      playSfx("ring", true);
      break;
    case "deny":
      if (st.waiting?.sid === d.sid) {
        set({ waiting: null });
        toast(d.why === "ocupado" ? "Esa persona ya está en otra sesión" : "🖥️ No aceptó la solicitud");
      }
      if (st.incoming?.sid === d.sid) set({ incoming: null });
      break;
    case "accept":
      // aceptó mi ofrecimiento: comparto
      if (st.waiting?.sid === d.sid) {
        peerConn = ev.from_conn;
        const ok = await startHost(ev.room, ev.from, d.sid, offeredMode === "control");
        if (!ok) send(ev.room, ev.from, { a: "end", sid: d.sid });
      }
      break;
    case "sdp":
      if (d.sdp.type === "offer") {
        // soy quien mira
        peerConn = ev.from_conn;
        if (!st.session) set({ session: { sid: d.sid, room: ev.room, peer: ev.from, role: "viewer", control: !!d.control, stream: null, state: "conectando" }, waiting: null });
        else set({ session: { ...st.session, control: !!d.control } });
        await makePc(ev.room, ev.from, false);
        await pc!.setRemoteDescription(d.sdp);
        for (const c of pendingIce) await pc!.addIceCandidate(c).catch(() => {});
        pendingIce = [];
        const a = await pc!.createAnswer();
        await pc!.setLocalDescription(a);
        send(ev.room, ev.from, { a: "sdp", sid: d.sid, sdp: pc!.localDescription });
      } else if (pc) {
        await pc.setRemoteDescription(d.sdp);
        for (const c of pendingIce) await pc.addIceCandidate(c).catch(() => {});
        pendingIce = [];
      }
      break;
    case "ice":
      if (pc?.remoteDescription) await pc.addIceCandidate(d.c).catch(() => {});
      else pendingIce.push(d.c);
      break;
    case "control":
      if (st.session) set({ session: { ...st.session, control: !!d.on } });
      if (!d.on) toast("🖥️ Ya no tienes el control (solo vista)");
      break;
    case "end":
      if (st.session?.sid === d.sid) endRemote(false);
      if (st.incoming?.sid === d.sid) set({ incoming: null });
      break;
  }
});

// recuerda el modo que ofrecí (para cuando acepten)
let offeredMode: RdMode = "view";
const _offer = offerRemote;
export function offerRemoteWith(room: string, peer: string, mode: RdMode) {
  offeredMode = mode;
  _offer(room, peer, mode);
}

// atajo de emergencia en PC: Ctrl+Shift+F12 corta la sesión
if (canHostControl()) {
  void import("@tauri-apps/plugin-global-shortcut")
    .then(({ register }) =>
      register("CommandOrControl+Shift+F12", (e: any) => {
        if (e?.state === "Pressed" && st.session?.role === "host") endRemote();
      }),
    )
    .catch(() => {});
}
