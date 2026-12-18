// 🔐 15. Botón «Verificar y activar permisos» (usa lib/permissions = PermissionsManager).
import { useEffect, useState } from "react";
import { checkPermissions, openSystemSettings, PERM_LABEL, platform, requestPermissions, type PermKey, type PermReport } from "../lib/permissions";

const PLATFORM_NAME = { android: "Android (app)", desktop: "Escritorio (app)", web: "Navegador / PWA" } as const;
const STATE_LABEL = { granted: "✅ activo", denied: "⛔ bloqueado", prompt: "⚪ sin pedir", unsupported: "— no aplica" } as const;

export function PermissionsPanel() {
  const [rep, setRep] = useState<PermReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [cam, setCam] = useState(true);
  const plat = platform();
  useEffect(() => {
    void checkPermissions().then(setRep);
  }, []);
  const run = async () => {
    setBusy(true);
    try {
      setRep(await requestPermissions({ withCamera: cam }));
    } finally {
      setBusy(false);
    }
  };
  const keys: PermKey[] = plat === "android" ? ["notif", "mic", "camera", "media"] : ["notif", "mic", "camera"];
  const denied = rep && keys.some((k) => rep[k] === "denied");
  return (
    <div className="space-y-2 text-sm">
      <p className="text-xs text-mute">Dispositivo detectado: <b>{PLATFORM_NAME[plat]}</b></p>
      <ul className="space-y-1">
        {keys.map((k) => (
          <li key={k} className="flex items-center justify-between rounded-lg border border-line px-2 py-1">
            <span>{PERM_LABEL[k]}</span>
            <span className="text-xs text-mute">{rep ? STATE_LABEL[rep[k]] : "…"}</span>
          </li>
        ))}
      </ul>
      <label className="flex items-center gap-2 text-xs">
        <input type="checkbox" checked={cam} onChange={(e) => setCam(e.target.checked)} /> Incluir la cámara (videollamadas)
      </label>
      <div className="flex flex-wrap gap-2">
        <button className="sc-btn btn btn-primary" disabled={busy} onClick={() => void run()}>
          {busy ? "Pidiendo permisos…" : "Verificar y activar permisos"}
        </button>
        {denied && plat === "android" && (
          <button className="sc-btn btn btn-ghost" onClick={openSystemSettings}>
            Abrir ajustes de la app
          </button>
        )}
      </div>
      {denied && plat !== "android" && <p className="text-xs text-mute">Lo bloqueado se reactiva desde el candado 🔒 junto a la dirección del navegador (o los ajustes del sistema).</p>}
    </div>
  );
}
