import { useEffect, useState } from "react";
import { applyRestart, dismissNotice, onUpdateNotice, openUpdate, type UpdateNotice } from "../lib/updates";
import { Icon } from "./Icon";

/** Aviso discreto de actualización (Android: instalar con un toque · escritorio: reiniciar ya). */
export function UpdateBanner() {
  const [n, setN] = useState<UpdateNotice>(null);
  useEffect(() => {
    const off = onUpdateNotice(setN);
    return () => void off();
  }, []);
  useEffect(() => {
    if (n?.kind !== "done") return;
    const t = window.setTimeout(dismissNotice, 6_000);
    return () => window.clearTimeout(t);
  }, [n]);
  if (!n) return null;
  return (
    <div className="update-banner fixed bottom-20 left-1/2 z-50 flex max-w-[92vw] -translate-x-1/2 items-center gap-2 rounded-full border border-line bg-panel px-4 py-2 text-sm shadow-xl md:bottom-6">
      <Icon name={n.kind === "done" ? "sparkles" : "download"} className="text-accent" />
      {n.kind === "done" && <span>SquadCore se actualizó a v{n.version}</span>}
      {n.kind === "android" && (
        <>
          <span>Nueva versión v{n.version}</span>
          <button className="btn btn-accent px-3 py-1 text-xs" onClick={() => n.url && openUpdate(n.url)}>
            Instalar
          </button>
        </>
      )}
      {n.kind === "restart" && (
        <>
          <span>v{n.version} lista</span>
          <button className="btn btn-accent px-3 py-1 text-xs" onClick={() => applyRestart()}>
            Reiniciar ahora
          </button>
        </>
      )}
      <button className="px-1 text-mute" onClick={dismissNotice} title="Cerrar">
        <Icon name="close" />
      </button>
    </div>
  );
}
