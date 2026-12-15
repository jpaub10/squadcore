import { useRef } from "react";

// Editor ligero con resaltado: <textarea> transparente sobre un <pre> coloreado (sin dependencias).
// El HTML del resaltado se construye escapando TODO el texto y solo añadiendo <span class> fijos.
const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;" };
const esc = (s: string) => s.replace(/[&<>]/g, (c) => ESC[c]!);

const CSS_RE =
  /(\/\*[\s\S]*?(?:\*\/|$))|("[^"\n]*"?|'[^'\n]*'?)|(@[\w-]+)|(#[0-9a-fA-F]{3,8}\b)|(-?\d*\.?\d+(?:px|em|rem|%|s|ms|deg|vh|vw|fr|x)?\b)|(--[\w-]+|[a-z-]+(?=\s*:(?!:)))|(![a-z]+)|([{}();:,>+~])/g;
const JSON_RE = /("(?:[^"\\\n]|\\.)*"(?=\s*:))|("(?:[^"\\\n]|\\.)*"?)|(\b(?:true|false|null)\b)|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|([{}[\],:])/g;

export function highlight(code: string, lang: "css" | "json"): string {
  const re = lang === "css" ? CSS_RE : JSON_RE;
  const cls = lang === "css" ? ["cm", "str", "at", "num", "num", "prop", "kw", "pun"] : ["prop", "str", "kw", "num", "pun"];
  let out = "";
  let last = 0;
  re.lastIndex = 0;
  for (let m = re.exec(code); m; m = re.exec(code)) {
    if (m[0] === "") {
      re.lastIndex++;
      continue;
    }
    out += esc(code.slice(last, m.index));
    const g = m.slice(1).findIndex((x) => x !== undefined);
    out += `<span class="hl-${cls[g] || "pun"}">${esc(m[0])}</span>`;
    last = m.index + m[0].length;
  }
  return out + esc(code.slice(last)) + "\n";
}

export default function CodeEditor({
  value,
  onChange,
  lang,
  height = 420,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  lang: "css" | "json";
  height?: number | string;
  placeholder?: string;
}) {
  const pre = useRef<HTMLPreElement>(null);
  const sync = (t: HTMLTextAreaElement) => {
    if (pre.current) {
      pre.current.scrollTop = t.scrollTop;
      pre.current.scrollLeft = t.scrollLeft;
    }
  };
  return (
    <div className="code-ed" style={{ height }}>
      <pre ref={pre} aria-hidden dangerouslySetInnerHTML={{ __html: highlight(value, lang) }} />
      <textarea
        spellCheck={false}
        autoCapitalize="off"
        autoComplete="off"
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        onScroll={(e) => sync(e.currentTarget)}
        onKeyDown={(e) => {
          // Tab inserta 2 espacios
          if (e.key === "Tab" && !e.shiftKey) {
            e.preventDefault();
            const t = e.currentTarget;
            const { selectionStart: a, selectionEnd: b } = t;
            onChange(value.slice(0, a) + "  " + value.slice(b));
            requestAnimationFrame(() => t.setSelectionRange(a + 2, a + 2));
          }
        }}
      />
    </div>
  );
}
