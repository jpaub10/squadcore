// 🔔 Notificaciones en todas las plataformas.
// - Web/PWA: Web Push (VAPID) desde el servidor; el service worker muestra la notificación y al
//   pulsarla avisa a la pestaña abierta para que abra ese chat. Si no hay suscripción push, se
//   muestra una notificación local mientras la pestaña esté en segundo plano.
// - Tauri (Windows/Linux/macOS/Android): tauri-plugin-notification. En escritorio la ventana se
//   queda en la bandeja al cerrarla, así el WebSocket sigue vivo y avisa al instante.
//   En Android se crea el canal "SquadCore Mensajes" (importancia alta).
import { api, isTauri } from "./api";
import { enablePush, pushStatus, pushSupported } from "./push";
import type { Message, Room, User } from "./types";

export type NotifyMode = "detailed" | "discreet" | "off";

let pushOn = false;
let lastNotified: { room: string; at: number } | null = null;
let opener: (room: string) => void = () => {};

// ---- 13. agrupado por chat (estilo WhatsApp) + acciones rápidas ----
export type NotifyActions = { reply: (room: string, text: string) => Promise<unknown>; read: (room: string) => Promise<unknown> };
let actions: NotifyActions | null = null;
/** Últimas líneas por chat mientras sigan sin leer: una sola notificación expandible por chat. */
const stacks = new Map<string, { lines: string[]; at: number }>();
const MAX_LINES = 6;
function stackLine(room: string, line: string) {
  const prev = stacks.get(room);
  // si pasaron 20 min sin mensajes de ese chat, empieza un paquete nuevo
  const lines = prev && Date.now() - prev.at < 20 * 60_000 ? [...prev.lines, line].slice(-MAX_LINES) : [line];
  const count = (prev && Date.now() - prev.at < 20 * 60_000 ? (prev as any).count || prev.lines.length : 0) + 1;
  const st = { lines, at: Date.now(), count };
  stacks.set(room, st);
  return st;
}
/** id numérico estable por chat (Android reemplaza la notificación anterior del mismo chat). */
const idFor = (room: string) => {
  let h = 0;
  for (const c of room) h = (h * 31 + c.charCodeAt(0)) | 0;
  return 100000 + (Math.abs(h) % 800000);
};
const MSG_ACTION_TYPE = "sc-msg";
/** Quita la notificación de un chat (al leerlo aquí o desde otra pestaña/dispositivo). */
export async function dismissRoomNotif(room: string) {
  stacks.delete(room);
  try {
    if (isTauri) {
      const n = await tauri();
      await n.removeActive?.([{ id: idFor(room) }] as any).catch(() => {});
      return;
    }
    const reg = await navigator.serviceWorker?.getRegistration();
    for (const n of (await reg?.getNotifications({ tag: `room:${room}` })) || []) n.close();
  } catch {
    /* sin permisos / sin SW */
  }
}
async function runAction(kind: string, room: string, text?: string | null) {
  if (!room || !actions) return false;
  if (kind === "read") {
    await actions.read(room).catch(() => {});
    void dismissRoomNotif(room);
    return true;
  }
  if (kind === "reply") {
    const t = (text || "").trim();
    if (!t) return false; // sin texto: se abre el chat para escribir
    try {
      await actions.reply(room, t);
      await actions.read(room).catch(() => {});
      void dismissRoomNotif(room);
    } catch {
      opener(room); // no se pudo enviar (p. ej. llaves bloqueadas): abrir el chat
    }
    return true;
  }
  return false;
}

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

/** Notificación de prueba en ESTE dispositivo. Web: la envía el servidor por Web Push (prueba real de punta a punta). */
export async function testNotify(): Promise<string> {
  const title = "SquadCore";
  const body = "🔔 ¡Listo! Así te avisaremos cuando te escriban";
  if (isTauri) {
    const n = await tauri();
    n.sendNotification({ title, body, channelId: isAndroid ? "messages" : undefined } as any);
    return "Notificación de prueba enviada";
  }
  if (pushOn) {
    const r = await api<{ sent: number; devices: number }>("/api/push/test", { method: "POST" });
    if (r.sent > 0) return `Push de prueba enviado por el servidor (${r.sent}/${r.devices} dispositivo${r.devices === 1 ? "" : "s"})`;
  }
  const reg = await navigator.serviceWorker?.getRegistration();
  if (reg) await reg.showNotification(title, { body, icon: "/icons/icon-192.png", tag: "sc-test" });
  else new Notification(title, { body });
  return "Notificación local de prueba (el push del servidor no respondió)";
}

