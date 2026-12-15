// Sanitizador de CSS (espejo del de Rust: server/src/css.rs) + encapsulado de muros.
// Se parsea, se valida con listas blancas y se RE-SERIALIZA. Bloquea expression(), javascript:,
// behavior/-moz-binding, @font-face (exfiltración por unicode-range), @import fuera de Google Fonts,
// url() no-https, image-set()/src(), selectores [value…]/[href…] (robo de tokens), escapes "\" y "<".

export const MAX_CSS = 64 * 1024;
const MAX_RULES = 3000;
const MAX_DEPTH = 3;
const SAFE_ATTRS = ["role", "type", "class", "id", "lang", "dir", "open", "disabled", "checked", "hidden", "tabindex"];
const FORBIDDEN = ["expression(", "javascript:", "vbscript:", "-moz-binding", "behavior", "image-set(", "cross-fade(", "element(", "paint(", "src(", "@", "{", "}"];

export class CssError extends Error {}
const fail = (m: string): never => {
  throw new CssError(m);
};

interface Rule {
  kind: "import" | "group" | "keyframes" | "style";
  prelude: string;
  name?: string;
  decls?: [string, string][];
  children?: Rule[];
  frames?: { sel: string; decls: [string, string][] }[];
}

export function sanitizeCss(input: string): string {
  return serialize(parse(input));
}

export function parse(input: string): Rule[] {
  if (input.length > MAX_CSS) fail(`el CSS supera ${MAX_CSS / 1024} KB`);
  if (!input.trim()) return [];
  precheck(input);
  const src = stripComments(input);
  const count = { n: 0 };
  return parseList(src, 0, count);
}

function precheck(s: string) {
  if (s.includes("\0")) fail("carácter nulo no permitido");
  if (s.includes("<")) fail("el carácter '<' no está permitido");
  if (s.includes("\\")) fail("los escapes con '\\' no están permitidos");
}

function stripComments(s: string): string {
  let out = "";
  let q: string | null = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (q) {
      if (c === "\n") fail("cadena sin cerrar");
      if (c === q) q = null;
      out += c;
      continue;
    }
    if (c === '"' || c === "'") {
      q = c;
      out += c;
      continue;
    }
    if (c === "/" && s[i + 1] === "*") {
      const end = s.indexOf("*/", i + 2);
      if (end < 0) fail("comentario /* sin cerrar");
      out += " ";
      i = end + 1;
      continue;
    }
    out += c;
  }
  if (q) fail("cadena sin cerrar");
  return out;
}

function readUntil(src: string, i: number, stops: string): [number, string | null] {
  let q: string | null = null;
  let paren = 0;
  for (; i < src.length; i++) {
    const c = src[i]!;
    if (q) {
      if (c === q) q = null;
    } else if (c === '"' || c === "'") q = c;
    else if (c === "(") paren++;
    else if (c === ")") {
      paren--;
      if (paren < 0) fail("paréntesis ')' sobrante");
    } else if (paren === 0 && stops.includes(c)) return [i, c];
  }
  return [i, null];
}

function blockEnd(src: string, open: number): number {
  let depth = 0;
  let q: string | null = null;
  for (let k = open; k < src.length; k++) {
    const c = src[k]!;
    if (q) {
      if (c === q) q = null;
      continue;
    }
    if (c === '"' || c === "'") q = c;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return k;
  }
  return fail("falta una llave '}' de cierre");
}

const ws = (x: string) => x.trim().split(/\s+/).filter(Boolean).join(" ");
const clip = (x: string, n = 40) => x.trim().slice(0, n);

