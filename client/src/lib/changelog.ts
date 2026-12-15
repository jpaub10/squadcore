// 📜 Novedades: se leen del CHANGELOG.md de la raíz del repositorio (el mismo que ven en GitHub),
// incrustado en la app al compilar. Formato: "## vX.Y.Z — fecha", resumen en _cursiva_, viñetas "- ".
import raw from "../../../CHANGELOG.md?raw";

export interface Release {
  version: string;
  date: string;
  summary: string;
  items: string[];
}

export function parseChangelog(md: string): Release[] {
  const out: Release[] = [];
  let cur: Release | null = null;
  const text = md.replace(/\r\n/g, "\n").replace(/<!--[\s\S]*?-->/g, "");
  for (const line of text.split("\n")) {
    const h = /^##\s+v?(\d+\.\d+\.\d+)\s*(?:[—–-]\s*(.+))?$/.exec(line.trim());
    if (h) {
      cur = { version: h[1]!, date: (h[2] || "").trim(), summary: "", items: [] };
      out.push(cur);
      continue;
    }
    if (!cur) continue;
    const t = line.trim();
    if (/^_.+_$/.test(t) && !cur.summary) cur.summary = t.slice(1, -1);
    else if (/^[-*]\s+/.test(t)) cur.items.push(t.replace(/^[-*]\s+/, ""));
    else if (t && /^\s{2,}\S/.test(line) && cur.items.length) cur.items[cur.items.length - 1] += " " + t; // continuación de viñeta
  }
  return out;
}

export const RELEASES: Release[] = parseChangelog(raw);

// abrir el panel de novedades desde cualquier parte (p. ej. el aviso "se actualizó")
const openers = new Set<(v?: string) => void>();
export function onOpenChangelog(fn: (v?: string) => void) {
  openers.add(fn);
  return () => void openers.delete(fn);
}
export function openChangelog(version?: string) {
  openers.forEach((f) => f(version));
}
