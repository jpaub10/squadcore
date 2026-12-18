// ✂️ Recorte circular del avatar: arrastra para encuadrar, rueda / pellizco / barra para hacer zoom.
// Devuelve un cuadrado de 512 px (WEBP) con exactamente lo que se ve dentro del círculo.
import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";

const VIEW = 280;
const OUT = 512;

export function AvatarCropper({ file, onDone, onCancel }: { file: File; onDone: (b: Blob) => void; onCancel: () => void }) {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [busy, setBusy] = useState(false);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d: number; z: number } | null>(null);

  useEffect(() => {
    const url = URL.createObjectURL(file);
    const i = new Image();
    i.onload = () => setImg(i);
    i.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);

  // escala mínima = la imagen cubre todo el círculo
  const base = img ? VIEW / Math.min(img.naturalWidth, img.naturalHeight) : 1;
  const scale = base * zoom;
  const w = img ? img.naturalWidth * scale : VIEW;
  const h = img ? img.naturalHeight * scale : VIEW;
  const clampPos = (p: { x: number; y: number }, ww = w, hh = h) => ({
    x: Math.min((ww - VIEW) / 2, Math.max(-(ww - VIEW) / 2, p.x)),
    y: Math.min((hh - VIEW) / 2, Math.max(-(hh - VIEW) / 2, p.y)),
  });
  const setZoomSafe = (z: number) => {
    const nz = Math.min(5, Math.max(1, z));
    setZoom(nz);
    if (img) setPos((p) => clampPos(p, img.naturalWidth * base * nz, img.naturalHeight * base * nz));
  };

  function down(e: React.PointerEvent) {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinch.current = { d: Math.hypot(a!.x - b!.x, a!.y - b!.y), z: zoom };
    }
  }
  function move(e: React.PointerEvent) {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size >= 2 && pinch.current) {
      const [a, b] = [...pointers.current.values()];
      const d = Math.hypot(a!.x - b!.x, a!.y - b!.y);
      setZoomSafe(pinch.current.z * (d / (pinch.current.d || 1)));
      return;
    }
    setPos((p) => clampPos({ x: p.x + e.clientX - prev.x, y: p.y + e.clientY - prev.y }));
  }
  function up(e: React.PointerEvent) {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
  }

  async function done() {
    if (!img) return;
    setBusy(true);
    const c = document.createElement("canvas");
    c.width = OUT;
    c.height = OUT;
    const ctx = c.getContext("2d")!;
    ctx.imageSmoothingQuality = "high";
    // región de la imagen original que queda dentro del círculo
    const sx = (w - VIEW) / 2 - pos.x;
    const sy = (h - VIEW) / 2 - pos.y;
    ctx.drawImage(img, sx / scale, sy / scale, VIEW / scale, VIEW / scale, 0, 0, OUT, OUT);
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/webp", 0.9));
    const out = blob || (await new Promise<Blob | null>((r) => c.toBlob(r, "image/png")));
    setBusy(false);
    if (out) onDone(out);
  }

  return (
    <div className="sc-modal sc-cropper fixed inset-0 z-[60] flex items-center justify-center bg-backdrop/50 p-3" onClick={onCancel}>
      <div className="pop sc-card card w-full max-w-sm p-4 text-fg shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center">
          <h3 className="flex-1 font-semibold">Recortar foto de perfil</h3>
          <button className="sc-btn btn btn-ghost px-2" onClick={onCancel} aria-label="Cerrar">
            <Icon name="close" />
          </button>
        </div>
        <div
          className="relative mx-auto touch-none overflow-hidden rounded-xl bg-stage select-none"
          style={{ width: VIEW, height: VIEW, cursor: "grab" }}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
          onWheel={(e) => setZoomSafe(zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08))}
        >
          {img ? (
            <img
              src={img.src}
              alt=""
              draggable={false}
              className="pointer-events-none absolute max-w-none"
              style={{ width: w, height: h, left: (VIEW - w) / 2 + pos.x, top: (VIEW - h) / 2 + pos.y }}
            />
          ) : (
            <div className="flex h-full items-center justify-center text-sm text-mute">Cargando…</div>
          )}
          {/* máscara: todo fuera del círculo se oscurece */}
          <div className="pointer-events-none absolute inset-0 rounded-full" style={{ boxShadow: "0 0 0 9999px rgba(0,0,0,.6)", border: "2px solid rgba(255,255,255,.85)" }} />
        </div>
        <label className="mt-3 flex items-center gap-2 text-xs">
          <span className="text-mute">Zoom</span>
          <input type="range" className="min-w-0 flex-1" min={1} max={5} step={0.01} value={zoom} onChange={(e) => setZoomSafe(Number(e.target.value))} />
        </label>
        <p className="mt-1 text-[11px] text-mute">Arrastra para encuadrar · rueda del ratón o pellizca para acercar.</p>
        <div className="mt-3 flex justify-end gap-2">
          <button className="sc-btn btn btn-ghost" onClick={onCancel}>
            Cancelar
          </button>
          <button className="sc-btn btn btn-accent" disabled={!img || busy} onClick={done}>
            <Icon name="check" className="sc-lead" /> {busy ? "Recortando…" : "Usar recorte"}
          </button>
        </div>
      </div>
    </div>
  );
}