function parseList(src: string, depth: number, count: { n: number }): Rule[] {
  if (depth > MAX_DEPTH) fail("demasiados niveles de @media/@supports anidados");
  const out: Rule[] = [];
  let imports = 0;
  let i = 0;
  while (i < src.length) {
    if (/\s/.test(src[i]!)) {
      i++;
      continue;
    }
    if (++count.n > MAX_RULES) fail(`demasiadas reglas (máx. ${MAX_RULES})`);
    if (src[i] === "}") fail("llave '}' sobrante");
    if (src[i] === "@") {
      let j = i + 1;
      while (j < src.length && /[A-Za-z0-9-]/.test(src[j]!)) j++;
      const name = src.slice(i + 1, j).toLowerCase();
      const [end, stop] = readUntil(src, j, "{;}");
      const prelude = ws(src.slice(j, end));
      if (name === "import") {
        if (stop && stop !== ";") fail("@import debe terminar en ';'");
        if (depth > 0) fail("@import solo se permite al inicio de la hoja");
        if (++imports > 8) fail("máximo 8 @import");
        out.push({ kind: "import", prelude: importUrl(prelude) });
        i = end + 1;
      } else if (name === "media" || name === "supports" || name === "container") {
        if (stop !== "{") fail(`@${name} necesita un bloque { }`);
        checkPrelude(name, prelude);
        const close = blockEnd(src, end);
        out.push({ kind: "group", name, prelude, children: parseList(src.slice(end + 1, close), depth + 1, count) });
        i = close + 1;
      } else if (name === "keyframes" || name === "-webkit-keyframes") {
        if (stop !== "{") fail("@keyframes necesita un bloque { }");
        if (!validIdent(prelude)) fail(`nombre de @keyframes inválido: ${prelude}`);
        const close = blockEnd(src, end);
        out.push({ kind: "keyframes", name, prelude, frames: parseFrames(src.slice(end + 1, close)) });
        i = close + 1;
      } else if (name === "font-face") {
        fail("@font-face no está permitido (puede filtrar texto en pantalla); usa @import de fonts.googleapis.com");
      } else fail(name ? `@${name} no está permitido` : "'@' suelto");
      continue;
    }
    const [end, stop] = readUntil(src, i, "{;}");
    if (stop !== "{") fail(`se esperaba '{' después de «${clip(src.slice(i, end))}»`);
    const sel = checkSelector(src.slice(i, end));
    const close = blockEnd(src, end);
    out.push({ kind: "style", prelude: sel, decls: parseDecls(src.slice(end + 1, close)) });
    i = close + 1;
  }
  // los @import siempre primero
  return [...out.filter((r) => r.kind === "import"), ...out.filter((r) => r.kind !== "import")];
}

function parseFrames(src: string) {
  const frames: { sel: string; decls: [string, string][] }[] = [];
  let i = 0;
  while (i < src.length) {
    if (/\s/.test(src[i]!)) {
      i++;
      continue;
    }
    const [end, stop] = readUntil(src, i, "{;}");
    if (stop !== "{") fail("bloque de @keyframes inválido");
    const sel = ws(src.slice(i, end));
    const ok =
      sel &&
      sel.split(",").every((p) => {
        const t = p.trim().toLowerCase();
        if (t === "from" || t === "to") return true;
        const v = Number(t.slice(0, -1));
        return t.endsWith("%") && t.length > 1 && !isNaN(v) && v >= 0 && v <= 100;
      });
    if (!ok) fail(`selector de keyframe inválido: ${sel}`);
    const close = blockEnd(src, end);
    frames.push({ sel, decls: parseDecls(src.slice(end + 1, close)) });
    i = close + 1;
  }
  return frames;
}

function parseDecls(src: string): [string, string][] {
  const out: [string, string][] = [];
  let i = 0;
  while (i < src.length) {
    const [end, stop] = readUntil(src, i, ";{}");
    if (stop === "{" || stop === "}") fail("CSS anidado no soportado dentro de una regla");
    const decl = src.slice(i, end).trim();
    i = end + 1;
    if (!decl) continue;
    const colon = decl.indexOf(":");
    if (colon < 0) fail(`declaración inválida: «${clip(decl)}»`);
    const rawName = decl.slice(0, colon).trim();
    const value = decl.slice(colon + 1).trim();
    const lname = rawName.toLowerCase();
    const ok = validCustomProp(rawName) || (/^[a-z-]{1,60}$/.test(lname) && !lname.startsWith("--"));
    if (!ok) fail(`propiedad inválida: «${clip(rawName)}»`);
    if (lname.includes("binding") || lname.includes("behavior") || lname === "src") fail(`la propiedad ${lname} no está permitida`);
    const name = rawName.startsWith("--") ? rawName : lname;
    out.push([name, sanitizeValue(name, value)]);
  }
  return out;
}

