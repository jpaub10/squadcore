import { Fragment, useEffect, useState, type ReactNode } from "react";
import { RELEASES, onOpenChangelog, type Release } from "../lib/changelog";
import { Icon } from "./Icon";

/** **negrita**, _cursiva_ y `código` → nodos React (sin HTML crudo). */
function inline(s: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\*\*(.+?)\*\*|`(.+?)`|_(.+?)_/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push(s.slice(last, m.index));
    if (m[1]) out.push(<b key={k++}>{m[1]}</b>);
    else if (m[2]) out.push(<code key={k++} className="rounded bg-shade/20 px-1 text-[0.9em]">{m[2]}</code>);
    else if (m[3]) out.push(<i key={k++}>{m[3]}</i>);
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push(s.slice(last));
  return out;
}

function ReleaseCard({ r, current }: { r: Release; current: boolean }) {
  return (
    <section className="changelog-release rounded-lg border border-line bg-panel/60 p-3">
      <div className="flex flex-wrap items-baseline gap-2">
        <h3 className="text-base font-semibold">v{r.version}</h3>
        {current && <span className="rounded-full bg-accent/20 px-2 py-0.5 text-[10px] font-semibold text-accent">tu versión</span>}
        {r.date && <span className="text-xs text-mute">{r.date}</span>}
      </div>
      {r.summary && <p className="mt-1 text-sm text-mute italic">{r.summary}</p>}
      <ul className="mt-2 space-y-1.5 text-sm">
        {r.items.map((it, i) => (
          <li key={i} className="flex gap-2">
            <span className="text-accent">•</span>
            <span>{inline(it)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Historial completo de cambios (Descargas). */
export function ChangelogList({ limit }: { limit?: number }) {
  const [all, setAll] = useState(false);
  const list = all || !limit ? RELEASES : RELEASES.slice(0, limit);
  return (
    <div className="changelog space-y-3">
      {list.map((r) => (
        <Fragment key={r.version}>
          <ReleaseCard r={r} current={r.version === __APP_VERSION__} />
        </Fragment>
      ))}
      {limit && RELEASES.length > limit && (
        <button className="sc-btn btn btn-ghost w-full text-sm" onClick={() => setAll(!all)}>
          {all ? "Ver menos" : `Ver todas las versiones (${RELEASES.length})`}
        </button>
      )}
      <a className="block text-center text-xs text-mute underline" href="https://github.com/jpaub10/squadcore/blob/main/CHANGELOG.md" target="_blank" rel="noreferrer">
        Ver el registro de cambios en GitHub
      </a>
    </div>
  );
}

/** Ventana "Novedades" que se abre desde el aviso de actualización. */
export function ChangelogModal() {
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => onOpenChangelog((v) => setOpen(v ?? __APP_VERSION__)), []);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && setOpen(null);
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open]);
  if (!open) return null;
  const idx = Math.max(0, RELEASES.findIndex((r) => r.version === open));
  const shown = RELEASES.slice(idx, idx + 3);
  return (
    <div className="changelog-modal fixed inset-0 z-[90] flex items-end justify-center bg-backdrop/60 p-0 md:items-center md:p-6" onClick={() => setOpen(null)}>
      <div className="safe-bottom flex max-h-[85vh] w-full max-w-lg flex-col rounded-t-2xl border border-line bg-bg shadow-2xl md:rounded-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-line px-4 py-3">
          <Icon name="sparkles" className="text-accent" />
          <h2 className="flex-1 font-semibold">Novedades de SquadCore</h2>
          <button className="sc-btn btn btn-ghost" onClick={() => setOpen(null)} title="Cerrar">
            <Icon name="close" />
          </button>
        </div>
        <div className="space-y-3 overflow-y-auto p-4">
          {shown.length ? shown.map((r) => <ReleaseCard key={r.version} r={r} current={r.version === __APP_VERSION__} />) : <p className="text-sm text-mute">Sin notas para esta versión.</p>}
          <a className="block text-center text-xs text-mute underline" href="https://github.com/jpaub10/squadcore/blob/main/CHANGELOG.md" target="_blank" rel="noreferrer">
            Historial completo
          </a>
        </div>
      </div>
    </div>
  );
}
