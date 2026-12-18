// 🎨 Motor de fondos del muro: base (neutro | color | degradado) + imagen/GIF + atmósfera + trama.
// Todo valor que acaba en un `style` pasa por listas blancas / regex (el servidor valida lo mismo).
import { mediaUrl } from "./api";
import { safeUrl } from "./css-sanitize";

export type BaseKind = "neutral" | "color" | "gradient";
export type Fit = "cover" | "contain" | "tile" | "fixed";
export type Pattern = "none" | "dots" | "grid" | "diagonal" | "noise" | "scanlines";
export type GradKind = "linear" | "radial" | "mesh";

export interface WallGradient {
  kind: GradKind;
  angle: number;
  stops: string[];
}

export interface WallBg {
  kind: BaseKind | "gif";
  value?: string;
  color?: string;
  gradient?: WallGradient | null;
  image?: string;
  fit?: Fit;
  tile?: number;
  overlay?: number;
  blur?: number;
  saturate?: number;
  grain?: number;
  crt?: boolean;
  pattern?: Pattern;
  pattern_opacity?: number;
  /** giro de tono de la imagen (-180..180) */
  hue?: number | null;
  /** opacidad de la imagen/GIF (0–1) */
  image_opacity?: number | null;
  /** tinte de color encima + su opacidad */
  tint?: string;
  tint_opacity?: number | null;
}

export const NEUTRAL: WallBg = { kind: "neutral", fit: "cover", tile: 160, overlay: 0, blur: 0, saturate: 100, grain: 0, crt: false, pattern: "none", pattern_opacity: 0 };

/** Paleta curada: neutros, mates, oscuros profundos y pasteles suaves. */
export const PALETTE: { name: string; colors: string[] }[] = [
  { name: "Neutros", colors: ["#121316", "#1c1d21", "#2a2b30", "#3f4046", "#e4e4e7", "#f4f4f5", "#fafaf9"] },
  { name: "Mate", colors: ["#3d4a3d", "#5b6b5b", "#6b5b4e", "#8a7968", "#4a5568", "#7c6f64", "#a39e93"] },
  { name: "Profundos", colors: ["#0b1020", "#14213d", "#1a1033", "#2b0f1e", "#0f2a2a", "#1f1a17", "#101418"] },
  { name: "Pastel", colors: ["#f3d9dc", "#e8dff5", "#dbe7f2", "#d9efe5", "#f7ecd9", "#ece4db", "#dde3ea"] },
];

export const GRADIENT_PRESETS: { name: string; g: WallGradient }[] = [
  { name: "Obsidian Matte", g: { kind: "linear", angle: 160, stops: ["#16171b", "#0c0d0f", "#1d1f24"] } },
  { name: "Warm Paper", g: { kind: "linear", angle: 180, stops: ["#f7f1e6", "#ece3d3"] } },
  { name: "Midnight Aura", g: { kind: "radial", angle: 0, stops: ["#2a2457", "#121331", "#07070f"] } },
  { name: "Amber CRT", g: { kind: "radial", angle: 0, stops: ["#3a2a0c", "#1a1205", "#0a0702"] } },
  { name: "Vapor Mist", g: { kind: "mesh", angle: 135, stops: ["#d8c8f0", "#c8e2f0", "#f0d8e6"] } },
  { name: "Forest Night", g: { kind: "linear", angle: 135, stops: ["#0f1f1a", "#1d2f28"] } },
];

const COLOR_RE = /^(#[0-9a-fA-F]{3,8}|(hsla?|rgba?)\([0-9 ,.%/-]{1,48}\))$/;
export const safeColor = (c?: string) => (c && COLOR_RE.test(c.trim()) ? c.trim() : "");
const clamp = (v: number | undefined, lo: number, hi: number, d: number) => (typeof v === "number" && isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);

/** Normaliza (incluye migración del formato antiguo kind=gif/value). */
export function normalizeBg(b: Partial<WallBg> | undefined): WallBg {
  if (!b) return { ...NEUTRAL };
  if (b.kind === "gif") return { ...NEUTRAL, image: b.value || "", fit: "tile" };
  return {
    ...NEUTRAL,
    ...b,
    kind: b.kind === "color" || b.kind === "gradient" ? b.kind : "neutral",
    tile: clamp(b.tile || 160, 32, 400, 160),
    saturate: clamp(b.saturate || 100, 50, 180, 100),
  };
}

function gradientCss(g: WallGradient): string {
  const s = g.stops.map(safeColor).filter(Boolean).slice(0, 3);
  if (s.length < 2) return "";
  const ang = clamp(g.angle, 0, 360, 135);
  if (g.kind === "radial") return `radial-gradient(circle at 50% 35%, ${s.join(", ")})`;
  if (g.kind === "mesh") {
    // "mesh": varios focos radiales mezclados sobre un lineal
    const [a, b, c = s[0]!] = s;
    return [
      `radial-gradient(at 15% 20%, ${a} 0px, transparent 55%)`,
      `radial-gradient(at 85% 15%, ${b} 0px, transparent 50%)`,
      `radial-gradient(at 70% 85%, ${c} 0px, transparent 55%)`,
      `linear-gradient(${ang}deg, ${a}, ${b})`,
    ].join(", ");
  }
  return `linear-gradient(${ang}deg, ${s.join(", ")})`;
}

const LEGACY_CSS = /^[a-zA-Z0-9 #%,.()-]{1,300}$/;

export function baseStyle(b: WallBg): React.CSSProperties {
  if (b.kind === "color") {
    const c = safeColor(b.color) || (b.value && COLOR_RE.test(b.value) ? b.value : "");
    if (c) return { background: c };
  }
  if (b.kind === "gradient") {
    const g = b.gradient ? gradientCss(b.gradient) : b.value && LEGACY_CSS.test(b.value) ? b.value : "";
    if (g) return { backgroundImage: g, backgroundColor: b.gradient?.stops[0] };
  }
  return { background: "var(--wall-neutral)" };
}

/** ¿La base es oscura? (para elegir tinta de tramas y textos) */
export function isDarkBase(b: WallBg): boolean {
  if (b.image && (b.overlay || 0) > 0.3) return true;
  const c = b.kind === "color" ? safeColor(b.color) : b.kind === "gradient" ? safeColor(b.gradient?.stops[0]) : "";
  if (!c) return b.kind === "neutral" ? document.documentElement.dataset.theme !== "paper" : true;
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})/i.exec(c);
  if (!m) return true;
  const h = m[1]!.length === 3 ? [...m[1]!].map((x) => x + x).join("") : m[1]!;
  const [r, g, bb] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * bb! < 0.55;
}