export function sanitizeValue(name: string, raw: string): string {
  const v = ws(raw);
  if (!v) fail(`${name}: valor vacío`);
  if (v.length > 4000) fail(`${name}: valor demasiado largo`);
  const lower = v.toLowerCase();
  for (const bad of FORBIDDEN) if (lower.includes(bad)) fail(`${name}: «${bad}» no está permitido`);
  for (let k = lower.indexOf("attr("); k >= 0; k = lower.indexOf("attr(", k + 5)) {
    const arg = lower.slice(k + 5).trimStart();
    if (!arg.startsWith("data-") && !arg.startsWith("aria-")) fail(`${name}: attr() solo con atributos data-* o aria-*`);
  }
  let out = "";
  let i = 0;
  for (let p = lower.indexOf("url(", i); p >= 0; p = lower.indexOf("url(", i)) {
    out += v.slice(i, p);
    const rest = v.slice(p + 4);
    const restTrim = rest.trimStart();
    const lead = rest.length - restTrim.length;
    let url: string;
    let consumed: number;
    const q = restTrim[0];
    if (q === '"' || q === "'") {
      const close = restTrim.indexOf(q, 1);
      if (close < 0) fail(`${name}: url() sin cerrar`);
      const after = restTrim.slice(close + 1).trimStart();
      if (!after.startsWith(")")) fail(`${name}: url() mal formada`);
      url = restTrim.slice(1, close);
      consumed = restTrim.length - after.length + 1;
    } else {
      const close = restTrim.indexOf(")");
      if (close < 0) fail(`${name}: url() sin cerrar`);
      url = restTrim.slice(0, close).trim();
      consumed = close + 1;
    }
    const safe = safeUrl(url);
    if (!safe) fail(`${name}: url() solo admite https:// (p. ej. res.cloudinary.com): ${clip(url, 60)}`);
    out += `url("${safe}")`;
    i = p + 4 + lead + consumed;
  }
  return out + v.slice(i);
}

export function sanitizeVar(name: string, value: string): string {
  if (!validCustomProp(name)) fail(`variable inválida: ${name} (usa --nombre)`);
  precheck(value);
  if (value.includes(";")) fail(`${name}: el valor no puede contener ';'`);
  return sanitizeValue(name, value);
}

