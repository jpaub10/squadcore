// 🖥️ Escritorio remoto: solicitudes, aviso permanente para quien comparte y visor para quien mira.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { answerRemote, askRemote, canHostControl, canShare, endRemote, offerRemoteWith, rdState, revokeControl, sendControl, subscribeRd } from "../lib/remote";
import { useApp } from "../lib/store";
import type { Room } from "../lib/types";
import { Icon } from "./Icon";
import { Modal } from "./Voice";

const useRd = () => useSyncExternalStore(subscribeRd, rdState);

/** Menú para empezar (desde la cabecera de un chat directo). */
export function RemoteMenu({ room, peer, onClose }: { room: Room; peer: string; onClose: () => void }) {
  const users = useApp((s) => s.users);
  const name = users[peer]?.display_name || "tu amigo";
  const go = (f: () => void) => {
    f();
    onClose();
  };
  const Opt = ({ icon, title, hint, run, disabled }: { icon: "eye" | "monitor" | "screen" | "keyboard"; title: string; hint: string; run: () => void; disabled?: string }) => (
    <button className="flex w-full items-start gap-3 rounded-lg p-2 text-left hover:bg-panel2 disabled:opacity-40" disabled={!!disabled} onClick={() => go(run)} title={disabled}>
      <span className="mt-0.5 text-lg">
        <Icon name={icon} />
      </span>
      <span>
        <span className="block font-medium">{title}</span>
        <span className="block text-xs text-mute">{disabled || hint}</span>
      </span>
    </button>
  );
  return (
    <Modal title="🖥️ Escritorio remoto" onClose={onClose}>
      <div className="space-y-1 text-sm">
        <Opt icon="eye" title={`Pedir ver la pantalla de ${name}`} hint="Le llega una solicitud; decide si acepta." run={() => askRemote(room.id, peer, "view")} />
        <Opt icon="keyboard" title={`Pedir controlar su equipo`} hint="Si acepta, manejas su ratón y teclado (necesita la app de PC)." run={() => askRemote(room.id, peer, "control")} />
        <div className="my-1 border-t border-line" />
        <Opt icon="screen" title="Mostrarle mi pantalla" hint="Para enseñarle algo." run={() => offerRemoteWith(room.id, peer, "view")} disabled={canShare() ? "" : "Compartir pantalla solo funciona en PC"} />
        <Opt
          icon="monitor"
          title="Que me ayude: darle el control de mi equipo"
          hint="Ve tu pantalla y maneja tu ratón y teclado. Lo cortas cuando quieras (Ctrl+Shift+F12)."
          run={() => offerRemoteWith(room.id, peer, "control")}
          disabled={canHostControl() ? "" : "Dar el control requiere la app de PC de SquadCore"}
        />
        <p className="pt-2 text-xs text-mute">Va directo entre los dos equipos (P2P, cifrado). Nada se graba ni pasa por el servidor.</p>
      </div>
    </Modal>
  );
}

/** Todo lo global: solicitud entrante, espera, aviso de quien comparte y visor. */
export function RemoteLayer() {
  const s = useRd();
  const users = useApp((x) => x.users);
  const [allow, setAllow] = useState(false);
  const inc = s.incoming;
  return (
    <>
      {inc && (
        <Modal title="🖥️ Escritorio remoto" onClose={() => void answerRemote(false)}>
          <div className="space-y-3 text-sm">
            <p>
              <b>{users[inc.from]?.display_name || "Alguien"}</b>{" "}
              {inc.kind === "ask"
                ? inc.mode === "control"
                  ? "quiere ver tu pantalla y controlar tu equipo."
                  : "quiere ver tu pantalla."
                : inc.mode === "control"
                  ? "te ofrece ver su pantalla y controlar su equipo para ayudarle."
                  : "quiere mostrarte su pantalla."}
            </p>
            {inc.kind === "ask" && inc.mode === "control" && (
              canHostControl() ? (
                <label className="flex items-start gap-2 rounded-lg border border-yellow-500/40 bg-yellow-500/10 p-2">
                  <input type="checkbox" className="mt-1" checked={allow} onChange={(e) => setAllow(e.target.checked)} />
                  <span>
                    Permitir que maneje mi ratón y teclado
                    <span className="block text-xs text-mute">Solo acepta si confías en esta persona. Puedes quitarle el control en cualquier momento o pulsar Ctrl+Shift+F12.</span>
                  </span>
                </label>
              ) : (
                <p className="text-xs text-mute">Desde aquí solo puedes compartir la vista: el control requiere la app de PC.</p>
              )
            )}
            {inc.kind === "ask" && !canShare() && <p className="text-xs text-red-400">Este dispositivo no puede compartir la pantalla (usa un PC).</p>}
            <div className="flex gap-2">
              <button className="sc-btn btn btn-ghost flex-1" onClick={() => void answerRemote(false)}>
                Rechazar
              </button>
              <button className="sc-btn btn btn-primary flex-1" disabled={inc.kind === "ask" && !canShare()} onClick={() => void answerRemote(true, allow).then(() => setAllow(false))}>
                {inc.kind === "ask" ? "Compartir pantalla" : "Aceptar"}
              </button>
            </div>
          </div>
        </Modal>
      )}
      {s.waiting && !s.session && (
        <div className="fixed left-1/2 top-3 z-[70] flex -translate-x-1/2 items-center gap-3 rounded-full bg-panel px-4 py-2 text-sm shadow-2xl">
          <span className="animate-pulse">🖥️ Esperando a {users[s.waiting.peer]?.display_name || "…"}…</span>
          <button className="text-xs text-mute underline" onClick={() => endRemote()}>
            cancelar
          </button>
        </div>
      )}
      {s.session?.role === "host" && (
        <div className="rd-host-banner fixed inset-x-0 top-0 z-[80] flex flex-wrap items-center justify-center gap-3 bg-red-600 px-3 py-1.5 text-sm text-onmedia shadow-lg">
          <span className="rec-dot bg-hilite!" />
          <b>
            {users[s.session.peer]?.display_name || "Alguien"} {s.session.control ? "está CONTROLANDO tu equipo" : "está viendo tu pantalla"}
          </b>
          <span className="text-xs opacity-80">({s.session.state})</span>
          {s.session.control && (
            <button className="rounded bg-hilite/20 px-2 py-0.5 hover:bg-hilite/30" onClick={revokeControl}>
              Quitar control
            </button>
          )}
          <button className="rounded bg-hilite px-2 py-0.5 font-semibold text-red-700" onClick={() => endRemote()}>
            Terminar
          </button>
          {canHostControl() && <span className="text-xs opacity-80">Ctrl+Shift+F12 corta al instante</span>}
        </div>
      )}
      {s.session?.role === "viewer" && <Viewer />}
    </>
  );
}

