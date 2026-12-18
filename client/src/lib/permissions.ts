// 🔐 15. PermissionsManager: detecta la plataforma y pide (en orden y sin repetir) los permisos que SquadCore usa.
// - Android (APK): notificaciones → micrófono → cámara → fotos/videos, con los diálogos del sistema.
// - Escritorio (Tauri): notificaciones del sistema y micrófono/cámara del WebView.
// - Web/PWA: notificaciones (necesita un toque: solo desde el botón) y micrófono/cámara del navegador.
// Nada se pide dos veces sin que la persona lo pulse: el arranque automático solo ocurre una vez por dispositivo.
import { isTauri } from "./api";
import { requestNotify, notifyPermission } from "./notify";

export type Platform = "android" | "desktop" | "web";
export type PermKey = "notif" | "mic" | "camera" | "media";
export type PermState = "granted" | "denied" | "prompt" | "unsupported";
export type PermReport = Record<PermKey, PermState>;

export const PERM_LABEL: Record<PermKey, string> = {
  notif: "🔔 Notificaciones",
  mic: "🎙️ Micrófono",
  camera: "📷 Cámara",
  media: "🖼️ Fotos y videos",
};

type NativeBridge = { permStatus?(): string; askPerms?(keys: string): void; openAppSettings?(): void };
const bridge = (): NativeBridge | undefined => (window as any).SCCall;

export function platform(): Platform {
  if (isTauri && /android/i.test(navigator.userAgent)) return "android";
  if (isTauri) return "desktop";
  return "web";
}

async function browserPerm(name: "microphone" | "camera"): Promise<PermState> {
  if (!navigator.mediaDevices?.getUserMedia) return "unsupported";
  try {
    const r = await navigator.permissions?.query({ name: name as PermissionName });
    if (r) return r.state === "granted" ? "granted" : r.state === "denied" ? "denied" : "prompt";
  } catch {
    /* Firefox/Safari no conocen "microphone": se sabrá al pedirlo */
  }
  return "prompt";
}

/** Revisa sin pedir nada. */
export async function checkPermissions(): Promise<PermReport> {
  const p = platform();
  const B = bridge();
  if (p === "android" && B?.permStatus) {
    try {
      const o = JSON.parse(B.permStatus()) as Record<PermKey, boolean>;
      return { notif: o.notif ? "granted" : "prompt", mic: o.mic ? "granted" : "prompt", camera: o.camera ? "granted" : "prompt", media: o.media ? "granted" : "prompt" };
    } catch {
      /* puente viejo: seguir como web */
    }
  }
  const n = await notifyPermission();
  return {
    notif: n === "granted" ? "granted" : n === "denied" ? "denied" : n === "unsupported" ? "unsupported" : "prompt",
    mic: await browserPerm("microphone"),
    camera: await browserPerm("camera"),
    // en web/escritorio el selector de archivos no necesita permiso
    media: "granted",
  };
}

async function askMedia(audio: boolean, video: boolean): Promise<boolean> {
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio, video });
    s.getTracks().forEach((t) => t.stop());
    return true;
  } catch {
    return false;
  }
}

/** Pide en secuencia lo que falte. `withCamera`: la cámara solo si la persona lo quiere. */
export async function requestPermissions(opts: { withCamera?: boolean } = {}): Promise<PermReport> {
  const p = platform();
  const before = await checkPermissions();
  const want: PermKey[] = ["notif", "mic", ...(opts.withCamera ? (["camera"] as PermKey[]) : []), "media"];
  const missing = want.filter((k) => before[k] === "prompt");
  if (!missing.length) return before;
  const B = bridge();
  if (p === "android" && B?.askPerms) {
    B.askPerms(missing.join(","));
    // los diálogos del sistema son asíncronos: esperar a que la persona vuelva a la app
    await new Promise<void>((res) => {
      let done = false;
      const fin = () => {
        if (done) return;
        done = true;
        window.removeEventListener("focus", fin);
        document.removeEventListener("visibilitychange", onVis);
        window.setTimeout(res, 400);
      };
      const onVis = () => document.visibilityState === "visible" && fin();
      window.addEventListener("focus", fin);
      document.addEventListener("visibilitychange", onVis);
      window.setTimeout(fin, 30_000);
    });
    return checkPermissions();
  }
  if (missing.includes("notif")) await requestNotify().catch(() => false);
  const mic = missing.includes("mic");
  const cam = missing.includes("camera");
  if (mic || cam) await askMedia(mic, cam);
  return checkPermissions();
}

export function openSystemSettings() {
  bridge()?.openAppSettings?.();
}

const AUTO_KEY = "sc_perms_auto_v1";
/** Al iniciar sesión: en Android pide una sola vez por dispositivo (notificaciones, micro y archivos). */
export function autoPermissionsOnLogin() {
  if (platform() !== "android" || localStorage.getItem(AUTO_KEY)) return;
  localStorage.setItem(AUTO_KEY, String(Date.now()));
  // tras el diálogo de notificaciones que ya muestra la app (sc_notif_asked), sin solaparse
  window.setTimeout(() => void requestPermissions().catch(() => {}), 6000);
}