export function safeUrl(u: string): string | null {
  u = u.trim();
  if (!u || u.length > 1000 || /[\s"'()<>\\`\x00-\x1f]/.test(u)) return null;
  const m = /^https:\/\/([^/?#]+)/.exec(u);
  if (m) {
    const [h, port = ""] = m[1]!.split(":");
    return h && h.includes(".") && /^[A-Za-z0-9.-]+$/.test(h) && !h.startsWith(".") && /^\d*$/.test(port) ? u : null;
  }
  if (/^\/uploads\/[A-Za-z0-9._/-]+$/.test(u) && !u.includes("..")) return u;
  return null;
}

function importUrl(p: string): string {
  let inner = p.trim();
  if (/^url\(/i.test(inner)) {
    if (!inner.endsWith(")")) fail("@import url() mal formada");
    inner = inner.slice(4, -1).trim();
  }
  inner = inner.replace(/^["']|["']$/g, "");
  if (!inner.startsWith("https://fonts.googleapis.com/") || inner.length > 600 || !/^[A-Za-z0-9\-._~:/?#@!$&*+,;=%]+$/.test(inner))
    fail("@import solo se permite hacia https://fonts.googleapis.com/…");
  return inner;
}

function checkPrelude(name: string, p: string) {
  const l = p.toLowerCase();
  if (!p || p.length > 500 || l.includes("url(") || l.includes("expression") || l.includes("javascript") || /[{};@"']/.test(p))
    fail(`condición de @${name} inválida`);
}

function checkSelector(raw: string): string {
  const sel = ws(raw);
  if (!sel) fail("selector vacío");
  if (sel.length > 2000) fail("selector demasiado largo");
  const l = sel.toLowerCase();
  if (l.includes("url(") || l.includes("expression") || /[{};@]/.test(sel)) fail(`selector inválido: ${clip(sel, 60)}`);
  let q: string | null = null;
  for (let i = 0; i < sel.length; i++) {
    const c = sel[i]!;
    if (q) {
      if (c === q) q = null;
    } else if (c === '"' || c === "'") q = c;
    else if (c === "[") {
      const m = /^\s*([A-Za-z0-9_|*-]*)/.exec(sel.slice(i + 1))!;
      const attr = (m[1]!.split("|").pop() || "").toLowerCase();
      if (!(attr.startsWith("data-") || attr.startsWith("aria-") || SAFE_ATTRS.includes(attr)))
        fail(`selector de atributo [${attr}] no permitido (anti-exfiltración): usa data-* o aria-*`);
    }
  }
  return sel;
}

const validIdent = (x: string) => /^[A-Za-z_-][A-Za-z0-9_-]{0,63}$/.test(x);
export const validCustomProp = (x: string) => /^--[A-Za-z0-9_-]{1,64}$/.test(x);

// ---------------- serialización ----------------

function serialize(rules: Rule[], rename?: (n: string) => string): string {
  const decl = (d: [string, string][]) => d.map(([k, v]) => `${k}:${rename && /^(-webkit-)?animation(-name)?$/.test(k) ? renameAnim(v, rename) : v}`).join(";");
  return rules
    .map((r) => {
      if (r.kind === "import") return `@import url("${r.prelude}");`;
      if (r.kind === "group") return `@${r.name} ${r.prelude}{${serialize(r.children!, rename)}}`;
      if (r.kind === "keyframes") return `@${r.name} ${rename ? rename(r.prelude) : r.prelude}{${r.frames!.map((f) => `${f.sel}{${decl(f.decls)}}`).join("")}}`;
      return `${r.prelude}{${decl(r.decls!)}}`;
    })
    .join("\n");
}

let animNames = new Set<string>();
function renameAnim(v: string, rename: (n: string) => string) {
  return v.replace(/[A-Za-z_-][A-Za-z0-9_-]*/g, (w) => (animNames.has(w) ? rename(w) : w));
}

// ---------------- encapsulado de muros (CSS de otra persona) ----------------

/** Divide una lista de selectores por comas de primer nivel (respetando () y cadenas). */
function splitSelectors(sel: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let q: string | null = null;
  let cur = "";
  for (const c of sel) {
    if (q) {
      if (c === q) q = null;
    } else if (c === '"' || c === "'") q = c;
    else if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (c === "," && depth === 0) {
      out.push(cur.trim());
      cur = "";
      continue;
    }
    cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

function scopeSelector(sel: string, scope: string): string {
  return splitSelectors(sel)
    .map((s) => {
      // :root / html / body / :host → el propio contenedor del muro
      let t = s.replace(/^(:root|html|body|:host)(?![\w-])\s*/i, () => `${scope} `).trim();
      if (!t.startsWith(scope)) {
        if (/^[>+~]/.test(t)) fail("un selector de muro no puede empezar con un combinador (>, +, ~)");
        t = `${scope} ${t}`;
      }
      // nunca salir del contenedor hacia hermanos
      if (new RegExp(`^${scope.replace(/[#-]/g, "\\$&")}\\s*[+~]`).test(t)) fail("los combinadores + y ~ no pueden salir del muro");
      return t.replace(/\s+/g, " ");
    })
    .join(",");
}

function scopeRules(rules: Rule[], scope: string): Rule[] {
  return rules.map((r) => {
    if (r.kind === "style") return { ...r, prelude: scopeSelector(r.prelude, scope) };
    if (r.kind === "group") return { ...r, children: scopeRules(r.children!, scope) };
    return r;
  });
}

/**
 * CSS de un muro ajeno → encapsulado en `#profile-wall-<id>`:
 * todos los selectores quedan dentro del contenedor, :root/html/body apuntan al contenedor,
 * y los @keyframes se renombran para no pisar las animaciones de tu propia interfaz.
 * (El contenedor además usa `contain: paint` + `transform`, así ni `position: fixed` escapa.)
 */
export function scopeWallCss(css: string, ownerId: string): string {
  const safeId = ownerId.replace(/[^A-Za-z0-9_-]/g, "");
  const scope = `#profile-wall-${safeId}`;
  const rules = scopeRules(parse(css), scope);
  animNames = new Set(rules.filter((r) => r.kind === "keyframes").map((r) => r.prelude));
  const collect = (rs: Rule[]) => rs.forEach((r) => (r.kind === "keyframes" ? animNames.add(r.prelude) : r.children && collect(r.children)));
  collect(rules);
  const out = serialize(rules, (n) => `w${safeId.slice(0, 8)}-${n}`);
  animNames = new Set();
  return out;
}
