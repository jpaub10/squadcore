// 📞 Llamadas en segundo plano.
// Android (APK): notificación fija con Silenciar/Colgar (servicio en primer plano: la llamada no se
// corta con la pantalla bloqueada), llamada entrante a pantalla completa con el teléfono bloqueado
// y burbuja flotante sobre otras apps. Ver src-tauri/android/ScCall.kt.
// Web/PC: burbuja flotante dentro de la app (componente CallBubble) y mini ventana siempre encima
// (Picture-in-Picture de documento, donde el navegador lo permita).
import { errMsg, getState, markRead, openRoom, sendChat, setView, toast } from "./store";
import { bearer, serverUrl } from "./api";
import { declineCall, joinVoice, leaveVoice, subscribeVoice, toggleMute, voiceState } from "./voice";
import { roomTitle } from "./util";

type Bridge = {
  start(t: string, x: string): void;
  update(t: string, x: string, muted: boolean): void;
  stop(): void;
  incoming(from: string, video: boolean): void;
  cancelIncoming(): void;
  bubble(show: boolean): void;
  overlayAllowed(): boolean;
  openOverlaySettings(): void;
  pending?(): string;
  listen?(base: string, token: string): void;
  unlisten?(): void;
  listening?(): boolean;
  status?(): string;
  askNotif?(): void;
  openFsiSettings?(): void;
  askBattery?(): void;
  openAppSettings?(): void;
  openAppNotifSettings?(): void;
};

// ---------------- Android: recibir llamadas con la app cerrada ----------------
const LKEY = "sc_bg_listen";
export const bgListenOn = () => localStorage.getItem(LKEY) !== "0";
export function setBgListen(on: boolean) {
  localStorage.setItem(LKEY, on ? "1" : "0");
  syncListen();
}
export function syncListen() {
  const B = callBridge();
  if (!B?.listen) return;
  const t = bearer();
  if (bgListenOn() && t && getState().me) B.listen(serverUrl(), t);
  else B.unlisten?.();
}
export interface AndroidStatus {
  notif: boolean;
  fsi: boolean;
  battery: boolean;
  overlay: boolean;
  listening: boolean;
  maker: string;
  model: string;
  sdk: number;
}
export function androidStatus(): AndroidStatus | null {
  try {
    const s = callBridge()?.status?.();
    return s ? (JSON.parse(s) as AndroidStatus) : null;
  } catch {
    return null;
  }
}
/** Contestar / abrir un chat tocado en una notificación nativa. */
function takePending() {
  const raw = callBridge()?.pending?.();
  if (!raw) return;
  try {
    const p = JSON.parse(raw) as { room: string; action: string; video: boolean; text?: string };
    setView("chat");
    openRoom(p.room);
    if (p.action === "reply" && p.text) {
      // respuesta escrita en la notificación: se envía cifrada en cuanto el chat esté cargado
      const text = p.text;
      const go = (n: number) => {
        if (getState().rooms[p.room]) void sendChat(p.room, text, null).then(() => markRead(p.room)).catch((e) => toast(`No se envió tu respuesta: ${errMsg(e)}`));
        else if (n < 60) setTimeout(() => go(n + 1), 250);
      };
      go(0);
    }
    if (p.action === "answer") {
      // esperar a estar conectados al servidor antes de entrar a la llamada
      const go = (n: number) => {
        if (getState().rooms[p.room]) void joinVoice(p.room, { video: p.video });
        else if (n < 40) setTimeout(() => go(n + 1), 250);
      };
      go(0);
    }
  } catch {
    /* */
  }
}
export const callBridge = (): Bridge | undefined => (window as any).SCCall;

const BKEY = "sc_call_bubble";
export const bubbleOn = () => localStorage.getItem(BKEY) !== "0";
export function setBubbleOn(v: boolean) {
  localStorage.setItem(BKEY, v ? "1" : "0");
  if (v && callBridge() && !callBridge()!.overlayAllowed()) callBridge()!.openOverlaySettings();
}

