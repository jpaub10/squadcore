// 🎛️ Estilo fino de cada elemento del muro (opacidad, desenfoque, tono, borde, sombra…).
// Solo números acotados y colores validados llegan a `style` (el servidor valida lo mismo).
import type { ItemStyle } from "./types";
import { safeColor } from "./wall-bg";

const n = (v: number | undefined | null, lo: number, hi: number) => (typeof v === "number" && isFinite(v) ? Math.min(hi, Math.max(lo, v)) : undefined);

/** Estilo para el contenedor del elemento. */
export function itemOuterStyle(s?: ItemStyle | null): React.CSSProperties {
  if (!s) return {};
  const out: React.CSSProperties = {};
  const op = n(s.opacity, 0, 1);
  if (op !== undefined) out.opacity = op;
  const f: string[] = [];
  const blur = n(s.blur, 0, 20);
  if (blur) f.push(`blur(${blur}px)`);
  const hue = n(s.hue, -180, 180);
  if (hue) f.push(`hue-rotate(${hue}deg)`);
  const sat = n(s.saturate, 0, 300);
  if (sat !== undefined && sat !== 100) f.push(`saturate(${sat}%)`);
  const br = n(s.brightness, 20, 200);
  if (br !== undefined && br !== 100) f.push(`brightness(${br}%)`);
  const sh = safeColor(s.shadow_color);
  const shb = n(s.shadow_blur, 0, 80);
  if (sh && shb) f.push(`drop-shadow(0 ${Math.round(shb / 3)}px ${shb}px ${sh})`);
  if (f.length) out.filter = f.join(" ");
  return out;
}

/** Estilo para la "caja" interior (borde, esquinas, vidrio, sombra de texto). */
export function itemBoxStyle(s?: ItemStyle | null): React.CSSProperties {
  if (!s) return {};
  const out: React.CSSProperties = {};
  const bc = safeColor(s.border_color);
  const bw = n(s.border_width, 0, 20);
  if (bc && bw) out.boxShadow = `inset 0 0 0 ${bw}px ${bc}`;
  const r = n(s.radius, 0, 200);
  if (r !== undefined) out.borderRadius = r;
  const bd = n(s.backdrop, 0, 30);
  if (bd) {
    out.backdropFilter = `blur(${bd}px)`;
    (out as Record<string, string>).WebkitBackdropFilter = `blur(${bd}px)`;
  }
  const ts = safeColor(s.text_shadow);
  if (ts) out.textShadow = `0 1px 2px ${ts}, 0 0 8px ${ts}`;
  if (r !== undefined || bd) out.overflow = "hidden";
  return out;
}

/** Color de fondo del elemento con su opacidad aplicada (color-mix funciona con hex, rgb y hsl). */
export function bgWithOpacity(bg: string | undefined, s?: ItemStyle | null): string | undefined {
  const op = n(s?.bg_opacity, 0, 1);
  if (!bg || op === undefined || op >= 1) return bg;
  return `color-mix(in srgb, ${bg} ${Math.round(op * 100)}%, transparent)`;
}

/** Quita claves vacías; null si no queda nada. */
export function compactStyle(s: ItemStyle): ItemStyle | null {
  const out = Object.fromEntries(Object.entries(s).filter(([, v]) => v !== undefined && v !== null && v !== "")) as ItemStyle;
  return Object.keys(out).length ? out : null;
}
