// 🎬 Animación al entrar a un chat (por chat o una global "*"), guardada en prefs.chatTransitions
// y sincronizada con tus dispositivos. Respeta prefers-reduced-motion.
import type { ChatTransition, Prefs, TransitionKind } from "./types";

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
];

export const EASINGS: [string, string][] = [
  ["ease-out", "Suave al final"],
  ["ease-in-out", "Suave"],
  ["linear", "Lineal"],
  ["cubic-bezier(0.2, 0.9, 0.3, 1.3)", "Rebote"],
  ["cubic-bezier(0.16, 1, 0.3, 1)", "Expo"],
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
export const safeEasing = (e?: string) => (e && EASE_OK.test(e.trim()) ? e.trim() : "ease-out");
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
