import { useMemo, useRef, useState } from "react";
import { api } from "../lib/api";
import { deleteSelfChat, errMsg, openRoom, setState, setView, toast, updatePrefs, useApp, type View } from "../lib/store";
import type { Room, SectionId } from "../lib/types";
import { copy, fmtTime, roomIcon, roomTitle } from "../lib/util";
import { Avatar } from "./Avatar";
import { GroupEditor } from "./Connections";
import { Icon, withIcon, type IconName } from "./Icon";
import { VoiceChannels, VoiceDock } from "./Voice";
import { MyStatusLine, StatusPicker } from "./StatusPicker";
import { activityLine } from "../lib/presence";

const SECTION_LABEL: Record<SectionId, string> = {
  groups: "Salas del squad",
  dms: "Mensajes directos",
  self: "Yo a Yo",
  archived: "Archivados",
};

export const NAV: { view: View; icon: IconName; label: string; admin?: boolean }[] = [
  { view: "chat", icon: "chat", label: "Chats" },
  { view: "friends", icon: "friends", label: "Amigos" },
  { view: "wall", icon: "wall", label: "Mi muro" },
  { view: "calendar", icon: "calendar", label: "Calendario" },
  { view: "downloads", icon: "apps", label: "Apps" },
  { view: "settings", icon: "settings", label: "Ajustes" },
  { view: "admin", icon: "admin", label: "Admin", admin: true },
];