/** Pide permiso, activa el push (web) y manda una prueba. Para el botón "🔔 Activar Notificaciones". */
export async function activateNotify(vapid: string): Promise<{ ok: boolean; msg: string }> {
  const ok = await requestNotify();
  if (!ok) return { ok: false, msg: "No se concedió el permiso de notificaciones" };
  if (!isTauri && pushSupported() && vapid) {
    try {
      await enablePush(vapid);
      pushOn = true;
    } catch {
      /* sin push: quedan las locales con la app abierta */
    }
  }
  localStorage.setItem("sc_notif_asked", "1");
  return { ok: true, msg: await testNotify() };
}

/** Web: ¿mostrar la tarjeta "Activar notificaciones"? (el navegador exige un toque para pedir permiso) */
export function shouldPromptNotify(): boolean {
  if (isTauri || localStorage.getItem("sc_notif_prompt") === "no") return false;
  if (!("Notification" in window)) return /iphone|ipad/i.test(navigator.userAgent) && localStorage.getItem("sc_notif_prompt") !== "ios";
  return Notification.permission === "default";
}

/** Arranque: recuerda si hay push web, prepara canales y escucha los toques en notificaciones. */
export async function initNotify(openRoom: (room: string) => void, quick?: NotifyActions) {
  opener = openRoom;
  actions = quick ?? null;
  if (isTauri) {
    try {
      const n = await tauri();
      if (isAndroid)
        await n
          .registerActionTypes([{ id: MSG_ACTION_TYPE, actions: [{ id: "reply", title: "Responder", input: true }, { id: "read", title: "Marcar como leído" }] }])
          .catch(() => {});
      if (await n.isPermissionGranted()) await setupChannel();
      // APK / escritorio: pedir el permiso automáticamente la primera vez (diálogo del sistema en Android 13+) y probar
      else if (!localStorage.getItem("sc_notif_asked")) {
        localStorage.setItem("sc_notif_asked", "1");
        window.setTimeout(async () => {
          if (await requestNotify().catch(() => false)) testNotify().catch(() => {});
        }, 2500);
      }
      // móvil: el toque llega como "action" con nuestro extra
      await n.onAction(async (a: any) => {
        const room = a?.extra?.room || a?.notification?.extra?.room;
        if (room && (a?.actionId === "reply" || a?.actionId === "read") && (await runAction(a.actionId, room, a.inputValue))) return;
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
      // acciones rápidas que el service worker no puede hacer solo (responder exige cifrar E2EE aquí)
      if (e.data?.type === "notif-action" && e.data.room) void runAction(e.data.action, e.data.room, e.data.text).then((ok) => ok || opener(e.data.room));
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
  const text = m.lock ? "🔐 Mensaje con clave" : m.sec === "nokey" || m.sec === "bad" || !m.text ? (m.attachments?.length ? "📎 Archivo" : "🔒 Mensaje cifrado") : m.text;
  const body = mode === "discreet" ? `Nuevo mensaje de ${name}` : text.slice(0, 180);
  lastNotified = { room: room.id, at: Date.now() };
  // paquete del chat: "Ana (3 mensajes)" con las últimas líneas al expandir
  const st = stackLine(room.id, mode === "discreet" ? body : room.kind === "group" ? `${name}: ${body}` : body);
  const many = st.count > 1;
  const gTitle = many ? `${room.kind === "group" ? `#${room.name}` : title} (${st.count} mensajes)` : title;
  const gBody = many ? st.lines.join("\n") : body;

  if (isTauri) {
    try {
      const n = await tauri();
      n.sendNotification(
        isAndroid
          ? ({ id: idFor(room.id), title: gTitle, body, ...(many ? { inboxLines: st.lines, summary: `${st.count} mensajes` } : {}), channelId: "messages", group: room.id, actionTypeId: MSG_ACTION_TYPE, extra: { room: room.id }, autoCancel: true } as any)
          : ({ title: gTitle, body: gBody, group: room.id, extra: { room: room.id }, autoCancel: true } as any),
      );
    } catch {
      /* sin plugin */
    }
    return;
  }
  const reg = await navigator.serviceWorker?.getRegistration();
  const opts: NotificationOptions & { renotify?: boolean; actions?: { action: string; title: string; type?: string; placeholder?: string }[] } = {
    body: gBody,
    tag: `room:${room.id}`,
    renotify: true,
    icon: author?.avatar_url || "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    data: { url: `/?room=${room.id}`, room: room.id, lines: st.lines, count: st.count, title },
    actions: [
      { action: "reply", title: "Responder", type: "text", placeholder: "Escribe una respuesta…" },
      { action: "read", title: "Marcar como leído" },
    ],
  };
  if (reg) await reg.showNotification(gTitle, opts);
  else {
    const { actions: _a, ...plain } = opts;
    const n = new Notification(gTitle, plain);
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
