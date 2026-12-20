import { useEffect, useState } from "react";
import { activateNotify, shouldPromptNotify } from "../lib/notify";
import { toast, useApp } from "../lib/store";
import { Icon } from "./Icon";

/** Tarjeta para activar notificaciones en navegadores de móvil/PC (exigen un toque para pedir permiso). */
export function NotifyPrompt() {
  const me = useApp((s) => s.me);
  const vapid = useApp((s) => s.vapid);
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!me) return;
    const t = window.setTimeout(() => setShow(shouldPromptNotify()), 3000);
    return () => window.clearTimeout(t);
  }, [me]);
  if (!show) return null;
  const ios = !("Notification" in window);
  return (
    <div className="notify-prompt fixed bottom-40 left-1/2 z-50 w-[min(94vw,420px)] -translate-x-1/2 md:bottom-6 md:left-auto md:right-6 md:translate-x-0 rounded-2xl border border-line bg-panel p-3 shadow-2xl">
      <div className="flex items-start gap-3">
        <span className="rounded-full bg-accent/15 p-2 text-accent">
          <Icon name="bell" />
        </span>
        <div className="min-w-0 flex-1 text-sm">
          <b>Activa las notificaciones</b>
          <p className="text-xs text-mute">
            {ios
              ? "En iPhone primero instala la app: botón Compartir → “Añadir a pantalla de inicio”, y ábrela desde el icono."
              : "Para enterarte cuando te escriban, aunque tengas SquadCore cerrado. Te enviaremos una de prueba."}
          </p>
          <div className="mt-2 flex gap-2">
            {!ios && (
              <button
                className="sc-btn btn btn-accent px-3 py-1 text-xs"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  const r = await activateNotify(vapid).catch((e) => ({ ok: false, msg: String(e?.message || e) }));
                  setBusy(false);
                  setShow(false);
                  toast(r.ok ? `🔔 ${r.msg}` : `⚠️ ${r.msg}`);
                }}
              >
                {busy ? "Activando…" : "Activar y probar"}
              </button>
            )}
            <button
              className="sc-btn btn btn-ghost px-3 py-1 text-xs"
              onClick={() => {
                localStorage.setItem("sc_notif_prompt", ios ? "ios" : "no");
                setShow(false);
              }}
            >
              {ios ? "Entendido" : "Ahora no"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