export default function Sidebar() {
  const me = useApp((s) => s.me)!;
  const role = useApp((s) => s.role);
  const users = useApp((s) => s.users);
  const rooms = useApp((s) => s.rooms);
  const prefs = useApp((s) => s.prefs);
  const active = useApp((s) => s.activeRoom);
  const view = useApp((s) => s.view);
  const connected = useApp((s) => s.connected);
  const [statusOpen, setStatusOpen] = useState(false);
  const typing = useApp((s) => s.typing);
  const pendingFriends = useApp((s) => s.friends.incoming.length);
  const [q, setQ] = useState("");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({ archived: true });
  const [newGroup, setNewGroup] = useState(false);

  const grouped = useMemo(() => {
    const order = new Map(prefs.roomOrder.map((id, i) => [id, i]));
    const archived = new Set(prefs.archived);
    const needle = q.trim().toLowerCase();
    const list = Object.values(rooms).filter((r) => !needle || roomTitle(r, users, me.id).toLowerCase().includes(needle));
    const sort = (a: Room, b: Room) => {
      const oa = order.get(a.id);
      const ob = order.get(b.id);
      if (oa !== undefined && ob !== undefined) return oa - ob;
      if (oa !== undefined) return -1;
      if (ob !== undefined) return 1;
      if (a.kind === "group" && b.kind === "group") return a.position - b.position;
      return b.last_msg_at - a.last_msg_at;
    };
    const out: Record<SectionId | "voice", Room[]> = { groups: [], dms: [], self: [], archived: [], voice: [] };
    for (const r of list) {
      if (archived.has(r.id)) out.archived.push(r);
      else if (r.kind === "group" && r.voice) out.voice.push(r);
      else if (r.kind === "group") out.groups.push(r);
      else if (r.kind === "dm") out.dms.push(r);
      else out.self.push(r);
    }
    for (const k of Object.keys(out) as (SectionId | "voice")[]) out[k].sort(sort);
    return out;
  }, [rooms, users, prefs.roomOrder, prefs.archived, q, me.id]);

  function moveSection(id: SectionId, dir: -1 | 1) {
    const s = [...prefs.sections];
    const i = s.indexOf(id);
    const j = i + dir;
    if (j < 0 || j >= s.length) return;
    [s[i], s[j]] = [s[j]!, s[i]!];
    updatePrefs({ sections: s });
  }

  function reorder(section: SectionId, fromId: string, toId: string) {
    const ids = grouped[section].map((r) => r.id);
    const from = ids.indexOf(fromId);
    const to = ids.indexOf(toId);
    if (from < 0 || to < 0 || from === to) return;
    ids.splice(to, 0, ids.splice(from, 1)[0]!);
    const rest = prefs.roomOrder.filter((id) => !ids.includes(id));
    updatePrefs({ roomOrder: [...ids, ...rest] });
  }

  function moveRoom(section: SectionId, id: string, dir: -1 | 1) {
    const ids = grouped[section].map((r) => r.id);
    const i = ids.indexOf(id);
    const t = ids[i + dir];
    if (t) reorder(section, id, t);
  }

  function toggleArchive(id: string) {
    const set = new Set(prefs.archived);
    if (set.has(id)) set.delete(id);
    else set.add(id);
    updatePrefs({ archived: [...set] });
    toast(set.has(id) ? "📦 Chat archivado" : "Chat restaurado");
  }

  async function newSelfChat() {
    const name = prompt("Nombre del chat Yo a Yo (p.ej. 📚 Ideas, 💸 Gastos):");
    if (!name?.trim()) return;
    try {
      const r = await api<Room>("/api/rooms/self", { body: { name } });
      setState((s) => ({ rooms: { ...s.rooms, [r.id]: r } }));
      openRoom(r.id);
    } catch (e) {
      toast(errMsg(e));
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* cabecera */}
      <div className="relative flex items-center gap-3 border-b border-line px-3 py-3">
        <button onClick={() => setStatusOpen(!statusOpen)} title="Cambiar estado">
          <Avatar user={{ ...me, online: true }} size={40} dot />
        </button>
        <div className="min-w-0 flex-1">
          <button className="block max-w-full truncate text-left font-semibold hover:underline" onClick={() => setView("settings")} title="Perfil y ajustes">
            {me.display_name}
          </button>
          <button className="block max-w-full text-left" onClick={() => setStatusOpen(!statusOpen)} title="Cambiar estado">
            <MyStatusLine />
          </button>
          <button
            className="flex items-center gap-1 font-mono text-[10px] text-mute hover:text-accent"
            onClick={async () => (await copy(me.friend_code)) && toast(`Copiado ${me.friend_code}`)}
            title="Copiar tu código de amigo"
          >
            {me.friend_code} <span>⧉</span>
          </button>
        </div>
        {statusOpen && <StatusPicker onClose={() => setStatusOpen(false)} />}
        <span title={connected ? "Conectado" : "Reconectando…"} className={`h-2.5 w-2.5 rounded-full ${connected ? "bg-green-500" : "animate-pulse bg-yellow-500"}`} />
        <button className="sc-btn btn btn-ghost px-2 text-xs" onClick={() => setState({ paletteOpen: true })} title="Buscar (Ctrl/⌘+K)">
          ⌘K
        </button>
      </div>

      {/* navegación (en móvil también aparece abajo) */}
      <nav className="hidden gap-1 border-b border-line px-2 py-1.5 md:flex">
        {NAV.filter((n) => !n.admin || role === "admin").map((n) => (
          <button
            key={n.view}
            onClick={() => (n.view === "wall" ? setState({ view: "wall", wallUser: me.id, mobileMain: true }) : n.view === "chat" ? setState({ view: "chat" }) : setView(n.view))}
            className={`relative flex-1 rounded-md py-1.5 text-lg transition hover:bg-panel2 ${view === n.view ? "bg-panel2" : ""}`}
            title={n.label}
          >
            <Icon name={n.icon} />
            {n.view === "friends" && pendingFriends > 0 && <span className="absolute top-0.5 right-1 h-2 w-2 rounded-full bg-accent2" />}
          </button>
        ))}
      </nav>

      <div className="px-3 py-2">
        <input className="sc-input input" placeholder="Buscar chats…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>

      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto pb-2">
        <VoiceChannels rooms={grouped.voice} active={active} />
        {prefs.sections.map((sec, si) => {
          const list = grouped[sec];
          if (sec === "archived" && list.length === 0) return null;
          return (
            <section key={sec} className="mb-1">
              <div className="group flex items-center gap-1 px-3 pt-2 pb-1 text-[11px] font-bold tracking-wider text-mute uppercase">
                <button className="flex-1 text-left" onClick={() => setCollapsed((c) => ({ ...c, [sec]: !c[sec] }))}>
                  {collapsed[sec] ? "▸" : "▾"} {SECTION_LABEL[sec]} {list.length > 0 && <span className="opacity-60">({list.length})</span>}
                </button>
                <span className="flex gap-0.5 opacity-0 transition group-hover:opacity-100">
                  <button disabled={si === 0} onClick={() => moveSection(sec, -1)} className="px-1 hover:text-fg disabled:opacity-30" title="Subir sección">
                    <Icon name="up" />
                  </button>
                  <button disabled={si === prefs.sections.length - 1} onClick={() => moveSection(sec, 1)} className="px-1 hover:text-fg disabled:opacity-30" title="Bajar sección">
                    <Icon name="down" />
                  </button>
                </span>
                {sec === "groups" && (
                  <button onClick={() => setNewGroup(true)} className="px-1 text-base hover:text-accent" title="Nuevo grupo privado">
                    +
                  </button>
                )}
                {sec === "self" && (
                  <button onClick={newSelfChat} className="px-1 text-base hover:text-accent" title="Nuevo chat Yo a Yo">
                    +
                  </button>
                )}
                {sec === "dms" && (
                  <button onClick={() => setView("friends")} className="px-1 text-base hover:text-accent" title="Nuevo mensaje directo">
                    +
                  </button>
                )}
              </div>
              {!collapsed[sec] && (
                <RoomList
                  rooms={list}
                  section={sec}
                  active={active}
                  meId={me.id}
                  users={users}
                  typing={typing}
                  archived={sec === "archived"}
                  onReorder={reorder}
                  onMove={moveRoom}
                  onArchive={toggleArchive}
                />
              )}
              {!collapsed[sec] && list.length === 0 && (
                <p className="px-4 py-1 text-xs text-mute italic">
                  {sec === "self" ? "Crea notas privadas temáticas con +" : sec === "dms" ? "Agrega amigos con su código SC#" : "Vacío"}
                </p>
              )}
            </section>
          );
        })}
      </div>

      <VoiceDock />
      {/* nav inferior móvil */}
      <nav className="safe-bottom flex border-t border-line bg-panel md:hidden">
        {NAV.filter((n) => (!n.admin || role === "admin") && n.view !== "chat").map((n) => (
          <button
            key={n.view}
            onClick={() => (n.view === "wall" ? setState({ view: "wall", wallUser: me.id, mobileMain: true }) : setView(n.view))}
            className="relative flex flex-1 flex-col items-center py-2 text-xl"
          >
            <Icon name={n.icon} />
            <span className="text-[10px] text-mute">{n.label}</span>
            {n.view === "friends" && pendingFriends > 0 && <span className="absolute top-1 right-1/4 h-2 w-2 rounded-full bg-accent2" />}
          </button>
        ))}
      </nav>
      {newGroup && <GroupEditor onClose={() => setNewGroup(false)} />}
    </div>
  );
}

