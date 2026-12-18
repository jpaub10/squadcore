// 🔔 Ajustes de notificaciones: permiso del dispositivo, push web y modo detallado/discreto.
import { useEffect, useState } from "react";
import { isTauri } from "../lib/api";
import { activateNotify, notifyPermission, testNotify } from "../lib/notify";
import { errMsg, toast, updatePrefs, useApp } from "../lib/store";
import { Icon } from "./Icon";

const MODES: ["detailed" | "discreet" | "off", string, string][] = [
  ["detailed", "📝 Detallado", "Nombre + texto del mensaje (descifrado en tu dispositivo)"],
  ["discreet", "🕶️ Discreto", "Solo “Nuevo mensaje de Crespo”, sin contenido"],
  ["off", "🔕 Apagado", "Ninguna notificación"],
];

export function NotifyPanel({ push, togglePush }: { push: string; togglePush: () => Promise<void> }) {
  const prefs = useApp((s) => s.prefs);
  const rooms = useApp((s) => s.rooms);
  const [perm, setPerm] = useState<string>("…");
  useEffect(() => {
    notifyPermission().then(setPerm);
  }, []);
  const mode = prefs.notify || "detailed";
  const muted = (prefs.muted || []).filter((id) => rooms[id]);
  const active = isTauri ? perm === "granted" : push === "on" || perm === "granted";

  const vapid = useApp((s) => s.vapid);
  async function activate() {
    try {
      const r = await activateNotify(vapid);
      setPerm(await notifyPermission());
      toast(r.ok ? `🔔 ${r.msg}` : r.msg);
    } catch (e) {
      toast(errMsg(e));
    }
  }

  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`rounded px-2 py-0.5 text-xs ${active ? "bg-accent/20 text-accent" : perm === "denied" ? "bg-red-500/15 text-red-400" : "bg-panel2 text-mute"}`}>
          {active ? "● Activas en este dispositivo" : perm === "denied" ? "● Bloqueadas" : perm === "unsupported" && push === "unsupported" ? "● No disponibles" : "● Inactivas"}
        </span>
        {!active && perm !== "denied" && (
          <button className="sc-btn btn btn-accent" onClick={activate}>
            <Icon name="bell" className="sc-lead" /> Activar Notificaciones
          </button>
        )}
        {active && (
          <button className="sc-btn btn btn-ghost text-xs" onClick={() => testNotify().then((m) => toast(`🔔 ${m}`)).catch((e) => toast(errMsg(e)))}>
            Enviar notificación de prueba
          </button>
        )}
        {!isTauri && push === "on" && (
          <button className="sc-btn btn btn-ghost text-xs" onClick={togglePush}>
            Desactivar push en este navegador
          </button>
        )}
      </div>
      {perm === "denied" && <p className="text-xs text-mute">Las bloqueaste: actívalas en la configuración del sitio (candado de la barra de direcciones) o en Ajustes del sistema → Apps → SquadCore.</p>}
      {!isTauri && push === "unsupported" && (
        <p className="text-xs text-mute">Web Push no disponible aquí. En iPhone: Compartir → “Añadir a pantalla de inicio” y abre SquadCore desde el icono.</p>
      )}

      <div>
        <div className="mb-1 text-xs text-mute">Contenido de la notificación</div>
        <div className="flex flex-wrap gap-2">
          {MODES.map(([id, label, hint]) => (
            <button key={id} title={hint} className={`sc-btn btn px-3 text-xs ${mode === id ? "btn-accent" : "btn-ghost"}`} onClick={() => updatePrefs({ notify: id })}>
              {label}
            </button>
          ))}
        </div>
        <p className="mt-1 text-[11px] text-mute">
          {MODES.find((m) => m[0] === mode)?.[2]}. Con la app cerrada, el push del servidor nunca lleva texto de chats cifrados (el servidor no puede leerlo): muestra
          “🔒 Nuevo mensaje de …”.
        </p>
      </div>

      {muted.length > 0 && (
        <div>
          <div className="mb-1 text-xs text-mute">Chats silenciados (🔕 desde la cabecera de cada chat)</div>
          <div className="flex flex-wrap gap-1.5">
            {muted.map((id) => (
              <button key={id} className="sc-btn btn btn-ghost px-2 text-xs" onClick={() => updatePrefs({ muted: (prefs.muted || []).filter((x) => x !== id) })}>
                🔕 {rooms[id].kind === "group" ? `#${rooms[id].name}` : rooms[id].name || "chat"} ✕
              </button>
            ))}
          </div>
        </div>
      )}
      <p className="text-[11px] text-mute">
        {isTauri
          ? "Escritorio: al cerrar la ventana SquadCore queda en la bandeja del sistema y sigue avisando (clic derecho en el icono → Salir para cerrarla del todo). Android: notificaciones mientras la app esté abierta o en segundo plano reciente; al volver se pone al día sola."
          : "Las notificaciones llegan aunque la pestaña esté cerrada (Chrome, Edge, Firefox, Android y iPhone con la app instalada)."}
      </p>
    </div>
  );
}
