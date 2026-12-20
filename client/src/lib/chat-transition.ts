// 🎬 Animación al entrar a un chat (por chat o una global "*"), guardada en prefs.chatTransitions
// y sincronizada con tus dispositivos. Respeta prefers-reduced-motion.
import type { ChatTransition, Prefs, TransitionKind } from "./types";
import { mediaUrl } from "./api";

export const TRANSITIONS: [TransitionKind, string][] = [
  ["none", "Ninguna (instantáneo)"],
  ["fade", "Fade suave"],
  ["slide", "Slide lateral"],
  ["zoom", "Zoom pop"],
  ["glitch", "Glitch / CRT scanline"],
  ["blur", "Desenfoque cinemático (Blur-in)"],
  ["typewriter", "Máquina de escribir / Terminal"],
  ["flash", "Brillo / Flash de acento"],
  ["custom", "Keyframes CSS propios"],
  ["gif", "🎞️ GIF en pantalla"],
];

export const FLUID = "cubic-bezier(0.16, 1, 0.3, 1)";
export const EASINGS: [string, string][] = [
  [FLUID, "Fluida (recomendada)"],
  ["ease-out", "Suave al final"],
  ["ease-in-out", "Suave"],
  ["linear", "Lineal"],
  ["cubic-bezier(0.2, 0.9, 0.3, 1.3)", "Rebote"],
  ["steps(8)", "A saltos (retro)"],
];

export const DEFAULT_MS = 380;

/** La animación de un chat: la suya, o la global "*", o ninguna. */
export function transitionFor(prefs: Prefs, roomId: string): ChatTransition | null {
  const t = prefs.chatTransitions?.[roomId] || prefs.chatTransitions?.["*"];
  return t && t.kind !== "none" ? t : null;
}

export const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

const EASE_OK = /^(ease|ease-in|ease-out|ease-in-out|linear|steps\(\d{1,2}\)|cubic-bezier\(\s*-?[\d.]+\s*,\s*-?[\d.]+\s*,\s*-?[\d.]+\s*,\s*-?[\d.]+\s*\))$/;
export const safeEasing = (e?: string) => (e && EASE_OK.test(e.trim()) ? e.trim() : FLUID);
export const safeMs = (ms?: number) => Math.min(1000, Math.max(150, Math.round(ms || DEFAULT_MS)));

// Solo propiedades visuales "inofensivas" dentro de los keyframes propios.
const PROPS = new Set(["opacity", "transform", "filter", "clip-path", "translate", "scale", "rotate", "color", "background-color", "box-shadow", "letter-spacing"]);

/**
 * Valida keyframes escritos por el usuario: "from { opacity: 0; transform: scale(.9) } to { opacity: 1 }".
 * Devuelve el cuerpo limpio o lanza un Error con el motivo (nada de url(), @, <, comillas, expresiones…).
 */
