import { useEffect, useState } from "react";
import { openChangelog } from "../lib/changelog";
import { applyRestart, applyWebUpdate, dismissNotice, enableAutoInstall, installNow, onUpdateNotice, openUpdate, type UpdateNotice } from "../lib/updates";
import { Icon } from "./Icon";

/** Aviso discreto de actualización (Android: casilla / descarga / instalación · escritorio: reiniciar · novedades). */
export function UpdateBanner() {
  const [n, setN] = useState<UpdateNotice>(null);
  useEffect(() => {
    const off = onUpdateNotice(setN);
    return () => void off();
  }, []);
  useEffect(() => {
    if (n?.kind !== "done") return;
    const t = window.setTimeout(dismissNotice, 15_000);
    return () => window.clearTimeout(t);
  }, [n]);
  if (!n) return null;
  const btn = "btn btn-accent shrink-0 px-3 py-1 text-xs";
  return (
    <div className="update-banner fixed bottom-20 left-1/2 z-50 flex w-max max-w-[94vw] -translate-x-1/2 items-center gap-2 rounded-2xl border border-line bg-panel px-4 py-2 text-sm shadow-xl md:bottom-6">
      <Icon name={n.kind === "done" ? "sparkles" : n.kind === "android-perm" ? "shield" : "download"} className="shrink-0 text-accent" />
      {n.kind === "done" && (
        <>
          <span>SquadCore se actualizó a v{n.version}</span>
          <button className={btn} onClick={() => (openChangelog(n.version), dismissNotice())}>
            Ver novedades
          </button>
        </>
      )}
      {n.kind === "android" && (
        <>
          <span>Nueva versión v{n.version}</span>
          <button className={btn} onClick={() => n.url && openUpdate(n.url)}>
            Instalar
          </button>
        </>
      )}
      {n.kind === "android-perm" && (
        <>
          <span className="min-w-0">
            {n.version ? <>v{n.version} disponible. </> : null}
            Activa <b>“Permitir de esta fuente”</b> una vez y SquadCore se actualizará solo.
          </span>
          <button className={btn} onClick={enableAutoInstall}>
            Activar
          </button>
        </>
      )}
      {n.kind === "android-dl" && (
        <span className="flex items-center gap-2">
          Descargando v{n.version}… {n.pct ?? 0}%
          <span className="h-1 w-16 overflow-hidden rounded bg-shade/30">
            <span className="block h-full bg-[var(--accent,#00a884)]" style={{ width: `${n.pct ?? 0}%` }} />
          </span>
        </span>
      )}
      {n.kind === "android-ready" && (
        <>
          <span className="min-w-0">{n.silent ? <>v{n.version} lista: se instalará sola al salir de la app.</> : <>v{n.version} lista para instalar.</>}</span>
          <button className={btn} onClick={installNow}>
            {n.silent ? "Instalar ahora" : "Instalar"}
          </button>
        </>
      )}
      {n.kind === "coming" && (
        <span className="min-w-0">
          ⚡ ¡Salió SquadCore v{n.version}! {/* web: llega en segundos · apps: GitHub tarda unos minutos en preparar el instalador */}
          <span className="text-mute">Preparando la actualización…</span>
        </span>
      )}
      {n.kind === "web-ready" && (
        <>
          <span>⚡ Nueva versión{n.version !== "nueva" ? ` v${n.version}` : ""} lista</span>
          <button className={btn} onClick={applyWebUpdate}>
            Actualizar ahora
          </button>
        </>
      )}
      {n.kind === "restart" && (
        <>
          <span>v{n.version} lista</span>
          <button className={btn} onClick={() => applyRestart()}>
            Reiniciar ahora
          </button>
        </>
      )}
      <button className="shrink-0 px-1 text-mute" onClick={dismissNotice} title="Cerrar">
        <Icon name="close" />
      </button>
    </div>
  );
}