export function imageStyle(b: WallBg): React.CSSProperties | null {
  const u = b.image ? safeUrl(b.image) : null;
  if (!u) return null;
  const fit = b.fit || "cover";
  const blur = clamp(b.blur, 0, 20, 0);
  return {
    backgroundImage: `url("${mediaUrl(u)}")`,
    backgroundSize: fit === "tile" ? `${clamp(b.tile, 32, 400, 160)}px auto` : fit === "contain" ? "contain" : "cover",
    backgroundRepeat: fit === "tile" ? "repeat" : "no-repeat",
    backgroundPosition: "center",
    filter: `blur(${blur}px) saturate(${clamp(b.saturate, 50, 180, 100)}%)${b.hue ? ` hue-rotate(${clamp(b.hue, -180, 180, 0)}deg)` : ""}`,
    opacity: clamp(b.image_opacity ?? 1, 0, 1, 1),
    // el desenfoque deja bordes transparentes: se agranda la capa
    inset: blur ? -blur * 2 : 0,
  };
}

export function overlayStyle(b: WallBg): React.CSSProperties | null {
  const o = clamp(b.overlay, -0.85, 0.85, 0);
  if (!o) return null;
  return { background: o > 0 ? `rgba(0,0,0,${o})` : `rgba(255,255,255,${-o})` };
}

/** Tinte de color encima de todo (opcional). */
export function tintStyle(b: WallBg): React.CSSProperties | null {
  const c = safeColor(b.tint);
  const o = clamp(b.tint_opacity ?? 0, 0, 1, 0);
  return c && o ? { background: c, opacity: o } : null;
}

const NOISE_SVG =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160"><filter id="n"><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="3" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 .5  0 0 0 0 .5  0 0 0 0 .5  0 0 0 1 0"/></filter><rect width="100%" height="100%" filter="url(#n)"/></svg>`,
  );

export function patternStyle(b: WallBg, dark: boolean): React.CSSProperties | null {
  const p = b.pattern || "none";
  const op = clamp(b.pattern_opacity, 0, 1, 0);
  if (p === "none" || !op) return null;
  const ink = dark ? "255,255,255" : "0,0,0";
  const c = `rgba(${ink},1)`;
  const styles: Record<Exclude<Pattern, "none">, React.CSSProperties> = {
    dots: { backgroundImage: `radial-gradient(${c} 1px, transparent 1.6px)`, backgroundSize: "18px 18px" },
    grid: { backgroundImage: `linear-gradient(to right, ${c} 1px, transparent 1px), linear-gradient(to bottom, ${c} 1px, transparent 1px)`, backgroundSize: "28px 28px" },
    diagonal: { backgroundImage: `repeating-linear-gradient(45deg, ${c} 0 1px, transparent 1px 11px)` },
    noise: { backgroundImage: `url("${NOISE_SVG}")`, backgroundSize: "160px 160px", mixBlendMode: "overlay" },
    scanlines: { backgroundImage: `repeating-linear-gradient(0deg, rgba(0,0,0,1) 0 1px, transparent 1px 3px)` },
  };
  return { ...styles[p], opacity: op * (p === "noise" ? 1 : 0.5) };
}

export function grainStyle(b: WallBg): React.CSSProperties | null {
  const g = clamp(b.grain, 0, 0.5, 0);
  return g ? { backgroundImage: `url("${NOISE_SVG}")`, backgroundSize: "160px 160px", opacity: g, mixBlendMode: "overlay" } : null;
}
