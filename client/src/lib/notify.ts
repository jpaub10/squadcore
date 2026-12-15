// 🔔 Notificaciones en todas las plataformas.
// - Web/PWA: Web Push (VAPID) desde el servidor; el service worker muestra la notificación y al
//   pulsarla avisa a la pestaña abierta para que abra ese chat. Si no hay suscripción push, se
//   muestra una notificación local mientras la pestaña esté en segundo plano.
// - Tauri (Windows/Linux/macOS/Android): tauri-plugin-notification. En escritorio la ventana se
//   queda en la bandeja al cerrarla, así el WebSocket sigue vivo y avisa al instante.
//   En Android se crea el canal "SquadCore Mensajes" (importancia alta).
import { isTauri } from "./api";
import { pushStatus } from "./push";
import type { Message, Room, User } from "./types";

export type NotifyMode = "detailed" | "discreet" | "off";

let pushOn = false;
let lastNotified: { room: string; at: number } | null = null;
let opener: (room: string) => void = () => {};

type TauriNotif = typeof import("@tauri-apps/plugin-notification");
let tauriMod: Promise<TauriNotif> | null = null;
const tauri = () => (tauriMod ??= import("@tauri-apps/plugin-notification"));
const isAndroid = /android/i.test(navigator.userAgent);

/** Estado del permiso en este dispositivo. */
export async function notifyPermission(): Promise<"granted" | "denied" | "default" | "unsupported"> {
  if (isTauri) {
    try {
      return (await (await tauri()).isPermissionGranted()) ? "granted" : "default";
    } catch {
      return "unsupported";
    }
  }
  if (!("Notification" in window)) return "unsupported";
  return Notification.permission;
}

/** Pide permiso (en Android 13+ muestra el diálogo POST_NOTIFICATIONS) y prepara el canal. */
export async function requestNotify(): Promise<boolean> {
  if (isTauri) {
    const n = await tauri();
    let ok = await n.isPermissionGranted();
    if (!ok) ok = (await n.requestPermission()) === "granted";
    if (ok) await setupChannel();
    return ok;
  }
  if (!("Notification" in window)) return false;
  return (await Notification.requestPermission()) === "granted";
}

async function setupChannel() {
  if (!isTauri || !isAndroid) return;
  try {
    const n = await tauri();
    await n.createChannel({
      id: "messages",
      name: "SquadCore Mensajes",
      description: "Mensajes nuevos de tus chats y salas",
      importance: n.Importance.High,
      visibility: n.Visibility.Private,
      vibration: true,
      lights: true,
    });
  } catch {
    /* el canal ya existe o la plataforma no lo usa */
  }
}

/** Arranque: recuerda si hay push web, prepara canales y escucha los toques en notificaciones. */
export async function initNotify(openRoom: (room: string) => void) {
  opener = openRoom;
  if (isTauri) {
    try {
      const n = await tauri();
      if (await n.isPermissionGranted()) await setupChannel();
      // móvil: el toque llega como "action" con nuestro extra
      await n.onAction((a: any) => {
        const room = a?.extra?.room || a?.notification?.extra?.room;
        if (room) opener(room);
      }).catch(() => {});
    } catch {
      /* plugin no disponible */
    }
    // escritorio: al volver a la ventana justo después de una notificación, abrir ese chat
    window.addEventListener("focus", () => {
      if (lastNotified && Date.now() - lastNotified.at < 90_000) opener(lastNotified.room);
      lastNotified = null;
    });
  } else {
    pushOn = (await pushStatus().catch(() => "off")) === "on";
    navigator.serviceWorker?.addEventListener("message", (e) => {
      if (e.data?.type === "open-room" && e.data.room) opener(e.data.room);
    });
  }
  // enlace directo /?room=<id> (notificación con la app cerrada)
  const q = new URLSearchParams(location.search).get("room");
  if (q) {
    history.replaceState(null, "", location.pathname);
    window.setTimeout(() => opener(q), 300);
  }
}

export function setPushOn(v: boolean) {
  pushOn = v;
}

/** Decide y muestra la notificación local de un mensaje entrante. */
export async function notifyMessage(m: Message, room: Room, users: Record<string, User>, meId: string, mode: NotifyMode, muted: string[], activeVisible: boolean) {
  if (m.author_id === meId && !m.bot) return;
  if (mode === "off" || muted.includes(room.id)) return;
  if (activeVisible) return;
  const focused = document.visibilityState === "visible" && document.hasFocus();
  if (focused) return;
  // en la web con push activo ya avisa el service worker (mismo tag: no se duplica)
  if (!isTauri && pushOn) return;
  if ((await notifyPermission()) !== "granted") return;

  const author = users[m.author_id];
  const name = author?.display_name || "Alguien";
  const title = room.kind === "group" ? `${name} en #${room.name}` : room.kind === "self" ? "Yo a Yo" : name;
  const text = m.sec === "nokey" || m.sec === "bad" || !m.text ? (m.attachments?.length ? "📎 Archivo" : "🔒 Mensaje cifrado") : m.text;
  const body = mode === "discreet" ? `Nuevo mensaje de ${name}` : text.slice(0, 180);
  lastNotified = { room: room.id, at: Date.now() };

  if (isTauri) {
    try {
      const n = await tauri();
      n.sendNotification({ title, body, channelId: isAndroid ? "messages" : undefined, group: room.id, extra: { room: room.id }, autoCancel: true } as any);
    } catch {
      /* sin plugin */
    }
    return;
  }
  const reg = await navigator.serviceWorker?.getRegistration();
  const opts: NotificationOptions & { renotify?: boolean } = {
    body,
    tag: `room:${room.id}`,
    renotify: true,
    icon: author?.avatar_url || "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    data: { url: `/?room=${room.id}`, room: room.id },
  };
  if (reg) await reg.showNotification(title, opts);
  else {
    const n = new Notification(title, opts);
    n.onclick = () => {
      window.focus();
      opener(room.id);
      n.close();
    };
  }
}

/** "(3) SquadCore" en la pestaña / ventana. */
let lastTitle = "";
export function setUnreadTitle(count: number) {
  const t = count > 0 ? `(${count > 99 ? "99+" : count}) SquadCore` : "SquadCore";
  if (t === lastTitle) return;
  lastTitle = t;
  document.title = t;
  if (isTauri && !isAndroid) {
    import("@tauri-apps/api/window")
      .then(({ getCurrentWindow }) => getCurrentWindow().setTitle(t))
      .catch(() => {});
  }
}
