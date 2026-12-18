// 🎨 "Colores del Tema": todos los colores de tu CSS / JSON en una lista legible, con selector de
// color + opacidad en vivo. Cada cambio reescribe exactamente esa variable o línea del CSS.
import { useMemo } from "react";
import { BASE_VARS, GROUP_ORDER, extractColors, formatColor, jsonColorVars, parseColor, replaceAt, setJsonVar, upsertVar, varInfo } from "../lib/css-colors";
import { VAR_ALIASES } from "../lib/theme-engine";
import { downloadText } from "../lib/css-templates";
import { Icon } from "./Icon";

type Row = { key: string; group: string; label: string; detail: string; value: string; set: (v: string) => void; fromTheme?: boolean };

export function ThemeColors({ css, setCss, json, setJson, onExport }: { css: string; setCss: (v: string) => void; json: string; setJson: (v: string) => void; onExport: () => void }) {
  const hits = useMemo(() => extractColors(css), [css]);
  const jvars = useMemo(() => jsonColorVars(json), [json]);

  const rows: Row[] = [];
  hits.forEach((h, i) =>
    rows.push({
      key: `c${i}`,
      group: h.group,
      label: h.label,
      detail: h.prop.startsWith("--") ? `${h.prop} · ${h.selector.slice(0, 40)}` : "",
      value: h.value,
      // se re-extrae al cambiar: el índice i sigue apuntando al mismo color (no cambia la cantidad)
      set: (v) => {
        const cur = extractColors(css)[i];
        if (cur) setCss(replaceAt(css, cur, v));
      },
    }),
  );
  for (const jv of jvars) {
    const info = varInfo(jv.name) || varInfo(VAR_ALIASES[jv.name] || "");
    rows.push({ key: `j${jv.name}`, group: info?.[0] || "Otros colores detectados", label: info?.[1] || jv.name, detail: `JSON · ${jv.name}`, value: jv.value, set: (v) => setJson(setJsonVar(json, jv.name, v)) });
  }
  // colores base que tu tema aún no define: se muestran con el valor actual y se pueden añadir
  const defined = new Set([...hits.filter((h) => h.prop.startsWith("--")).map((h) => h.prop), ...jvars.map((j) => VAR_ALIASES[j.name] || j.name)]);
  const root = getComputedStyle(document.documentElement);
  for (const name of BASE_VARS) {
    if (defined.has(name)) continue;
    const cur = root.getPropertyValue(name).trim();
    if (!cur || !parseColor(cur)) continue;
    const info = varInfo(name)!;
    rows.push({ key: `b${name}`, group: info[0], label: info[1], detail: `${name} · del tema actual`, value: cur, fromTheme: true, set: (v) => setCss(upsertVar(css, name, v)) });
  }

  const groups = GROUP_ORDER.map((g) => [g, rows.filter((r) => r.group === g)] as const).filter(([, r]) => r.length);

  return (
    <div className="sc-theme-colors space-y-3">
      <p className="text-xs text-mute">
        Colores encontrados en tu CSS{jvars.length ? " y en el JSON" : ""} ({hits.length + jvars.length}). Al cambiarlos se actualiza la línea exacta y lo ves en vivo; pulsa <b>Aplicar</b> para guardarlo. Los marcados «del tema actual» se añaden a tu CSS al tocarlos.
      </p>
      {groups.map(([g, list]) => (
        <section key={g} className="sc-card rounded-xl border border-line p-2.5">
          <h4 className="mb-1.5 text-xs font-semibold tracking-wide text-mute uppercase">{g}</h4>
          <div className="space-y-1">
            {list.map((r) => (
              <ColorRow key={r.key} row={r} />
            ))}
          </div>
        </section>
      ))}
      <div className="flex flex-wrap gap-1.5">
        <button className="sc-btn btn btn-ghost text-xs" onClick={() => downloadText("mi-tema-colores.css", css)} disabled={!css.trim()}>
          <Icon name="download" className="sc-lead" /> Re-exportar .css
        </button>
        <button className="sc-btn btn btn-ghost text-xs" onClick={onExport}>
          <Icon name="upload" className="sc-lead" /> Exportar .squadtheme.json
        </button>
      </div>
    </div>
  );
}

function ColorRow({ row }: { row: Row }) {
  const c = parseColor(row.value);
  if (!c) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className="h-6 w-6 shrink-0 rounded border border-line" style={{ background: `linear-gradient(${row.value}, ${row.value}), repeating-conic-gradient(#8884 0 25%, transparent 0 50%) 0 0 / 8px 8px` }} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-fg">
          {row.label} {row.fromTheme && <span className="text-mute">(del tema actual)</span>}
        </div>
        {row.detail && <div className="truncate font-mono text-[10px] text-mute">{row.detail}</div>}
      </div>
      <input type="color" className="h-7 w-9 cursor-pointer rounded border border-line bg-transparent" value={c.hex} onChange={(e) => row.set(formatColor(e.target.value, c.alpha))} title="Color" />
      <input
        type="range"
        className="w-20"
        min={0}
        max={100}
        value={Math.round(c.alpha * 100)}
        onChange={(e) => row.set(formatColor(c.hex, Number(e.target.value) / 100))}
        title={`Opacidad ${Math.round(c.alpha * 100)}%`}
      />
      <span className="w-9 text-right tabular-nums text-mute">{Math.round(c.alpha * 100)}%</span>
      <code className="hidden w-36 truncate text-[10px] text-mute sm:block">{row.value}</code>
    </div>
  );
}
