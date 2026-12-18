import { useMemo, useState } from "react";
import { getState, openDm, openRoom, openWall, setState, setView, updatePrefs, useApp } from "../lib/store";
import type { ThemeId } from "../lib/types";
import { roomTitle } from "../lib/util";

interface Item {
  id: string;
  label: string;
  hint: string;
  run: () => void;
}

const THEMES: [ThemeId, string][] = [
  ["wa-night", "WhatsApp Nocturno"],
  ["discord-nitro", "Discord Nitro"],
  ["amber-crt", "Siemens Amber CRT"],
  ["cyber-y2k", "Cyber Y2K"],
  ["paper", "Papel Editorial"],
];

export default function Palette() {
  const rooms = useApp((s) => s.rooms);
  const users = useApp((s) => s.users);
  const me = useApp((s) => s.me)!;
  const role = useApp((s) => s.role);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);

  const items = useMemo<Item[]>(() => {
    const all: Item[] = [
      ...Object.values(rooms).map((r) => ({
        id: "r" + r.id,
        label: roomTitle(r, users, me.id),
        hint: r.kind === "group" ? "Sala" : r.kind === "dm" ? "DM" : "Yo a Yo",
        run: () => openRoom(r.id),
      })),
      ...Object.values(users)
        .filter((u) => u.id !== me.id)
        .flatMap((u) => [
          { id: "dm" + u.id, label: `Mensaje a ${u.display_name}`, hint: "@" + u.handle, run: () => openDm(u.id) },
          { id: "w" + u.id, label: `Muro de ${u.display_name}`, hint: "Collage", run: () => openWall(u.id) },
        ]),
      { id: "v-wall", label: "Mi muro", hint: "Ir", run: () => openWall(me.id) },
      { id: "v-friends", label: "Amigos y solicitudes", hint: "Ir", run: () => setView("friends") },
      { id: "v-cal", label: "Calendario y recordatorios", hint: "Ir", run: () => setView("calendar") },
      { id: "v-dl", label: "Descargar apps (PC & móvil)", hint: "Ir", run: () => setView("downloads") },
      { id: "v-studio", label: "⚡ Código Libre (CSS & JSON)", hint: "Ir", run: () => setView("studio") },
      { id: "v-settings", label: "Ajustes y personalización", hint: "Ir", run: () => setView("settings") },
      ...(role === "admin" ? [{ id: "v-admin", label: "Panel Admin", hint: "Ir", run: () => setView("admin") }] : []),
      ...THEMES.map(([id, name]) => ({ id: "t" + id, label: `Tema: ${name}`, hint: "Atmósfera", run: () => updatePrefs({ theme: id }) })),
      {
        id: "side",
        label: "Mover barra lateral al otro lado",
        hint: "Layout",
        run: () => updatePrefs({ sidebar: getState().prefs.sidebar === "left" ? "right" : "left" }),
      },
    ];
    const n = q.trim().toLowerCase();
    return (n ? all.filter((i) => i.label.toLowerCase().includes(n) || i.hint.toLowerCase().includes(n)) : all).slice(0, 40);
  }, [q, rooms, users, me.id, role]);

  function run(i: Item | undefined) {
    if (!i) return;
    setState({ paletteOpen: false });
    i.run();
  }

  return (
    <div className="sc-modal fixed inset-0 z-50 flex items-start justify-center bg-backdrop/50 p-4 pt-[12vh]" onClick={() => setState({ paletteOpen: false })}>
      <div className="sc-card card pop w-full max-w-lg overflow-hidden shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <input
          autoFocus
          className="w-full border-b border-line bg-transparent px-4 py-3 text-base outline-none"
          placeholder="Salta a un chat, persona, muro o acción…"
          value={q}
          onChange={(e) => (setQ(e.target.value), setSel(0))}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") (e.preventDefault(), setSel((s) => Math.min(s + 1, items.length - 1)));
            else if (e.key === "ArrowUp") (e.preventDefault(), setSel((s) => Math.max(s - 1, 0)));
            else if (e.key === "Enter") run(items[sel]);
          }}
        />
        <ul className="scroll-thin max-h-[50vh] overflow-y-auto py-1">
          {items.map((i, idx) => (
            <li key={i.id}>
              <button
                className={`flex w-full items-center justify-between px-4 py-2 text-left text-sm ${idx === sel ? "bg-accent text-onaccent" : "hover:bg-panel2"}`}
                onMouseEnter={() => setSel(idx)}
                onClick={() => run(i)}
              >
                <span className="truncate">{i.label}</span>
                <span className="ml-3 shrink-0 text-xs opacity-70">{i.hint}</span>
              </button>
            </li>
          ))}
          {items.length === 0 && <li className="px-4 py-3 text-sm text-mute">Sin resultados</li>}
        </ul>
        <div className="border-t border-line px-4 py-1.5 text-[11px] text-mute">↑↓ navegar · Enter abrir · Esc cerrar</div>
      </div>
    </div>
  );
}
