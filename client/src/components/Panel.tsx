import type { ReactNode } from "react";
import { setState } from "../lib/store";
import { Icon, withIcon } from "./Icon";

/** Contenedor común de las vistas secundarias (con botón atrás en móvil). */
export function Panel({ title, actions, children, wide }: { title: ReactNode; actions?: ReactNode; children: ReactNode; wide?: boolean }) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex items-center gap-3 border-b border-line bg-panel px-3 py-3">
        <button className="text-xl md:hidden" onClick={() => setState({ mobileMain: false })} aria-label="Volver">
          <Icon name="back" />
        </button>
        <h2 className="panel-title min-w-0 flex-1 truncate text-lg font-semibold">{withIcon(title)}</h2>
        {actions}
      </header>
      <div className="scroll-thin safe-bottom min-h-0 flex-1 overflow-y-auto">
        <div className={`mx-auto w-full space-y-4 p-4 ${wide ? "max-w-6xl" : "max-w-3xl"}`}>{children}</div>
      </div>
    </div>
  );
}

export function Section({ title, children, right }: { title: string; children: ReactNode; right?: ReactNode }) {
  return (
    <section className="section-card sc-card card p-4">
      <div className="mb-3 flex items-center gap-2">
        <h3 className="section-title flex-1 font-semibold">{withIcon(title)}</h3>
        {right}
      </div>
      {children}
    </section>
  );
}
