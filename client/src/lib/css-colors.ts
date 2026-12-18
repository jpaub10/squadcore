// 🎨 Extractor de colores de un tema (.css o .squadtheme.json) para editarlos sin leer código.
// Encuentra variables --* y colores sueltos (#hex, rgb(), rgba(), hsl(), hsla()) con su posición exacta,
// así un cambio en el selector visual reescribe SOLO ese trozo del CSS.

export interface ColorHit {
  /** posición en el CSS (fin exclusivo) */
  start: number;
  end: number;
  value: string;
  /** declaración donde aparece */
  prop: string;
  selector: string;
  group: string;
  label: string;
}

const COLOR_RE = /#[0-9a-fA-F]{8}\b|#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{4}\b|#[0-9a-fA-F]{3}\b|\b(?:rgba?|hsla?)\([^()]*\)/g;

/** Nombres legibles de las variables conocidas (y sus alias "amigables" del JSON). */
const VARS: Record<string, [group: string, label: string]> = {
  "--sc-bg": ["Fondo principal", "Fondo de la app"],
  "--bg-app": ["Fondo principal", "Fondo de la app"],
  "--sc-chat-bg": ["Fondo del chat", "Fondo del chat"],
  "--bg-chat": ["Fondo del chat", "Fondo del chat"],
  "--sc-panel": ["Barra lateral y paneles", "Barra lateral / paneles"],
  "--bg-panel": ["Barra lateral y paneles", "Barra lateral / paneles"],
  "--bg-surface": ["Barra lateral y paneles", "Superficie"],
  "--sc-panel2": ["Barra lateral y paneles", "Paneles secundarios y campos"],
  "--bg-panel-2": ["Barra lateral y paneles", "Paneles secundarios y campos"],
  "--bg-elevated": ["Barra lateral y paneles", "Superficie elevada"],
  "--sc-mine": ["Burbuja mía", "Mis mensajes"],
  "--bubble-mine": ["Burbuja mía", "Mis mensajes"],
  "--sc-theirs": ["Burbuja del otro", "Mensajes de los demás"],
  "--bubble-theirs": ["Burbuja del otro", "Mensajes de los demás"],
  "--sc-accent": ["Acento", "Acento principal"],
  "--accent-primary": ["Acento", "Acento principal"],
  "--accent": ["Acento", "Acento principal"],
  "--sc-accent2": ["Acento", "Acento secundario"],
  "--accent-secondary": ["Acento", "Acento secundario"],
  "--sc-onaccent": ["Acento", "Texto sobre el acento"],
  "--accent-text": ["Acento", "Texto sobre el acento"],
  "--sc-line": ["Bordes", "Bordes y separadores"],
  "--border": ["Bordes", "Bordes y separadores"],
  "--sc-fg": ["Texto principal", "Texto principal"],
  "--text-main": ["Texto principal", "Texto principal"],
  "--sc-mute": ["Texto principal", "Texto secundario"],
  "--text-muted": ["Texto principal", "Texto secundario"],
};

/** Colores base del tema (se pueden añadir aunque tu CSS no los tenga). */
export const BASE_VARS = ["--sc-bg", "--sc-chat-bg", "--sc-panel", "--sc-panel2", "--sc-mine", "--sc-theirs", "--sc-accent", "--sc-accent2", "--sc-onaccent", "--sc-line", "--sc-fg", "--sc-mute"];

export const GROUP_ORDER = ["Fondo principal", "Fondo del chat", "Barra lateral y paneles", "Burbuja mía", "Burbuja del otro", "Acento", "Bordes", "Texto principal", "Otros colores detectados"];

export function varInfo(name: string): [string, string] | null {
  return VARS[name] || null;
}

