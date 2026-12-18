import { useMemo } from "react";
import { openRoom, setState, setView, useApp } from "../lib/store";
import { roomIcon, roomTitle } from "../lib/util";
import { Avatar } from "./Avatar";
import { NAV } from "./Sidebar";
import { Icon } from "./Icon";

/** Barra superior horizontal (layout `sidebarPosition: "top"` del JSON). */
export default function TopNav() {
  const me = useApp((s) => s.me)!;
  const role = useApp((s) => s.role);
  const rooms = useApp((s) => s.rooms);
  const users = useApp((s) => s.users);
  const archived = useApp((s) => s.prefs.archived);
  const active = useApp((s) => s.activeRoom);
  const view = useApp((s) => s.view);

  const list = useMemo(() => {
    const arch = new Set(archived);
    return Object.values(rooms)
      .filter((r) => !arch.has(r.id))
      .sort((a, b) => (a.kind === "group" ? 0 : 1) - (b.kind === "group" ? 0 : 1) || (a.kind === "group" && b.kind === "group" ? a.position - b.position : b.last_msg_at - a.last_msg_at));
  }, [rooms, archived]);

  return (
    <nav className="sc-topnav flex items-center gap-2 border-b border-line bg-panel px-3 py-2">
      <img src="/icons/icon.svg" width={28} height={28} alt="" className="rounded-lg" />
      <div className="flex shrink-0 gap-0.5">
        {NAV.filter((n) => !n.admin || role === "admin").map((n) => (
          <button key={n.view} title={n.label} onClick={() => setView(n.view)} className={`rounded-lg px-2 py-1 text-lg ${view === n.view ? "bg-accent/20" : "hover:bg-panel2"}`}>
            <Icon name={n.icon} />
          </button>
        ))}
      </div>
      <div className="scroll-thin flex min-w-0 flex-1 gap-1.5 overflow-x-auto py-0.5">
        {list.map((r) => {
          const ic = roomIcon(r, users, me.id);
          const on = view === "chat" && active === r.id;
          return (
            <button
              key={r.id}
              data-room={r.id}
              onClick={() => openRoom(r.id)}
              className={`flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-sm ${on ? "border-accent bg-accent/20" : "border-line hover:bg-panel2"}`}
            >
              {ic.user ? <Avatar user={ic.user} size={18} /> : <span>{ic.emoji}</span>}
              <span className="max-w-32 truncate">{roomTitle(r, users, me.id)}</span>
              {r.unread > 0 && <span className="rounded-full bg-accent px-1.5 text-[10px] font-bold text-onaccent">{r.unread}</span>}
            </button>
          );
        })}
      </div>
      <button className="sc-btn btn btn-ghost shrink-0 px-2 text-xs" onClick={() => setState({ paletteOpen: true })}>
        Ctrl K
      </button>
    </nav>
  );
}