export function sanitizeKeyframes(src: string): string {
  const s = src.trim();
  if (!s) throw new Error("Escribe al menos un paso (from { … } to { … })");
  if (s.length > 800) throw new Error("Máximo 800 caracteres");
  if (/[<>@\\"'`]|url\s*\(|expression|javascript:|\/\*/i.test(s)) throw new Error("No se permiten url(), @, comillas ni comentarios");
  const out: string[] = [];
  const re = /\s*((?:from|to|\d{1,3}(?:\.\d+)?%)(?:\s*,\s*(?:from|to|\d{1,3}(?:\.\d+)?%))*)\s*\{([^{}]*)\}/gy;
  let m: RegExpExecArray | null;
  let last = 0;
  while ((m = re.exec(s))) {
    last = re.lastIndex;
    const decls = m[2]!
      .split(";")
      .map((d) => d.trim())
      .filter(Boolean)
      .map((d) => {
        const i = d.indexOf(":");
        if (i < 1) throw new Error(`Declaración no válida: «${d}»`);
        const prop = d.slice(0, i).trim().toLowerCase();
        const val = d.slice(i + 1).trim();
        if (!PROPS.has(prop)) throw new Error(`Propiedad no permitida: ${prop} (usa ${[...PROPS].join(", ")})`);
        if (!/^[a-zA-Z0-9#%.,()\s+-]{1,200}$/.test(val)) throw new Error(`Valor no permitido en ${prop}`);
        return `${prop}: ${val}`;
      });
    out.push(`${m[1]} { ${decls.join("; ")} }`);
  }
  if (!out.length || s.slice(last).trim()) throw new Error("Formato: from { … } 50% { … } to { … }");
  return out.join(" ");
}

/** Hash corto para nombrar los keyframes propios (cambian → nombre nuevo → se reinicia la animación). */
export function kfName(body: string) {
  let h = 0;
  for (let i = 0; i < body.length; i++) h = (h * 31 + body.charCodeAt(i)) | 0;
  return `sc-enter-k${(h >>> 0).toString(36)}`;
}

// ───────────── 🎞️ GIF en pantalla al entrar ─────────────
// No es una animación CSS: es un GIF (o WEBP animado) que se superpone a TODA la pantalla un momento
// y se va solo (o al tocarlo). Se precarga para que salga al instante y empiece siempre desde el
// primer fotograma (cada vez se crea un blob: nuevo, así el navegador no reutiliza la animación a medias).

export const DEFAULT_GIF_MS = 2200;
export const safeGifMs = (ms?: number) => Math.min(8000, Math.max(500, Math.round(ms || DEFAULT_GIF_MS)));
export const GIF_FITS: [NonNullable<ChatTransition["gifFit"]>, string][] = [
  ["cover", "Pantalla completa"],
  ["contain", "Entero (sin recortar)"],
  ["center", "En el centro (tamaño propio)"],
];

/** Solo https:// o archivos del propio servidor (/media/…, /uploads/…). */
export function safeGifUrl(u?: string): string {
  const s = (u || "").trim();
  if (/^\/(media|uploads)\/[\w./-]{1,200}$/.test(s)) return mediaUrl(s);
  try {
    const url = new URL(s);
    return url.protocol === "https:" ? url.toString() : "";
  } catch {
    return "";
  }
}

const blobs = new Map<string, Promise<Blob | null>>();
/** Descarga el GIF una vez (si el sitio no permite CORS, se usará la URL directa). */
export function preloadGif(src: string): Promise<Blob | null> {
  let p = blobs.get(src);
  if (!p) {
    p = fetch(src, { mode: "cors", credentials: "omit" })
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => (b && b.type.startsWith("image/") ? b : null))
      .catch(() => null);
    blobs.set(src, p);
    p.then((b) => {
      if (!b) {
        // sin CORS: al menos que quede en la caché del navegador
        const img = new Image();
        img.src = src;
      }
    });
  }
  return p;
}

let current: { el: HTMLElement; timer: number } | null = null;
let lastToken: object | null = null;
function closeGif(instant = false) {
  const c = current;
  if (!c) return;
  current = null;
  window.clearTimeout(c.timer);
  if (instant) return c.el.remove();
  c.el.classList.add("sc-enter-gif-out");
  window.setTimeout(() => c.el.remove(), 260);
}

/** Muestra el GIF de entrada encima de todo. Devuelve sin hacer nada si la URL no es válida. */
export async function playEnterGif(t: ChatTransition) {
  const src = safeGifUrl(t.gif);
  if (!src || typeof document === "undefined") return;
  closeGif(true);
  const token = {};
  lastToken = token;
  // como mucho 1,2 s esperando la descarga: si tarda más, no tapa el chat a destiempo
  const blob = await Promise.race([preloadGif(src), new Promise<null>((r) => window.setTimeout(() => r(null), 1200))]);
  if (lastToken !== token) return; // ya se entró a otro chat
  const url = blob ? URL.createObjectURL(blob) : src;
  const el = document.createElement("div");
  el.className = `sc-enter-gif sc-enter-gif-${t.gifFit || "cover"}`;
  el.setAttribute("role", "presentation");
  const img = document.createElement("img");
  img.alt = "";
  img.decoding = "async";
  img.draggable = false;
  img.onerror = () => closeGif(true);
  img.src = url;
  el.appendChild(img);
  el.addEventListener("pointerdown", () => closeGif());
  // en <html> y no en <body>: así no le afectan los filtros/overlays del tema del usuario
  const show = () => {
    if (lastToken !== token) return;
    document.documentElement.appendChild(el);
    current = { el, timer: window.setTimeout(() => closeGif(), safeGifMs(t.gifMs)) };
    if (blob) window.setTimeout(() => URL.revokeObjectURL(url), safeGifMs(t.gifMs) + 1000);
  };
  // esperar a que esté decodificado para que no aparezca un recuadro vacío
  img.decode().then(show, show);
}