let started = false;
export function initCallBackground() {
  syncListen();
  takePending();
  if (started) return;
  started = true;
  let inCall = "";
  let ringing = "";
  let sig = "";
  subscribeVoice(() => {
    const v = voiceState();
    const B = callBridge();
    const st = getState();
    // llamada en curso
    if (v.current && !inCall) {
      inCall = v.current;
      const r = st.rooms[v.current];
      B?.start(r ? roomTitle(r, st.users, st.me?.id) : "SquadCore", "Llamada en curso · toca para volver");
    } else if (!v.current && inCall) {
      inCall = "";
      B?.stop();
      closePip();
    }
    if (v.current && B) {
      const n = Object.keys(v.peers).length;
      const s = `${v.muted}|${n}`;
      if (s !== sig) {
        sig = s;
        const r = st.rooms[v.current];
        B.update(r ? roomTitle(r, st.users, st.me?.id) : "SquadCore", `${n ? `${n + 1} en la llamada` : "Esperando…"}${v.muted ? " · 🔇 silenciado" : ""}`, v.muted);
      }
    }
    // llamada entrante (se ve aunque el teléfono esté bloqueado)
    const ring = v.ringing ? `${v.ringing.room}` : "";
    if (ring && ring !== ringing) {
      ringing = ring;
      const from = st.users[v.ringing!.from]?.display_name || "Alguien";
      if (document.visibilityState !== "visible") B?.incoming(from, v.ringing!.video);
    } else if (!ring && ringing) {
      ringing = "";
      B?.cancelIncoming();
    }
  });
  window.addEventListener("sc-call", (e: Event) => {
    const t = (e as CustomEvent).detail?.type;
    const v = voiceState();
    if (t === "pending") takePending();
    else if (t === "mute") toggleMute();
    else if (t === "hangup") leaveVoice();
    else if (t === "answer" && v.ringing) void joinVoice(v.ringing.room, { video: v.ringing.video });
    else if (t === "decline") declineCall();
  });
  document.addEventListener("visibilitychange", () => {
    const B = callBridge();
    const v = voiceState();
    if (!B) return;
    if (document.visibilityState === "hidden") {
      if (v.current && bubbleOn()) B.bubble(true);
      if (v.ringing) B.incoming(getState().users[v.ringing.from]?.display_name || "Alguien", v.ringing.video);
    } else {
      B.bubble(false);
    }
  });
}

// ---------------- mini ventana siempre encima (PC / web) ----------------
let pipWin: Window | null = null;
export const canPip = () => "documentPictureInPicture" in window && !callBridge();
function closePip() {
  pipWin?.close();
  pipWin = null;
}
export async function openPip() {
  if (!canPip()) return;
  if (pipWin) return pipWin.focus();
  const w: Window = await (window as any).documentPictureInPicture.requestWindow({ width: 300, height: 120 });
  pipWin = w;
  const d = w.document;
  d.body.style.cssText = "margin:0;font:13px system-ui,sans-serif;background:#0b141a;color:#e9edef;display:flex;flex-direction:column;height:100vh";
  d.body.innerHTML = `<div id="t" style="padding:8px 10px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis"></div>
  <div id="p" style="padding:0 10px;flex:1;display:flex;gap:6px;flex-wrap:wrap;align-content:flex-start"></div>
  <div style="display:flex;gap:6px;padding:8px">
    <button id="m" style="flex:1;border:0;border-radius:8px;padding:6px;background:#202c33;color:#fff;cursor:pointer"></button>
    <button id="h" style="flex:1;border:0;border-radius:8px;padding:6px;background:#e5484d;color:#fff;cursor:pointer">Colgar</button>
  </div>`;
  d.getElementById("m")!.onclick = () => toggleMute();
  d.getElementById("h")!.onclick = () => leaveVoice();
  const render = () => {
    if (!pipWin) return;
    const v = voiceState();
    const st = getState();
    const r = v.current ? st.rooms[v.current] : null;
    d.getElementById("t")!.textContent = `📞 ${r ? roomTitle(r, st.users, st.me?.id) : "Llamada"}`;
    d.getElementById("m")!.textContent = v.muted ? "🎤 Activar" : "🔇 Silenciar";
    const members = (v.current && v.rooms[v.current]) || [];
    d.getElementById("p")!.innerHTML = members
      .map((m) => {
        const name = (st.users[m.user_id]?.display_name || "…").split(" ")[0]!.replace(/[<>&"]/g, "");
        const sp = v.speaking[m.vid];
        return `<span style="padding:2px 8px;border-radius:99px;background:${sp ? "#00a884" : "#202c33"}">${m.muted ? "🔇 " : ""}${name}</span>`;
      })
      .join("");
  };
  const unsub = subscribeVoice(render);
  render();
  w.addEventListener("pagehide", () => {
    unsub();
    pipWin = null;
  });
}
