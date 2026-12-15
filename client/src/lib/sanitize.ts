import DOMPurify from "dompurify";

// Segunda barrera XSS (el servidor ya sanea con ammonia).
const CONFIG = {
  ALLOWED_TAGS: ["b", "strong", "i", "em", "u", "s", "code", "br", "a", "span"],
  ALLOWED_ATTR: ["href", "target", "rel", "class"],
  ALLOWED_URI_REGEXP: /^(?:https?:)/i,
};

DOMPurify.addHook("afterSanitizeAttributes", (node) => {
  if (node.tagName === "A") {
    node.setAttribute("target", "_blank");
    node.setAttribute("rel", "noopener noreferrer nofollow");
  }
});

export function clean(html: string): { __html: string } {
  return { __html: DOMPurify.sanitize(html, CONFIG) as unknown as string };
}

export function stripTags(html: string): string {
  const d = document.createElement("div");
  d.innerHTML = DOMPurify.sanitize(html.replace(/<br>/g, "\n"), { ALLOWED_TAGS: [] }) as unknown as string;
  return d.textContent || "";
}

const SAFE_CSS = /^[a-zA-Z0-9 #%,.()-]{0,300}$/;
export function safeCss(v: string | undefined): string | undefined {
  return v && SAFE_CSS.test(v) ? v : undefined;
}
