import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { errMsg, loadRooms, loadUsers, setView, toast, useApp } from "../lib/store";
import { copy, fmtRelative } from "../lib/util";
import { Avatar } from "./Avatar";
import { Panel, Section } from "./Panel";
import { AdminMatrix, ConnectionPicker, defaultConn, toLinks, type ConnValue } from "./Connections";
import { Icon } from "./Icon";

interface AdminUser {
  id: string;
  handle: string;
  display_name: string;
  avatar_url: string | null;
  friend_code: string;
  role: "admin" | "member";
  status: "pending" | "active" | "suspended";
  online: boolean;
  last_seen: number;
  active_sessions: number;
  pending_invite: boolean;
  admin_note: string;
  created_at: number;
  bio: string;
  mood: string;
  clone_enabled: boolean;
}

interface InviteLink {
  url: string;
  expires_at: number;
}

export default function Admin() {
  const rooms = useApp((s) => s.rooms);
  const me = useApp((s) => s.me)!;
  const [conn, setConn] = useState<ConnValue>(defaultConn("open"));
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [stats, setStats] = useState<any>(null);
  const [invites, setInvites] = useState<any[]>([]);
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [link, setLink] = useState<{ name: string; inv: InviteLink } | null>(null);
  const [room, setRoom] = useState({ name: "", icon: "", topic: "" });

  async function refresh() {
    const [u, s, i] = await Promise.all([api<AdminUser[]>("/api/admin/users"), api("/api/admin/stats"), api<any[]>("/api/admin/invites")]);
    setUsers(u);
    setStats(s);
    setInvites(i);
  }
  useEffect(() => {
    refresh().catch((e) => toast(errMsg(e)));
  }, []);

  async function run<T>(fn: () => Promise<T>, ok?: string) {
    try {
      const r = await fn();
      if (ok) toast(ok);
      await refresh();
      loadUsers();
      return r;
    } catch (e) {
      toast(errMsg(e));
    }
  }

  async function create(e: React.FormEvent) {
    e.preventDefault();
    const everyone = users.filter((u) => u.status !== "suspended").map((u) => ({ id: u.id, name: u.display_name }));
    if ((conn.mode === "partners" || conn.mode === "custom") && conn.picked.length === 0) return toast("Marca al menos una conexión");
    const links = toLinks(conn, me.id, everyone);
    const r = await run(() => api<{ invite: InviteLink }>("/api/admin/users", { body: { display_name: name, note, links } }));
    if (r) {
      setLink({ name, inv: r.invite });
      setName("");
      setNote("");
      setConn(defaultConn("open"));
    }
  }

  async function invite(u: AdminUser, reset = false) {
    if (reset && !confirm(`¿Resetear acceso de ${u.display_name}? Se borra su contraseña, se cierran todas sus sesiones y recibe un link nuevo.`)) return;
    const r = await run(() => api<any>(`/api/admin/users/${u.id}/${reset ? "reset" : "invite"}`, { method: "POST" }));
    if (r) setLink({ name: u.display_name, inv: reset ? r.invite : r });
  }

  return (
    <Panel
      title="🛡️ Panel Admin"
      wide
      actions={
        <button className="sc-btn btn btn-ghost" onClick={() => setView("downloads")}>
          <Icon name="apps" className="sc-lead" /> Descargas
        </button>
      }
    >
      {stats && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[
            ["Usuarios", stats.users],
            ["En línea", stats.online],
            ["Sesiones", stats.sessions],
            ["Backend", `${stats.backend}${stats.cloudinary ? " + Cloudinary" : ""}`],
          ].map(([k, v]) => (
            <div key={k} className="sc-card card p-3">
              <div className="text-xs text-mute">{k}</div>
              <div className="truncate text-lg font-bold">{v}</div>
            </div>
          ))}
        </div>
      )}

      <Section title="➕ Crear pre-cuenta e invitación">
        <form onSubmit={create} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
          <input className="sc-input input" placeholder="Nombre del amigo" value={name} onChange={(e) => setName(e.target.value)} required maxLength={40} />
          <input className="sc-input input" placeholder="Nota interna (opcional)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} />
          <button className="sc-btn btn btn-accent">Generar link</button>
          <div className="sm:col-span-3">
            <ConnectionPicker
              value={conn}
              onChange={setConn}
              meId={me.id}
              people={users.filter((u) => u.id !== me.id && u.status !== "suspended").map((u) => ({ id: u.id, name: u.display_name }))}
              groups={Object.values(rooms)
                .filter((r) => r.kind === "group")
                .map((r) => ({ id: r.id, name: r.name, private: r.private }))}
              allowRestrict
            />
          </div>
        </form>
        {link && (
          <div className="pop mt-3 rounded-lg border border-accent bg-accent/10 p-3 text-sm">
            <div className="mb-1">
              Link de un solo uso para <b>{link.name}</b> (expira {new Date(link.inv.expires_at).toLocaleString()}):
            </div>
            <div className="flex gap-2">
              <input className="sc-input input font-mono text-xs" readOnly value={link.inv.url} onFocus={(e) => e.target.select()} />
              <button className="sc-btn btn btn-accent shrink-0" onClick={async () => (await copy(link.inv.url)) && toast("Link copiado")}>
                ⧉ Copiar
              </button>
            </div>
            <p className="mt-1 text-xs text-mute">Envíalo por privado. Se invalida al usarse o al generar otro.</p>
          </div>
        )}
      </Section>

      <Section title={`👥 Usuarios (${users.length})`}>
        <div className="space-y-2">
          {users.map((u) => (
            <div key={u.id} className="flex flex-wrap items-center gap-3 rounded-md border border-line p-2">
              <Avatar user={u as any} size={40} dot />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <b className="truncate">{u.display_name}</b>
                  {u.role === "admin" && <span className="rounded bg-accent px-1.5 text-[10px] text-onaccent">ADMIN</span>}
                  <span
                    className={`rounded px-1.5 text-[10px] ${u.status === "active" ? "bg-green-600/30" : u.status === "pending" ? "bg-yellow-600/30" : "bg-red-600/40"}`}
                  >
                    {u.status === "active" ? "activo" : u.status === "pending" ? "pendiente" : "suspendido"}
                  </span>
                  {u.clone_enabled && <span className="text-[10px]"><Icon name="bot" /></span>}
                </div>
                <div className="truncate text-xs text-mute">
                  {u.status !== "pending" && `@${u.handle} · `}
                  {u.friend_code} · {u.active_sessions} sesiones · visto {u.online ? "ahora" : fmtRelative(u.last_seen)}
                  {u.admin_note && ` · 📝 ${u.admin_note}`}
                </div>
              </div>
              {u.role !== "admin" && (
                <div className="flex flex-wrap gap-1">
                  {u.status === "pending" && (
                    <button className="sc-btn btn btn-accent px-2 text-xs" onClick={() => invite(u)}>
                      <Icon name="link" className="sc-lead" /> Nuevo link
                    </button>
                  )}
                  <button
                    className="sc-btn btn btn-ghost px-2 text-xs"
                    onClick={() => {
                      const n = prompt("Nombre visible:", u.display_name);
                      const no = n !== null ? prompt("Nota interna:", u.admin_note) : null;
                      if (n !== null) run(() => api(`/api/admin/users/${u.id}`, { method: "PATCH", body: { display_name: n, note: no ?? u.admin_note } }), "Usuario actualizado");
                    }}
                  >
                    <Icon name="edit" className="sc-lead" /> Editar
                  </button>
                  <button className="sc-btn btn btn-ghost px-2 text-xs" onClick={() => invite(u, true)}>
                    ♻️ Resetear acceso
                  </button>
                  <button className="sc-btn btn btn-ghost px-2 text-xs" onClick={() => run(() => api(`/api/admin/users/${u.id}/revoke-sessions`, { method: "POST" }), "Sesiones revocadas")}>
                    <Icon name="logout" className="sc-lead" /> Cerrar sesiones
                  </button>
                  <button
                    className={`sc-btn btn px-2 text-xs ${u.status === "suspended" ? "btn-accent" : "btn-danger"}`}
                    onClick={() =>
                      run(() => api(`/api/admin/users/${u.id}`, { method: "PATCH", body: { suspended: u.status !== "suspended" } }), u.status === "suspended" ? "Reactivado" : "Suspendido")
                    }
                  >
                    {u.status === "suspended" ? "Reactivar" : "⛔ Suspender"}
                  </button>
                  <button
                    className="sc-btn btn btn-danger px-2 text-xs"
                    onClick={() =>
                      confirm(`¿ELIMINAR definitivamente a ${u.display_name}? Se borran su muro, DMs, chats Yo a Yo y sesiones.`) &&
                      run(() => api(`/api/admin/users/${u.id}`, { method: "DELETE" }), "Usuario eliminado")
                    }
                  >
                    <Icon name="trash" />
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      </Section>

      <Section title="🔗 Matriz de Conexiones y Grupos">
        <AdminMatrix />
      </Section>

      <Section title="🔗 Invitaciones">
        <ul className="space-y-1 text-xs">
          {invites.slice(0, 30).map((i) => {
            const state = i.used_at ? "usada" : i.revoked ? "revocada" : i.expires_at < Date.now() ? "expirada" : "activa";
            return (
              <li key={i.id} className="flex items-center gap-2 rounded bg-panel2 px-2 py-1">
                <span className="flex-1 truncate">
                  {i.display_name} · creada {fmtRelative(i.created_at)}
                </span>
                <span className={state === "activa" ? "text-accent" : "text-mute"}>{state}</span>
                {state === "activa" && (
                  <button className="text-red-400" onClick={() => run(() => api(`/api/admin/invites/${i.id}`, { method: "DELETE" }), "Invitación revocada")}>
                    revocar
                  </button>
                )}
              </li>
            );
          })}
          {invites.length === 0 && <li className="text-mute">Sin invitaciones aún</li>}
        </ul>
      </Section>

      <Section title="# Salas de grupo">
        <ul className="mb-3 space-y-1 text-sm">
          {Object.values(rooms)
            .filter((r) => r.kind === "group")
            .sort((a, b) => a.position - b.position)
            .map((r) => (
              <li key={r.id} className="flex items-center gap-2 rounded bg-panel2 px-2 py-1">
                <span>{r.icon}</span>
                <span className="flex-1">#{r.name}</span>
                <span className="truncate text-xs text-mute">{r.topic}</span>
                <button
                  className="text-xs text-red-400"
                  onClick={() => confirm(`¿Eliminar #${r.name}? (los mensajes dejan de ser accesibles)`) && run(() => api(`/api/admin/rooms/${r.id}`, { method: "DELETE" }), "Sala eliminada").then(loadRooms)}
                >
                  eliminar
                </button>
              </li>
            ))}
        </ul>
        <form
          className="grid gap-2 sm:grid-cols-[80px_1fr_1fr_auto]"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => api("/api/admin/rooms", { body: room }), "Sala creada").then(() => (setRoom({ name: "", icon: "", topic: "" }), loadRooms()));
          }}
        >
          <input className="sc-input input" placeholder="🎲" value={room.icon} onChange={(e) => setRoom({ ...room, icon: e.target.value })} maxLength={8} />
          <input className="sc-input input" placeholder="nombre-sala" value={room.name} onChange={(e) => setRoom({ ...room, name: e.target.value })} required />
          <input className="sc-input input" placeholder="Tema" value={room.topic} onChange={(e) => setRoom({ ...room, topic: e.target.value })} />
          <button className="sc-btn btn btn-accent">Crear sala</button>
        </form>
      </Section>
    </Panel>
  );
}
