// 🔗 Enlaces clickeables seguros (mensajes, temas de grupo, bios) en web, escritorio y Android.
// - Detecta http://, https:// y www.* (www → https://).
// - Solo se permiten http/https: javascript:, data:, file:, etc. nunca se convierten en enlace.
// - En Tauri (Windows/macOS/Linux/Android) el clic se abre en el navegador del sistema con
//   tauri-plugin-opener, para que el enlace no reemplace la app dentro del WebView.
import { createElement, Fragment, type ReactNode } from "react";

const isTauri = () => "__TAURI_INTERNALS__" in window;

/** Devuelve la URL normalizada si es http(s) válida; null en cualquier otro caso. */
export function safeHref(raw: string): string | null {
  let s = raw.trim();
  if (/^www\./i.test(s)) s = `https://${s}`;
  if (!/^https?:\/\//i.test(s)) return null;
  try {
    const u = new URL(s);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (!u.hostname) return null;
    return u.href;
  } catch {
    return null;
  }
}

// URL candidata: http(s)://… o www.… hasta un espacio / comillas / < >
const URL_RE = /(https?:\/\/[^\s<>"']{2,300}|www\.[^\s<>"']{2,300})/gi;
// puntuación final que casi nunca es parte del enlace ("mira https://x.com." / "(https://x.com)")
const TRAIL = /[.,;:!?)\]}¡¿]+$/;

function splitTrail(url: string): [string, string] {
  const m = url.match(TRAIL);
  if (!m) return [url, ""];
  let cut = m[0];
  // conserva un ")" si el enlace tiene su "(" (p. ej. Wikipedia)
  if (cut.startsWith(")") && url.slice(0, -cut.length).includes("(")) cut = cut.slice(1);
  return [url.slice(0, url.length - cut.length), cut];
}

/**
 * Para HTML YA ESCAPADO (renderRich): envuelve las URLs en <a>. Las entidades (&amp;) se
 * des-escapan solo para validar; el href final vuelve a ir escapado.
 */
export function linkifyEscapedHtml(html: string): string {
  return html.replace(/(^|[\s(>])((?:https?:\/\/|www\.)[^\s<>"']{2,300})/gi, (m, pre: string, whole: string) => {
    // las comillas / < > escapadas terminan el enlace
    const cut = whole.search(/&(?:quot|#39|lt|gt);/);
    const cand = cut >= 0 ? whole.slice(0, cut) : whole;
    const rest = cut >= 0 ? whole.slice(cut) : "";
    const [url, trail0] = splitTrail(cand);
    const trail = trail0 + rest;
    const href = safeHref(url.replace(/&amp;/g, "&"));
    if (!href) return m;
    const esc = href.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    return `${pre}<a href="${esc}" target="_blank" rel="noopener noreferrer">${url}</a>${trail}`;
  });
}

/** Para texto plano en React (temas, bios): devuelve nodos con <a> seguros. */
export function linkifyText(text: string): ReactNode {
  if (!text) return text;
  const out: ReactNode[] = [];
  let last = 0;
  let i = 0;
  for (const m of text.matchAll(URL_RE)) {
    const start = m.index ?? 0;
    const before = start > 0 ? text[start - 1]! : " ";
    if (!/[\s(]/.test(before)) continue;
    const [url] = splitTrail(m[0]);
    const href = safeHref(url);
    if (!href) continue;
    if (start > last) out.push(text.slice(last, start));
    out.push(createElement("a", { key: `l${i++}`, href, target: "_blank", rel: "noopener noreferrer", className: "sc-link underline", onClick: (e: { stopPropagation: () => void }) => e.stopPropagation() }, url));
    last = start + url.length;
  }
  if (!out.length) return text;
  if (last < text.length) out.push(text.slice(last));
  return createElement(Fragment, null, ...out);
}

/** Abre una URL externa: navegador del sistema en Tauri, pestaña nueva en web/PWA. */
export async function openExternal(raw: string): Promise<boolean> {
  const href = safeHref(raw);
  if (!href) return false;
  if (isTauri()) {
    try {
      const { openUrl } = await import("@tauri-apps/plugin-opener");
      await openUrl(href);
      return true;
    } catch {
      /* sin permiso / sin plugin: cae al navegador del WebView */
    }
  }
  window.open(href, "_blank", "noopener,noreferrer");
  return true;
}

let installed = false;
/**
 * Un solo manejador global (fase de captura) para TODOS los <a> externos de la app:
 * - bloquea esquemas peligrosos aunque algo los haya dejado pasar;
 * - en Tauri, abre http(s) en el navegador del sistema (no navega el WebView);
 * - en web, asegura pestaña nueva para enlaces a otros dominios.
 */
export function installExternalLinks() {
  if (installed) return;
  installed = true;
  document.addEventListener(
    "click",
    (e) => {
      if (e.defaultPrevented || e.button > 1) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.hasAttribute("download")) return;
      const raw = a.getAttribute("href") || "";
      if (/^\s*(javascript|data|vbscript|file):/i.test(raw)) {
        e.preventDefault();
        return;
      }
      if (!/^https?:/i.test(a.href)) return; // enlaces internos (#, blob:, rutas relativas resueltas abajo)
      let external = false;
      try {
        external = new URL(a.href).origin !== location.origin;
      } catch {
        return;
      }
      if (!external) return; // misma app: el navegador / WebView lo maneja como siempre
      if (isTauri()) {
        e.preventDefault();
        void openExternal(a.href);
      } else if (a.target !== "_blank") {
        e.preventDefault();
        window.open(a.href, "_blank", "noopener,noreferrer");
      }
    },
    true,
  );
}