/** Adivina el grupo de un color suelto por su selector y propiedad. */
function guess(selector: string, prop: string): [string, string] {
  const s = selector.toLowerCase();
  const short = `${selector.replace(/\s+/g, " ").trim().slice(0, 48)} → ${prop}`;
  if (prop.startsWith("--")) return [VARS[prop]?.[0] || "Otros colores detectados", VARS[prop]?.[1] || prop];
  if (/\.mine|data-mine="true"|bg-mine/.test(s)) return ["Burbuja mía", short];
  if (/\.theirs|data-mine="false"|bg-theirs/.test(s)) return ["Burbuja del otro", short];
  if (/chat-bg|chat-stage|messages-box/.test(s)) return ["Fondo del chat", short];
  if (/sidebar|aside|\.panel|bg-panel/.test(s)) return ["Barra lateral y paneles", short];
  if (/border|outline/.test(prop)) return ["Bordes", short];
  if (/^(html|body|:root|#root)\b/.test(s) && /background/.test(prop)) return ["Fondo principal", short];
  if (prop === "color" && /^(html|body|:root)\b/.test(s)) return ["Texto principal", short];
  return ["Otros colores detectados", short];
}

/** Sustituye comentarios y cadenas por espacios (mantiene las posiciones). */
function mask(css: string) {
  return css.replace(/\/\*[\s\S]*?\*\//g, (m) => " ".repeat(m.length)).replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, (m) => " ".repeat(m.length));
}

export function extractColors(css: string): ColorHit[] {
  const m = mask(css);
  const hits: ColorHit[] = [];
  // declaraciones "prop: valor" dentro de bloques { … }
  const decl = /([-\w]+)\s*:\s*([^;{}]+)/g;
  let d: RegExpExecArray | null;
  while ((d = decl.exec(m))) {
    // solo si está dentro de un bloque (antes hay un "{" sin cerrar)
    const before = m.lastIndexOf("{", d.index);
    if (before < 0 || m.lastIndexOf("}", d.index) > before) continue;
    const selStart = Math.max(m.lastIndexOf("}", before), m.lastIndexOf(";", before), m.lastIndexOf("{", before - 1)) + 1;
    const selector = css.slice(selStart, before).replace(/\/\*[\s\S]*?\*\//g, "").trim();
    if (/^@keyframes|^(from|to|\d+%)$/i.test(selector)) continue;
    const prop = d[1]!;
    const valStart = d.index + d[0].indexOf(d[2]!, d[1]!.length);
    const val = m.slice(valStart, valStart + d[2]!.length);
    COLOR_RE.lastIndex = 0;
    let c: RegExpExecArray | null;
    while ((c = COLOR_RE.exec(val))) {
      const [group, label] = guess(selector, prop);
      hits.push({ start: valStart + c.index, end: valStart + c.index + c[0].length, value: css.slice(valStart + c.index, valStart + c.index + c[0].length), prop, selector, group, label });
    }
  }
  return hits;
}

export function replaceAt(css: string, h: { start: number; end: number }, value: string) {
  return css.slice(0, h.start) + value + css.slice(h.end);
}

let ctx: CanvasRenderingContext2D | null = null;
/** Cualquier color CSS → { hex: "#rrggbb", alpha: 0..1 } (o null si el navegador no lo entiende). */
export function parseColor(v: string): { hex: string; alpha: number } | null {
  ctx ||= document.createElement("canvas").getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = "#010203";
  ctx.fillStyle = v.trim();
  const out = String(ctx.fillStyle);
  if (out === "#010203" && v.trim().toLowerCase() !== "#010203") return null;
  if (out.startsWith("#")) return { hex: out, alpha: 1 };
  const m = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+))?\s*\)/.exec(out);
  if (!m) return null;
  const hex = "#" + [m[1], m[2], m[3]].map((x) => Number(x).toString(16).padStart(2, "0")).join("");
  return { hex, alpha: m[4] !== undefined ? Number(m[4]) : 1 };
}

export function formatColor(hex: string, alpha: number) {
  if (alpha >= 1) return hex;
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${Math.round(alpha * 100) / 100})`;
}

const BLOCK = "/* 🎨 Colores del Tema */";
/** Añade (o actualiza) una variable en el bloque ":root" de colores del tema al final del CSS. */
export function upsertVar(css: string, name: string, value: string): string {
  const i = css.indexOf(BLOCK);
  if (i < 0) return `${css.trimEnd()}${css.trim() ? "\n\n" : ""}${BLOCK}\n:root {\n  ${name}: ${value};\n}\n`;
  const open = css.indexOf("{", i);
  const close = css.indexOf("}", open);
  if (open < 0 || close < 0) return css;
  return `${css.slice(0, close)}  ${name}: ${value};\n${css.slice(close)}`;
}

/** Colores de "vars" dentro de un squadcore-theme.json. */
export function jsonColorVars(json: string): { name: string; value: string }[] {
  try {
    const j = JSON.parse(json || "{}");
    const v = j && typeof j.vars === "object" && j.vars ? (j.vars as Record<string, unknown>) : {};
    return Object.entries(v)
      .filter(([, val]) => typeof val === "string" && parseColor(val) !== null && /^(#|rgb|hsl)/i.test(val.trim()))
      .map(([name, value]) => ({ name, value: value as string }));
  } catch {
    return [];
  }
}

export function setJsonVar(json: string, name: string, value: string): string {
  const j = JSON.parse(json || "{}");
  j.vars = { ...(j.vars || {}), [name]: value };
  return JSON.stringify(j, null, 2);
}