function Viewer() {
  const s = useRd().session!;
  const users = useApp((x) => x.users);
  const vref = useRef<HTMLVideoElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [fs, setFs] = useState(false);
  useEffect(() => {
    if (vref.current && s.stream && vref.current.srcObject !== s.stream) vref.current.srcObject = s.stream;
  }, [s.stream]);
  useEffect(() => {
    if (s.control) box.current?.focus();
  }, [s.control]);
  // al cerrar el visor, devolver barras del sistema y orientación (APK)
  useEffect(() => () => (window as any).SCCall?.immersive?.(false, 0), []);
  // coordenadas normalizadas sobre la imagen real (descontando las bandas negras de object-contain)
  const norm = (e: React.PointerEvent | React.WheelEvent) => {
    const v = vref.current!;
    const r = v.getBoundingClientRect();
    const vw = v.videoWidth || 16;
    const vh = v.videoHeight || 9;
    const scale = Math.min(r.width / vw, r.height / vh);
    const w = vw * scale;
    const h = vh * scale;
    const x = (e.clientX - r.left - (r.width - w) / 2) / w;
    const y = (e.clientY - r.top - (r.height - h) / 2) / h;
    return { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) };
  };
  const ctl = s.control && s.state === "conectado";
  const key = (e: React.KeyboardEvent, down: boolean) => {
    if (!ctl) return;
    e.preventDefault();
    sendControl({ t: "k", code: e.code, key: e.key, down });
  };
  return (
    <div className="fixed inset-0 z-[75] flex flex-col bg-stage">
      <div className="flex items-center gap-2 bg-panel px-3 py-1.5 text-sm">
        <Icon name="monitor" />
        <b className="truncate">Pantalla de {users[s.peer]?.display_name || "…"}</b>
        <span className="text-xs text-mute">
          {s.state}
          {s.control ? " · 🖱️ tienes el control (haz clic en la imagen)" : " · solo vista"}
        </span>
        <span className="flex-1" />
        <button
          className="sc-btn btn btn-ghost px-2"
          title="Pantalla completa"
          onClick={() => {
            const B = (window as any).SCCall;
            if (B?.immersive) B.immersive(!fs, !fs ? 1 : 0);
            else if (document.fullscreenElement) void document.exitFullscreen();
            else void box.current?.parentElement?.requestFullscreen?.();
            setFs(!fs);
          }}
        >
          <Icon name="frame" />
        </button>
        <button className="sc-btn btn bg-red-500 px-3 text-onmedia" onClick={() => endRemote()}>
          Terminar
        </button>
      </div>
      <div
        ref={box}
        tabIndex={0}
        className={`relative min-h-0 flex-1 outline-none ${ctl ? "cursor-crosshair" : ""}`}
        onContextMenu={(e) => ctl && e.preventDefault()}
        onPointerMove={(e) => ctl && sendControl({ t: "m", ...norm(e) })}
        onPointerDown={(e) => {
          box.current?.focus();
          if (!ctl) return;
          sendControl({ t: "m", ...norm(e) });
          sendControl({ t: "b", b: e.button, down: true });
        }}
        onPointerUp={(e) => ctl && sendControl({ t: "b", b: e.button, down: false })}
        onWheel={(e) => ctl && sendControl({ t: "w", dx: Math.round(e.deltaX), dy: Math.round(-e.deltaY) })}
        onKeyDown={(e) => key(e, true)}
        onKeyUp={(e) => key(e, false)}
      >
        {!s.stream && <div className="absolute inset-0 flex items-center justify-center text-mute">Conectando…</div>}
        <video ref={vref} autoPlay playsInline muted className="h-full w-full object-contain" />
      </div>
    </div>
  );
}
