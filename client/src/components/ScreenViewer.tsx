// 🖥️ Ver una pantalla compartida a pantalla completa (PC y teléfono).
// - PC: pantalla completa real del navegador/app, rueda para acercar, arrastrar para mover.
// - Teléfono: ocupa todo, oculta las barras del sistema (APK), gira a horizontal si la pantalla
//   compartida es horizontal, pellizcar para hacer zoom, doble toque = 2× / volver.
import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";

type Sc = { immersive?: (on: boolean, mode: number) => void };
const bridge = (): Sc | undefined => (window as any).SCCall;
const isPhone = () => /android|iphone|ipad/i.test(navigator.userAgent) || matchMedia("(pointer: coarse)").matches;

export function ScreenViewer({ stream, title, onClose }: { stream: MediaStream; title: string; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const vid = useRef<HTMLVideoElement>(null);
  const [z, setZ] = useState({ s: 1, x: 0, y: 0 });
  const [ui, setUi] = useState(true);
  const [mode, setMode] = useState(0); // 0 auto, 1 horizontal, 2 vertical
  const pts = useRef(new Map<number, { x: number; y: number }>());
  const start = useRef<{ d: number; s: number; x: number; y: number; cx: number; cy: number } | null>(null);
  const lastTap = useRef(0);
  const hideT = useRef(0);

  useEffect(() => {
    const v = vid.current!;
    v.srcObject = stream;
    void v.play().catch(() => {});
    // pantalla completa real (PC / navegador); en el APK, modo inmersivo nativo
    const el = box.current!;
    const B = bridge();
    if (B?.immersive) B.immersive(true, 0);
    else void (el.requestFullscreen?.({ navigationUI: "hide" }) ?? Promise.resolve()).catch(() => {});
    const onFs = () => {
      if (!document.fullscreenElement && !B?.immersive) onClose();
    };
    document.addEventListener("fullscreenchange", onFs);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("fullscreenchange", onFs);
      removeEventListener("keydown", onKey);
      if (B?.immersive) B.immersive(false, 0);
      else if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
      try {
        screen.orientation?.unlock?.();
      } catch {
        /* */
      }
    };
  }, [stream, onClose]);

  // girar según la forma de lo compartido (teléfono)
  useEffect(() => {
    if (!isPhone()) return;
    const v = vid.current!;
    const apply = () => {
      const want = mode || (v.videoWidth >= v.videoHeight ? 1 : 2);
      const B = bridge();
      if (B?.immersive) B.immersive(true, want);
      else void (screen.orientation as any)?.lock?.(want === 1 ? "landscape" : "portrait")?.catch?.(() => {});
    };
    v.addEventListener("loadedmetadata", apply);
    v.addEventListener("resize", apply);
    if (v.videoWidth) apply();
    return () => {
      v.removeEventListener("loadedmetadata", apply);
      v.removeEventListener("resize", apply);
    };
  }, [mode]);

  const poke = () => {
    setUi(true);
    clearTimeout(hideT.current);
    hideT.current = window.setTimeout(() => setUi(false), 3000);
  };
  useEffect(() => (poke(), () => clearTimeout(hideT.current)), []);

  const clampZ = (s: number, x: number, y: number) => {
    const r = box.current!.getBoundingClientRect();
    s = Math.min(6, Math.max(1, s));
    const mx = ((s - 1) * r.width) / 2;
    const my = ((s - 1) * r.height) / 2;
    return { s, x: Math.min(mx, Math.max(-mx, x)), y: Math.min(my, Math.max(-my, y)) };
  };

  return (
    <div
      ref={box}
      className="fixed inset-0 z-[95] touch-none overflow-hidden bg-black select-none"
      onPointerMove={(e) => {
        poke();
        const p = pts.current;
        if (!p.has(e.pointerId)) return;
        p.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const st = start.current;
        if (!st) return;
        const list = [...p.values()];
        if (list.length >= 2) {
          const d = Math.hypot(list[0]!.x - list[1]!.x, list[0]!.y - list[1]!.y);
          const cx = (list[0]!.x + list[1]!.x) / 2;
          const cy = (list[0]!.y + list[1]!.y) / 2;
          setZ(clampZ((st.s * d) / st.d, st.x + cx - st.cx, st.y + cy - st.cy));
        } else if (z.s > 1) {
          setZ(clampZ(st.s, st.x + list[0]!.x - st.cx, st.y + list[0]!.y - st.cy));
        }
      }}
      onPointerDown={(e) => {
        (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
        pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const list = [...pts.current.values()];
        const d = list.length >= 2 ? Math.hypot(list[0]!.x - list[1]!.x, list[0]!.y - list[1]!.y) : 1;
        const cx = list.reduce((a, b) => a + b.x, 0) / list.length;
        const cy = list.reduce((a, b) => a + b.y, 0) / list.length;
        start.current = { d, s: z.s, x: z.x, y: z.y, cx, cy };
        if (list.length === 1) {
          const now = Date.now();
          if (now - lastTap.current < 300 && !(e.target as HTMLElement).closest("button")) {
            const r = box.current!.getBoundingClientRect();
            setZ(z.s > 1 ? { s: 1, x: 0, y: 0 } : clampZ(2.5, (r.width / 2 - e.clientX) * 1.5, (r.height / 2 - e.clientY) * 1.5));
          }
          lastTap.current = now;
        }
      }}
      onPointerUp={(e) => {
        pts.current.delete(e.pointerId);
        const list = [...pts.current.values()];
        start.current = list.length ? { d: 1, s: z.s, x: z.x, y: z.y, cx: list[0]!.x, cy: list[0]!.y } : null;
      }}
      onPointerCancel={(e) => pts.current.delete(e.pointerId)}
      onWheel={(e) => {
        poke();
        const r = box.current!.getBoundingClientRect();
        const ns = z.s * (e.deltaY < 0 ? 1.15 : 1 / 1.15);
        const k = ns / z.s;
        // acercar hacia el puntero
        const px = e.clientX - r.left - r.width / 2;
        const py = e.clientY - r.top - r.height / 2;
        setZ(ns <= 1 ? { s: 1, x: 0, y: 0 } : clampZ(ns, px - (px - z.x) * k, py - (py - z.y) * k));
      }}
    >
      <video
        ref={vid}
        autoPlay
        playsInline
        muted
        className="absolute inset-0 h-full w-full object-contain"
        style={{ transform: `translate(${z.x}px, ${z.y}px) scale(${z.s})`, transformOrigin: "center", transition: pts.current.size ? "none" : "transform 120ms" }}
      />
      <div className={`absolute inset-x-0 top-0 flex items-center gap-2 bg-gradient-to-b from-black/80 to-transparent px-3 pt-[max(env(safe-area-inset-top),0.5rem)] pb-6 text-sm text-white transition-opacity ${ui ? "opacity-100" : "pointer-events-none opacity-0"}`}>
        <span className="rounded bg-red-500 px-1.5 text-[10px] font-bold">EN VIVO</span>
        <b className="min-w-0 flex-1 truncate">{title}</b>
        {z.s > 1 && (
          <button className="rounded-full bg-white/15 px-2 py-1 text-xs" onClick={() => setZ({ s: 1, x: 0, y: 0 })}>
            {Math.round(z.s * 100)}% · restablecer
          </button>
        )}
        {isPhone() && (
          <button className="rounded-full bg-white/15 p-2" title="Girar" onClick={() => setMode((m) => (m === 1 ? 2 : 1))}>
            <Icon name="undo" />
          </button>
        )}
        <button className="rounded-full bg-white/15 p-2" title="Salir de pantalla completa" onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
      {ui && z.s === 1 && <div className="pointer-events-none absolute inset-x-0 bottom-4 text-center text-xs text-white/60">{isPhone() ? "Pellizca para acercar · doble toque = zoom" : "Rueda para acercar · arrastra para mover · Esc para salir"}</div>}
    </div>
  );
}
