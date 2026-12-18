// Visibilidad y conexiones: selector al invitar/agregar, editor de grupos privados y matriz admin.
import { useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import { errMsg, loadFriends, loadRooms, loadUsers, openRoom, toast, useApp } from "../lib/store";
import type { Room } from "../lib/types";
import { Avatar } from "./Avatar";
import { Icon, withIcon } from "./Icon";

export type ConnMode = "me" | "partners" | "custom" | "open";

export interface Person {
  id: string;
  name: string;
}

export interface Links {
  dm_with: string[];
  groups: string[];
  restricted: boolean;
  bridge_group?: string | null;
}

export interface ConnValue {
  mode: ConnMode;
  picked: string[]; // socios / conexiones marcadas (puede incluir a "me" en modo custom)
  groups: string[];
  restricted: boolean;
  bridge: string;
}

export const defaultConn = (mode: ConnMode = "open"): ConnValue => ({ mode, picked: [], groups: [], restricted: mode !== "open", bridge: "" });

const MODES: { id: ConnMode; label: string; hint: string }[] = [
  { id: "me", label: "🔒 Solo para mí", hint: "1 a 1 privado: solo queda conectado contigo; nadie más lo ve ni puede escribirle." },
  { id: "partners", label: "🤝 Solo para mis socios", hint: "Lo conectas con los socios que elijas SIN incluirte: tu bandeja queda limpia." },
  { id: "custom", label: "🎛️ Subgrupo personalizado", hint: "Marca exactamente con quién tiene DM (tú incluido o no) y a qué grupos entra." },
  { id: "open", label: "🌐 Abierto a todo el squad", hint: "Se conecta con todos los miembros." },
];

/** Traduce la elección de la UI a la matriz que entiende el servidor. */
export function toLinks(v: ConnValue, meId: string, everyone: Person[]): Links {
  switch (v.mode) {
    case "me":
      return { dm_with: [meId], groups: [], restricted: true };
    case "partners":
      return { dm_with: v.picked.filter((p) => p !== meId), groups: v.groups, restricted: true, bridge_group: v.bridge.trim() || null };
    case "custom":
      return { dm_with: v.picked, groups: v.groups, restricted: v.restricted, bridge_group: v.bridge.trim() || null };
    default:
      return { dm_with: everyone.map((p) => p.id), groups: v.groups, restricted: false };
  }
}

/**
 * Selector "Visibilidad y Conexiones".
 * - `people`: candidatos (sin incluirme a mí); `meId`: yo, como opción marcable en modo personalizado.
 * - `groups`: grupos a los que puede entrar (solo admin).
 * - `allowRestrict`: mostrar el interruptor de descubrimiento restringido (solo admin).
 */
export function ConnectionPicker(props: {
  value: ConnValue;
  onChange: (v: ConnValue) => void;
  people: Person[];
  meId: string;
  groups?: { id: string; name: string; private?: boolean }[];
  allowRestrict?: boolean;
  modes?: ConnMode[];
}) {
  const { value: v, onChange, people, meId } = props;
  const modes = MODES.filter((m) => !props.modes || props.modes.includes(m.id));
  const set = (p: Partial<ConnValue>) => onChange({ ...v, ...p });
  const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  const candidates = v.mode === "custom" ? [{ id: meId, name: "Yo" }, ...people] : people;

  return (
    <div className="space-y-2 rounded-lg border border-line p-3 text-sm">
      <div className="text-xs font-bold tracking-wider text-mute uppercase">Visibilidad y conexiones</div>
      <div className="grid gap-1.5 sm:grid-cols-2">
        {modes.map((m) => (
          <label key={m.id} className={`flex cursor-pointer gap-2 rounded-md border p-2 ${v.mode === m.id ? "border-accent bg-accent/10" : "border-line"}`}>
            <input
              type="radio"
              className="mt-1"
              checked={v.mode === m.id}
              onChange={() => set({ mode: m.id, restricted: m.id !== "open", picked: m.id === "custom" ? [meId] : [] })}
            />
            <span>
              <b>{m.label}</b>
              <span className="block text-xs text-mute">{m.hint}</span>
            </span>
          </label>
        ))}
      </div>

      {(v.mode === "partners" || v.mode === "custom") && (
        <div>
          <div className="mb-1 text-xs text-mute">{v.mode === "partners" ? "Socios con los que quedará conectado (tú no):" : "DM habilitado con:"}</div>
          <div className="flex max-h-44 flex-wrap gap-1.5 overflow-y-auto">
            {candidates.map((p) => (
              <label key={p.id} className={`flex cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 text-xs ${v.picked.includes(p.id) ? "border-accent bg-accent/15" : "border-line"}`}>
                <input type="checkbox" checked={v.picked.includes(p.id)} onChange={() => set({ picked: toggle(v.picked, p.id) })} />
                {p.name}
              </label>
            ))}
            {candidates.length === 0 && <span className="text-xs text-mute">No hay personas disponibles.</span>}
          </div>
        </div>
      )}

      {props.groups && props.groups.length > 0 && v.mode !== "me" && (
        <div>
          <div className="mb-1 text-xs text-mute">Grupos a los que entra al registrarse:</div>
          <div className="flex flex-wrap gap-1.5">
            {props.groups.map((g) => (
              <label key={g.id} className={`flex cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 text-xs ${v.groups.includes(g.id) ? "border-accent bg-accent/15" : "border-line"}`}>
                <input type="checkbox" checked={v.groups.includes(g.id)} onChange={() => set({ groups: toggle(v.groups, g.id) })} />
                {withIcon(g.private ? "🔒" : "#")}
                {g.name}
              </label>
            ))}
          </div>
        </div>
      )}

      {(v.mode === "partners" || v.mode === "custom") && props.allowRestrict !== false && (
        <input
          className="sc-input input text-xs"
          placeholder="Grupo puente privado (opcional): nombre, p. ej. proyecto-x"
          value={v.bridge}
          onChange={(e) => set({ bridge: e.target.value })}
          maxLength={30}
        />
      )}

      {v.mode === "custom" && props.allowRestrict && (
        <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" checked={v.restricted} onChange={(e) => set({ restricted: e.target.checked })} />
          Restringido solo a esas conexiones (no aparece para el resto ni puede buscar por SC#)
        </label>
      )}
    </div>
  );
}

// ---------------- grupos privados ----------------

/** Modal para crear o editar un grupo privado (incluidos / excluidos). */
export function GroupEditor({ room, onClose }: { room?: Room; onClose: () => void }) {
  const me = useApp((s) => s.me)!;
  const users = useApp((s) => s.users);
  const friends = useApp((s) => s.friends.friends);
  const isAdmin = useApp((s) => s.role) === "admin";
  const [name, setName] = useState(room?.name || "");
  const [icon, setIcon] = useState(room?.icon || "🔒");
  const [topic, setTopic] = useState(room?.topic || "");
  const [members, setMembers] = useState<string[]>(room?.members?.length ? room.members : [me.id]);
  const [busy, setBusy] = useState(false);
  const [voice, setVoice] = useState(false);

  // el admin puede incluir a cualquiera; un miembro, a sus conexiones
  const candidates = useMemo(
    () =>
      Object.values(users)
        .filter((u) => u.status === "active" && (isAdmin || u.id === me.id || friends.includes(u.id) || members.includes(u.id)))
        .sort((a, b) => a.display_name.localeCompare(b.display_name)),
    [users, friends, isAdmin, me.id, members],
  );

  async function save() {
    setBusy(true);
    try {
      if (room) {
        await api(`/api/rooms/${room.id}/group`, { method: "PATCH", body: { name, icon, topic, members } });
        toast(room.e2ee && room.members.some((m) => !members.includes(m)) ? "Grupo actualizado · 🔑 la llave rotará para los que quedan" : "Grupo actualizado");
      } else {
        const r = await api<Room>("/api/rooms/group", { body: { name, icon, topic, members, voice } });
        await loadRooms();
        openRoom(r.id);
        toast(voice ? "🔊 Canal de voz privado creado" : "🔒 Grupo privado creado: solo los incluidos lo ven");
      }
      await loadRooms();
      onClose();
    } catch (e) {
      toast(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function leave() {
    if (!room || !confirm(`¿Salir de #${room.name}?`)) return;
    try {
      await api(`/api/rooms/${room.id}/leave`, { method: "POST" });
      await loadRooms();
      onClose();
    } catch (e) {
      toast(errMsg(e));
    }
  }

  const canEdit = !room || isAdmin || room.owner === me.id;
  return (
    <div className="sc-modal fixed inset-0 z-50 flex items-center justify-center bg-backdrop/50 p-4" onClick={onClose}>
      <div className="modal-card sc-card card pop w-full max-w-lg space-y-3 p-4" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-lg font-bold">{room ? `Grupo #${room.name}` : "🔒 Nuevo grupo privado"}</h2>
        <div className="grid grid-cols-[70px_1fr] gap-2">
          <input className="sc-input input text-center" value={icon} onChange={(e) => setIcon(e.target.value)} maxLength={8} disabled={!canEdit} />
          <input className="sc-input input" placeholder="nombre-del-grupo" value={name} onChange={(e) => setName(e.target.value)} maxLength={30} disabled={!canEdit} />
        </div>
        <input className="sc-input input" placeholder="Tema (opcional)" value={topic} onChange={(e) => setTopic(e.target.value)} maxLength={120} disabled={!canEdit} />
        {!room && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={voice} onChange={(e) => setVoice(e.target.checked)} />
            <Icon name="sound" /> Canal de voz (aparece en «Canales de voz»; al tocarlo entras a la llamada)
          </label>
        )}
        <div>
          <div className="mb-1 flex justify-between text-xs text-mute">
            <span><Icon name="check" className="sc-lead" /> Incluidos ({members.length}) — el resto queda excluido y ni siquiera ve el grupo</span>
          </div>
          <div className="max-h-64 space-y-1 overflow-y-auto">
            {candidates.map((u) => {
              const on = members.includes(u.id);
              return (
                <label key={u.id} className={`flex items-center gap-2 rounded-md border px-2 py-1 ${on ? "border-accent bg-accent/10" : "border-line opacity-70"}`}>
                  <input
                    type="checkbox"
                    checked={on}
                    disabled={!canEdit || (u.id === me.id && !isAdmin)}
                    onChange={() => setMembers((m) => (on ? m.filter((x) => x !== u.id) : [...m, u.id]))}
                  />
                  <Avatar user={u} size={24} />
                  <span className="flex-1 truncate">{u.id === me.id ? `${u.display_name} (tú)` : u.display_name}</span>
                  <span className="text-[10px] text-mute">{on ? "incluido" : "excluido"}</span>
                </label>
              );
            })}
          </div>
          {!isAdmin && <p className="mt-1 text-[11px] text-mute">Solo puedes incluir a tus conexiones (amigos).</p>}
        </div>
        <p className="text-[11px] text-mute"><Icon name="key" className="sc-lead" /> Cifrado E2EE: la llave del grupo solo se envuelve para los incluidos; si quitas a alguien, rota automáticamente.</p>
        <div className="flex flex-wrap justify-end gap-2">
          {room?.private && (
            <button className="sc-btn btn btn-danger mr-auto" onClick={leave}>
              Salir del grupo
            </button>
          )}
          <button className="sc-btn btn btn-ghost" onClick={onClose}>
            Cancelar
          </button>
          {canEdit && (
            <button className="sc-btn btn btn-accent" disabled={busy || !name.trim() || members.length < 2} onClick={save}>
              {room ? "Guardar" : "Crear grupo"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------------- matriz admin ----------------

interface MUser {
  id: string;
  name: string;
  handle: string;
  role: string;
  status: string;
  restricted: boolean;
  friends: string[];
  pending_links?: Links | null;
}
interface MGroup {
  id: string;
  name: string;
  icon: string;
  private: boolean;
  members: string[];
  owner: string | null;
  e2ee: boolean;
}

/** "🔗 Matriz de conexiones y grupos": quién puede hablar con quién, en vivo. */
export function AdminMatrix() {
  const [data, setData] = useState<{ users: MUser[]; groups: MGroup[] } | null>(null);
  const [edit, setEdit] = useState<MGroup | null>(null);
  const [bridge, setBridge] = useState<{ name: string; members: string[] } | null>(null);
  const rooms = useApp((s) => s.rooms);

  const refresh = () => api<{ users: MUser[]; groups: MGroup[] }>("/api/admin/matrix").then(setData).catch((e) => toast(errMsg(e)));
  useEffect(() => {
    refresh();
  }, []);

  if (!data) return <p className="text-sm text-mute">Cargando matriz…</p>;
  const people = data.users.filter((u) => u.status !== "suspended").sort((a, b) => a.name.localeCompare(b.name));
  const linked = (a: MUser, b: MUser) => a.friends.includes(b.id);

  async function toggle(a: MUser, b: MUser) {
    try {
      await api("/api/admin/connections", { body: { a: a.id, b: b.id, on: !linked(a, b) } });
      await refresh();
      loadUsers();
      loadFriends();
    } catch (e) {
      toast(errMsg(e));
    }
  }
  async function restrict(u: MUser) {
    try {
      await api(`/api/admin/users/${u.id}`, { method: "PATCH", body: { restricted: !u.restricted } });
      await refresh();
    } catch (e) {
      toast(errMsg(e));
    }
  }
  async function saveGroup(g: MGroup, members: string[]) {
    try {
      await api(`/api/rooms/${g.id}/group`, { method: "PATCH", body: { members } });
      toast(g.e2ee && g.members.some((m) => !members.includes(m)) ? "Incluidos actualizados · 🔑 la llave rotará" : "Incluidos actualizados");
      setEdit(null);
      await refresh();
      loadRooms();
    } catch (e) {
      toast(errMsg(e));
    }
  }
  async function createBridge() {
    if (!bridge) return;
    try {
      await api("/api/admin/rooms", { body: { name: bridge.name, icon: "🌉", private: true, members: bridge.members } });
      toast("🌉 Grupo puente creado");
      setBridge(null);
      await refresh();
      loadRooms();
    } catch (e) {
      toast(errMsg(e));
    }
  }

  return (
    <div className="space-y-4">
      <p className="text-xs text-mute">
        Marca una casilla para conectar a dos personas (DM habilitado, se ven mutuamente). 🔒 = restringido: solo ve y lo ven sus conexiones y los
        co-miembros de sus grupos. Los cambios se aplican al instante.
      </p>
      <div className="scroll-thin overflow-auto rounded-md border border-line">
        <table className="text-xs">
          <thead>
            <tr>
              <th className="sticky left-0 bg-panel p-1" />
              {people.map((u) => (
                <th key={u.id} className="p-1 align-bottom">
                  <div className="max-w-[4.5rem] truncate [writing-mode:vertical-rl] rotate-180" title={u.name}>
                    {u.name}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {people.map((a) => (
              <tr key={a.id} className="border-t border-line">
                <th className="sticky left-0 z-10 bg-panel px-2 py-1 text-left font-normal whitespace-nowrap">
                  <button className="mr-1" title={a.restricted ? "Restringido: clic para abrir" : "Abierto: clic para restringir"} onClick={() => a.role !== "admin" && restrict(a)}>
                    {withIcon(a.role === "admin" ? "👑" : a.restricted ? "🔒" : "🌐")}
                  </button>
                  {a.name}
                  {a.status === "pending" && <span className="ml-1 text-[10px] text-yellow-400">pendiente</span>}
                </th>
                {people.map((b) => (
                  <td key={b.id} className="p-1 text-center">
                    {a.id === b.id ? (
                      <span className="text-mute">·</span>
                    ) : (
                      <input type="checkbox" checked={linked(a, b)} onChange={() => toggle(a, b)} title={`${a.name} ↔ ${b.name}`} />
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div>
        <div className="mb-1 flex items-center justify-between">
          <b className="text-sm">Grupos</b>
          <button className="sc-btn btn btn-ghost px-2 text-xs" onClick={() => setBridge({ name: "", members: [] })}>
            <Icon name="bridge" className="sc-lead" /> Nuevo grupo puente (sin mí)
          </button>
        </div>
        <ul className="space-y-1 text-sm">
          {data.groups.map((g) => (
            <li key={g.id} className="flex flex-wrap items-center gap-2 rounded bg-panel2 px-2 py-1">
              <span>{withIcon(g.private ? "🔒" : "#")}</span>
              <span className="font-medium">{g.icon} {g.name}</span>
              <span className="flex-1 truncate text-xs text-mute">
                {g.private ? g.members.map((m) => people.find((p) => p.id === m)?.name || "?").join(", ") : "todo el squad no restringido" + (g.members.length ? ` + ${g.members.length} restringidos` : "")}
              </span>
              <button className="text-xs text-accent" onClick={() => setEdit(g)}>
                editar incluidos
              </button>
              {rooms[g.id] && (
                <button className="text-xs text-mute" onClick={() => openRoom(g.id)}>
                  abrir
                </button>
              )}
            </li>
          ))}
        </ul>
      </div>

      {edit && <MemberPicker title={`Incluidos en ${edit.icon} ${edit.name}`} people={people} initial={edit.members} onCancel={() => setEdit(null)} onSave={(m) => saveGroup(edit, m)} />}
      {bridge && (
        <MemberPicker
          title="🌉 Grupo puente entre terceros"
          people={people}
          initial={[]}
          nameField={bridge.name}
          onName={(name) => setBridge({ ...bridge, name })}
          onCancel={() => setBridge(null)}
          onSave={(members) => ((bridge.members = members), createBridge())}
        />
      )}
    </div>
  );
}

function MemberPicker(props: {
  title: string;
  people: { id: string; name: string }[];
  initial: string[];
  onSave: (m: string[]) => void;
  onCancel: () => void;
  nameField?: string;
  onName?: (n: string) => void;
}) {
  const [m, setM] = useState<string[]>(props.initial);
  return (
    <div className="sc-modal fixed inset-0 z-50 flex items-center justify-center bg-backdrop/50 p-4" onClick={props.onCancel}>
      <div className="modal-card sc-card card pop w-full max-w-md space-y-3 p-4" onClick={(e) => e.stopPropagation()}>
        <h3 className="font-bold">{props.title}</h3>
        {props.onName && <input className="sc-input input" placeholder="nombre-del-grupo" value={props.nameField} onChange={(e) => props.onName!(e.target.value)} maxLength={30} />}
        <div className="max-h-72 space-y-1 overflow-y-auto">
          {props.people.map((p) => (
            <label key={p.id} className="flex items-center gap-2 rounded px-2 py-1 hover:bg-panel2">
              <input type="checkbox" checked={m.includes(p.id)} onChange={() => setM((x) => (x.includes(p.id) ? x.filter((y) => y !== p.id) : [...x, p.id]))} />
              {p.name}
              <span className="ml-auto text-[10px] text-mute">{m.includes(p.id) ? "incluido" : "excluido"}</span>
            </label>
          ))}
        </div>
        <div className="flex justify-end gap-2">
          <button className="sc-btn btn btn-ghost" onClick={props.onCancel}>
            Cancelar
          </button>
          <button className="sc-btn btn btn-accent" disabled={m.length < 2 || (props.onName && !props.nameField?.trim())} onClick={() => props.onSave(m)}>
            Guardar
          </button>
        </div>
      </div>
    </div>
  );
}
