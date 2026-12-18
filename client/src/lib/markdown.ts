// Markdown-lite en el cliente (con E2EE el servidor ya no ve el texto para formatearlo).
// Escapa TODO primero y solo después añade etiquetas conocidas; DOMPurify (clean) es la 2ª barrera.
import { linkifyEscapedHtml } from "./linkify";
const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]!);

export function renderRich(input: string, max = 4000): string {
  let s = escape([...input].slice(0, max).join("").trim());
  s = s.replace(/`([^`\n]+)`/g, "<code>$1</code>");
  s = s.replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>");
  s = s.replace(/~~([^~\n]+)~~/g, "<s>$1</s>");
  s = s.replace(/(^|[\s(])_([^_\n]+)_/g, "$1<i>$2</i>");
  // enlaces http(s):// y www.* (solo http/https; ver lib/linkify.ts)
  s = linkifyEscapedHtml(s);
  s = s.replace(/(^|\s)@([A-Za-z0-9_.]{3,20})/g, '$1<span class="mention">@$2</span>');
  return s.replace(/\n/g, "<br>");
}

/** Texto plano para previews, búsqueda y el clon. */
export function plainText(input: string): string {
  return input.replace(/\*\*|~~|`/g, "").replace(/\s+/g, " ").trim();
}
