import { useEffect, useMemo, useRef, useState } from "react";
import { openPhoto, openProfile, openUserMenu } from "./UserCard";
import { ChatCustomize } from "./ChatCustomize";
import { isLockedChat, isOpenNow, openLockedChat, toggleChatLock, useChatLockRev } from "../lib/chatlock";
import { api } from "../lib/api";
import { deleteSelfChat, errMsg, markRead, openRoom, setState, setView, toast, toggleMute, updatePrefs, useApp, type View } from "../lib/store";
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
  // «Cambiar estado» desde tu propio menú de usuario
  useEffect(() => {
    const open = () => setStatusOpen(true);
    window.addEventListener("sc-open-status", open);
    return () => window.removeEventListener("sc-open-status", open);
  }, []);
  const typing = useApp((s) => s.typing);
  const pendingFriends = useApp((s) => s.friends.incoming.length);
  const [q, setQ] = useState("");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({ archived: true });
  const [newGroup, setNewGroup] = useState(false);
  // 📱 menú de un chat: mantener pulsado (móvil) o clic derecho (PC)
  const [menu, setMenu] = useState<{ room: Room; section: SectionId; x: number; y: number } | null>(null);
  const [customize, setCustomize] = useState<Room | null>(null);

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
        <button onClick={(e) => openUserMenu(me.id, e)} title="Tu foto · Tu perfil como lo ven los demás · Tu muro">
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
                  onMenu={(room, x, y) => setMenu({ room, section: sec, x, y })}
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
      {menu && (
        <RoomMenu
          {...menu}
          meId={me.id}
          muted={(prefs.muted || []).includes(menu.room.id)}
          archived={prefs.archived.includes(menu.room.id)}
          first={grouped[menu.section][0]?.id === menu.room.id}
          onClose={() => setMenu(null)}
          onTop={() => {
            const first = grouped[menu.section][0];
            if (first) reorder(menu.section, menu.room.id, first.id);
          }}
          onArchive={() => toggleArchive(menu.room.id)}
          onCustomize={async () => (await openLockedChat(menu.room.id)) && setCustomize(menu.room)}
        />
      )}
      {customize && <ChatCustomize room={customize} onClose={() => setCustomize(null)} />}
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
  onMenu: (room: Room, x: number, y: number) => void;
}) {
  const { rooms, section, active, meId, users, typing } = props;
  useChatLockRev();
  // mantener pulsado ~0,5 s sin mover el dedo = menú (iOS no lanza "contextmenu"; Android sí: se deduplica)
  const press = useRef<{ t: number; x: number; y: number; id: string } | null>(null);
  const firedAt = useRef(0);
  const [pressing, setPressing] = useState<string | null>(null);
  const openMenu = (r: Room, x: number, y: number) => {
    if (Date.now() - firedAt.current < 700) return;
    firedAt.current = Date.now();
    setPressing(null);
    navigator.vibrate?.(15);
    props.onMenu(r, x, y);
  };
  const cancelPress = () => {
    if (press.current) window.clearTimeout(press.current.t);
    press.current = null;
    setPressing(null);
  };
  const enter = async (id: string) => {
    if (Date.now() - firedAt.current < 700) return; // el toque que abrió el menú no abre el chat
    if (await openLockedChat(id)) openRoom(id);
  };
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
        const hidden = isLockedChat(r.id) && !isOpenNow(r.id);
        const typers = hidden ? [] : Object.keys(typing[r.id] || {}).filter((u) => u !== meId);
        return (
          <li
            key={r.id}
            data-room={r.id}
            className={`sc-room-item group relative flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-2 transition ${pressing === r.id ? "sc-pressing" : ""} ${
              active === r.id ? "bg-panel2" : "hover:bg-panel2/60"
            } ${overId === r.id && dragId !== r.id ? "ring-2 ring-accent" : ""} ${dragId === r.id ? "opacity-50" : ""}`}
            onClick={() => void enter(r.id)}
            onContextMenu={(e) => {
              e.preventDefault();
              openMenu(r, e.clientX, e.clientY);
            }}
            onPointerDown={(e) => {
              if (e.pointerType === "mouse") return;
              cancelPress();
              const { clientX: x, clientY: y } = e;
              setPressing(r.id);
              press.current = { id: r.id, x, y, t: window.setTimeout(() => openMenu(r, x, y), 480) };
            }}
            onPointerMove={(e) => {
              const p = press.current;
              if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 10) cancelPress();
            }}
            onPointerUp={cancelPress}
            onPointerCancel={cancelPress}
            onPointerLeave={cancelPress}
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
                {isLockedChat(r.id) && <Icon name="lock" className="shrink-0 text-[11px] text-mute" />}
                <span className="ml-auto shrink-0 text-[10px] text-mute">{r.last_msg_at ? fmtTime(r.last_msg_at) : ""}</span>
              </div>
              <div className="flex items-center gap-1">
                <span className={`truncate text-xs ${typers.length || (ic.user?.online && ic.user.activity && !r.unread) ? "text-accent" : "text-mute"}`}>
                  {hidden
                    ? <i>Chat bloqueado</i>
                    : typers.length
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

/** 📱 Opciones de un chat (como en WhatsApp): mantener pulsado en el móvil o clic derecho en el PC. */
function RoomMenu(props: {
  room: Room;
  x: number;
  y: number;
  meId: string;
  muted: boolean;
  archived: boolean;
  first: boolean;
  onClose: () => void;
  onTop: () => void;
  onArchive: () => void;
  onCustomize: () => void;
}) {
  const { room: r, onClose } = props;
  const users = useApp((s) => s.users);
  const live = useApp((s) => s.rooms[r.id]) || r;
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: props.x, top: props.y });
  const other = live.kind === "dm" ? live.members.find((u) => u !== props.meId) : undefined;
  const locked = isLockedChat(r.id);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const b = el.getBoundingClientRect();
    setPos({ left: Math.max(8, Math.min(props.x, window.innerWidth - b.width - 8)), top: Math.max(8, Math.min(props.y, window.innerHeight - b.height - 8)) });
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [props.x, props.y, onClose]);
  const go = (f: () => unknown) => () => {
    onClose();
    void f();
  };
  const items: { icon: IconName; label: string; run: () => unknown; danger?: boolean; hide?: boolean }[] = [
    { icon: "chat", label: "Abrir chat", run: async () => (await openLockedChat(r.id)) && openRoom(r.id) },
    { icon: "user", label: "Ver perfil", run: () => other && openProfile(other), hide: !other },
    { icon: "image", label: "Ver foto de perfil", run: () => other && openPhoto(other), hide: !other },
    { icon: "check", label: "Marcar como leído", run: () => markRead(r.id), hide: !live.unread },
    { icon: "pin", label: "Subir al principio", run: props.onTop, hide: props.first || props.archived },
    { icon: props.muted ? "bell" : "bell-off", label: props.muted ? "Activar notificaciones" : "Silenciar", run: () => (toggleMute(r.id), toast(props.muted ? "🔔 Notificaciones activadas" : "🔕 Chat silenciado")), hide: live.kind === "self" },
    { icon: props.archived ? "upload" : "package", label: props.archived ? "Desarchivar" : "Archivar", run: props.onArchive },
    { icon: locked ? "unlock" : "lock", label: locked ? "Quitar la clave" : "Bloquear con clave", run: async () => {
        await toggleChatLock(r.id);
        toast(isLockedChat(r.id) ? "🔒 Chat bloqueado: pedirá la clave para abrirse" : "🔓 Chat sin clave");
      } },
    { icon: "palette", label: "Personalizar chat", run: props.onCustomize },
    { icon: "trash", label: "Borrar chat", run: () => deleteSelfChat(live), danger: true, hide: live.kind !== "self" },
  ];
  return (
    <div className="fixed inset-0 z-[55]" onClick={onClose} onContextMenu={(e) => (e.preventDefault(), onClose())}>
      <div ref={ref} className="sc-menu sc-room-menu sc-card card pop absolute w-60 overflow-hidden p-1 shadow-2xl" style={pos} onClick={(e) => e.stopPropagation()} role="menu">
        <div className="truncate px-3 pt-2 pb-1 text-xs font-semibold text-mute">{roomTitle(live, users, props.meId)}</div>
        {items
          .filter((i) => !i.hide)
          .map((i) => (
            <button key={i.label} role="menuitem" className={`sc-menu-item flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-left text-sm hover:bg-panel2 ${i.danger ? "text-red-400" : ""}`} onClick={go(i.run)}>
              <Icon name={i.icon} /> {i.label}
            </button>
          ))}
      </div>
    </div>
  );
}