function RoomList(props: {
  rooms: Room[];
  section: SectionId;
  active: string | null;
  meId: string;
  users: Record<string, import("../lib/types").User>;
  typing: Record<string, Record<string, number>>;
  archived: boolean;
  onReorder: (s: SectionId, from: string, to: string) => void;
  onMove: (s: SectionId, id: string, dir: -1 | 1) => void;
  onArchive: (id: string) => void;
}) {
  const { rooms, section, active, meId, users, typing } = props;
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement>(null);

  // Drag & Drop con Pointer Events (ratón + táctil) desde el asa ⋮⋮
  function onHandleDown(e: React.PointerEvent, id: string) {
    e.preventDefault();
    e.stopPropagation();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    setDragId(id);
  }
  function onHandleMove(e: React.PointerEvent) {
    if (!dragId) return;
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-room]") as HTMLElement | null;
    const id = el?.dataset.room;
    if (id && listRef.current?.contains(el)) setOverId(id);
  }
  function onHandleUp() {
    if (dragId && overId && dragId !== overId) props.onReorder(section, dragId, overId);
    setDragId(null);
    setOverId(null);
  }

  return (
    <ul ref={listRef} className="space-y-0.5 px-2">
      {rooms.map((r, i) => {
        const ic = roomIcon(r, users, meId);
        const typers = Object.keys(typing[r.id] || {}).filter((u) => u !== meId);
        return (
          <li
            key={r.id}
            data-room={r.id}
            className={`group relative flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-2 transition ${
              active === r.id ? "bg-panel2" : "hover:bg-panel2/60"
            } ${overId === r.id && dragId !== r.id ? "ring-2 ring-accent" : ""} ${dragId === r.id ? "opacity-50" : ""}`}
            onClick={() => openRoom(r.id)}
          >
            <span
              className="cursor-grab touch-none px-0.5 text-mute opacity-40 select-none group-hover:opacity-100"
              onPointerDown={(e) => onHandleDown(e, r.id)}
              onPointerMove={onHandleMove}
              onPointerUp={onHandleUp}
              onPointerCancel={onHandleUp}
              onClick={(e) => e.stopPropagation()}
              title="Arrastrar para reordenar"
            >
              ⋮⋮
            </span>
            {ic.user ? (
              <Avatar user={ic.user} size={38} dot />
            ) : (
              <div className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-full bg-panel2 text-lg">{ic.emoji}</div>
            )}
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-1">
                <span className={`truncate ${r.unread > 0 ? "font-bold" : "font-medium"}`}>{roomTitle(r, users, meId)}</span>
                <span className="ml-auto shrink-0 text-[10px] text-mute">{r.last_msg_at ? fmtTime(r.last_msg_at) : ""}</span>
              </div>
              <div className="flex items-center gap-1">
                <span className={`truncate text-xs ${typers.length || (ic.user?.online && ic.user.activity && !r.unread) ? "text-accent" : "text-mute"}`}>
                  {typers.length
                    ? "escribiendo…"
                    : ic.user?.online && ic.user.activity && !r.unread
                      ? activityLine(ic.user.activity)
                      : withIcon(r.last_preview || r.topic || " ")}
                </span>
                {r.unread > 0 && (
                  <span className="ml-auto shrink-0 rounded-full bg-accent px-1.5 text-[10px] font-bold text-onaccent">{r.unread > 99 ? "99+" : r.unread}</span>
                )}
              </div>
            </div>
            <span className="absolute top-1 right-1 hidden gap-0.5 rounded bg-panel px-0.5 text-xs shadow group-hover:flex">
              <button disabled={i === 0} onClick={(e) => (e.stopPropagation(), props.onMove(section, r.id, -1))} className="px-1 disabled:opacity-30" title="Subir">
                <Icon name="up" />
              </button>
              <button disabled={i === rooms.length - 1} onClick={(e) => (e.stopPropagation(), props.onMove(section, r.id, 1))} className="px-1 disabled:opacity-30" title="Bajar">
                <Icon name="down" />
              </button>
              <button onClick={(e) => (e.stopPropagation(), props.onArchive(r.id))} className="px-1" title={props.archived ? "Desarchivar" : "Archivar"}>
                <Icon name={props.archived ? "upload" : "package"} />
              </button>
              {r.kind === "self" && (
                <button onClick={(e) => (e.stopPropagation(), void deleteSelfChat(r))} className="px-1 hover:text-red-400" title="Borrar este chat Yo a Yo">
                  <Icon name="trash" />
                </button>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
