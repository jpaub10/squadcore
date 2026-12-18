// 📱 Android: revisar que las llamadas lleguen con la app cerrada o el teléfono bloqueado.
// Muchos teléfonos (sobre todo Samsung) bloquean por defecto lo necesario: notificaciones,
// llamadas a pantalla completa y funcionar en segundo plano (ahorro de batería).
import { useEffect, useState } from "react";
import { androidStatus, bgListenOn, callBridge, setBgListen, type AndroidStatus } from "../lib/callbg";
import { Modal } from "./Voice";

function useStatus() {
  const [s, setS] = useState<AndroidStatus | null>(androidStatus());
  useEffect(() => {
    const f = () => setS(androidStatus());
    document.addEventListener("visibilitychange", f);
    const id = setInterval(f, 2000);
    return () => (document.removeEventListener("visibilitychange", f), clearInterval(id));
  }, []);
  return s;
}

export const androidCallIssues = (s: AndroidStatus | null) => (s ? [!s.notif, !s.fsi, !s.battery, bgListenOn() && !s.listening].filter(Boolean).length : 0);

export function AndroidCallsPanel() {
  const s = useStatus();
  const [on, setOn] = useState(bgListenOn());
  const B = callBridge();
  if (!s || !B) return null;
  const samsung = /samsung/i.test(s.maker);
  const Row = ({ ok, label, hint, fix, btn }: { ok: boolean; label: string; hint: string; fix: () => void; btn: string }) => (
    <div className="flex items-center gap-3 rounded-lg border border-line p-2">
      <span className="text-lg">{ok ? "✅" : "⚠️"}</span>
      <span className="min-w-0 flex-1">
        <span className="block font-medium">{label}</span>
        <span className="block text-xs text-mute">{hint}</span>
      </span>
      {!ok && (
        <button className="sc-btn btn btn-primary shrink-0 px-3 py-1 text-xs" onClick={fix}>
          {btn}
        </button>
      )}
    </div>
  );
  return (
    <div className="space-y-2 text-sm">
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={on}
          onChange={(e) => {
            setBgListen(e.target.checked);
            setOn(e.target.checked);
          }}
        />
        Recibir llamadas y mensajes con la app cerrada
      </label>
      <p className="text-xs text-mute">Deja un aviso pequeño y silencioso («Lista para recibir llamadas»); puedes ocultarlo manteniéndolo presionado. Gasta muy poca batería.</p>
      <Row ok={s.listening || !on} label="Escuchando en segundo plano" hint={on ? "Se conecta solo al abrir la app y al encender el teléfono." : "Desactivado"} fix={() => setBgListen(true)} btn="Activar" />
      <Row ok={s.notif} label="Notificaciones" hint="Sin esto no aparece nada." fix={() => B.askNotif?.()} btn="Permitir" />
      <Row ok={s.fsi} label="Llamada a pantalla completa" hint="Para que la llamada ocupe la pantalla con el teléfono bloqueado." fix={() => B.openFsiSettings?.()} btn="Permitir" />
      <Row ok={s.battery} label="Batería sin restricciones" hint="Si no, el teléfono duerme la app y no llegan las llamadas." fix={() => B.askBattery?.()} btn="Permitir" />
      {samsung && (
        <div className="rounded-lg bg-yellow-500/10 p-2 text-xs">
          <b>Samsung ({s.model}):</b> además ve a <b>Ajustes → Batería → Límites de uso en segundo plano</b> y agrega SquadCore a <b>«Aplicaciones que nunca se suspenden»</b>. Y en{" "}
          <button className="underline" onClick={() => B.openAppNotifSettings?.()}>
            Notificaciones de SquadCore
          </button>{" "}
          → «Llamadas entrantes» → activa <b>sonido</b> y <b>mostrar como ventana emergente</b>.
          <div className="mt-1">
            <button className="sc-btn btn btn-ghost px-2 py-0.5 text-xs" onClick={() => B.openAppSettings?.()}>
              Abrir ajustes de la app
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Aviso una vez (por versión) si falta algo para que lleguen las llamadas. */
export function AndroidCallsPrompt() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!callBridge()?.status || localStorage.getItem("sc_android_check") === "2") return;
    const t = setTimeout(() => androidCallIssues(androidStatus()) > 0 && setOpen(true), 4000);
    return () => clearTimeout(t);
  }, []);
  if (!open) return null;
  const close = () => (localStorage.setItem("sc_android_check", "2"), setOpen(false));
  return (
    <Modal title="📞 Para que te lleguen las llamadas" onClose={close}>
      <p className="mb-3 text-sm text-mute">Tu teléfono está bloqueando algo que SquadCore necesita para avisarte de llamadas con la app cerrada o la pantalla bloqueada. Toca «Permitir» en lo que tenga ⚠️:</p>
      <AndroidCallsPanel />
      <button className="sc-btn btn btn-primary mt-3 w-full" onClick={close}>
        Listo
      </button>
    </Modal>
  );
}
