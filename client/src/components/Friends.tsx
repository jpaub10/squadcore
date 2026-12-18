import { useState } from "react";
import { api } from "../lib/api";
import { errMsg, loadFriends, openDm, openWall, toast, useApp } from "../lib/store";
import { copy } from "../lib/util";
import { Avatar } from "./Avatar";
import { activityLine } from "../lib/presence";
import { openUserMenu } from "./UserCard";
import { Panel, Section } from "./Panel";
import { ConnectionPicker, defaultConn, type ConnValue } from "./Connections";
import { Icon } from "./Icon";

export default function Friends() {
  const me = useApp((s) => s.me)!;
  const users = useApp((s) => s.users);
  const friends = useApp((s) => s.friends);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [conn, setConn] = useState<ConnValue>(defaultConn("me"));

  async function add(c = code, v: ConnValue = defaultConn("me")) {
    // "solo para mí" = solicitud normal; "socios" = presentación sin incluirme; "personalizado" = yo opcional + socios
    const include_me = v.mode === "me" || (v.mode === "custom" && v.picked.includes(me.id));
    const intro = v.mode === "me" ? [] : v.picked.filter((p) => p !== me.id);
    if (!include_me && intro.length === 0) return toast("Elige al menos un socio");
    setBusy(true);
    try {
      const r = await api<{ status: string }>("/api/friends/request", { body: { code: c, intro, include_me } });
      toast(
        { sent: "Solicitud enviada ✉️", accepted: "¡Ahora son amigos! 🎉", pending: "Ya enviaste una solicitud", already_friends: "Ya son amigos" }[r.status] ||
          r.status,
      );
      setCode("");
      setConn(defaultConn("me"));
      loadFriends();
    } catch (e) {
      toast(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function respond(id: string, accept: boolean) {
    try {
      await api(`/api/friends/requests/${id}`, { body: { accept } });
      loadFriends();
    } catch (e) {
      toast(errMsg(e));
    }
  }

  async function unfriend(id: string) {
    if (!confirm(`¿Quitar a ${users[id]?.display_name} de tus amigos?`)) return;
    await api(`/api/friends/${id}`, { method: "DELETE" }).catch((e) => toast(errMsg(e)));
    loadFriends();
  }

  const friendSet = new Set(friends.friends);
  const others = Object.values(users).filter((u) => u.id !== me.id && !friends.friends.includes(u.id));
  const outgoing = new Set(friends.outgoing.map((o) => o.to));

  return (
    <Panel title="👥 Amigos">
      <Section title="Tu identificador">
        <div className="flex flex-wrap items-center gap-3">
          <code className="rounded-lg bg-panel2 px-4 py-2 text-2xl font-bold tracking-widest text-accent">{me.friend_code}</code>
          <button className="sc-btn btn btn-accent" onClick={async () => (await copy(me.friend_code)) && toast("Código copiado")}>
            ⧉ Copiar
          </button>
        </div>
        <p className="mt-2 text-sm text-mute">Compártelo con tu squad para que te agreguen.</p>
      </Section>

      <Section title="Agregar por código">
        <form className="space-y-2" onSubmit={(e) => (e.preventDefault(), add(code, conn))}>
          <div className="flex gap-2">
            <input className="sc-input input font-mono uppercase" placeholder="SC#XXXX" value={code} onChange={(e) => setCode(e.target.value)} maxLength={8} />
            <button className="sc-btn btn btn-accent shrink-0" disabled={busy || code.length < 4}>
              Enviar solicitud
            </button>
          </div>
          {friends.friends.length > 0 && (
            <ConnectionPicker
              value={conn}
              onChange={setConn}
              meId={me.id}
              modes={["me", "partners", "custom"]}
              allowRestrict={false}
              people={friends.friends.map((id) => ({ id, name: users[id]?.display_name || "?" })).filter((p) => p.name !== "?")}
            />
          )}
        </form>
        {me.restricted && <p className="mt-2 text-xs text-yellow-400"><Icon name="lock" className="sc-lead" /> Tu cuenta tiene descubrimiento restringido: solo puedes conectar con quien te asigne el admin.</p>}
      </Section>

      {friends.incoming.length > 0 && (
        <Section title={`Solicitudes recibidas (${friends.incoming.length})`}>
          <ul className="space-y-2">
            {friends.incoming.map((r) => (
              <li key={r.id} className="flex items-center gap-3">
                <Avatar user={users[r.from]} size={36} />
                <span className="flex-1">
                  {users[r.from]?.display_name || "Usuario"}
                  {r.include_me === false && <span className="block text-xs text-mute">te quiere presentar a sus socios (él/ella no queda conectado)</span>}
                  {!!r.intro_names?.length && <span className="block text-xs text-accent">🤝 también te conectará con: {r.intro_names.join(", ")}</span>}
                </span>
                <button className="sc-btn btn btn-accent" onClick={() => respond(r.id, true)}>
                  Aceptar
                </button>
                <button className="sc-btn btn btn-ghost" onClick={() => respond(r.id, false)}>
                  Rechazar
                </button>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title={`Mis amigos (${friends.friends.length})`}>
        {friends.friends.length === 0 && <p className="text-sm text-mute">Aún no tienes amigos agregados.</p>}
        <ul className="space-y-1">
          {friends.friends.map((id) => {
            const u = users[id];
            if (!u) return null;
            return (
              <li key={id} className="flex items-center gap-3 rounded-md p-1.5 hover:bg-panel2">
                <button onClick={(e) => openUserMenu(u.id, e)} title="Foto · Perfil · Muro">
                  <Avatar user={u} size={40} dot />
                </button>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{u.display_name}</div>
                  <div className="truncate text-xs text-mute">
                    @{u.handle} · {u.online && u.activity ? <span className="text-accent">{activityLine(u.activity)}</span> : u.online && u.presence?.text ? u.presence.text : u.mood || u.bio || u.friend_code}
                  </div>
                </div>
                <button className="sc-btn btn btn-accent px-2" onClick={() => openDm(id)} title="Mensaje">
                  💬
                </button>
                <button className="sc-btn btn btn-ghost px-2" onClick={() => openWall(id)} title="Ver muro">
                  <Icon name="wall" />
                </button>
                <button className="sc-btn btn btn-ghost px-2" onClick={() => unfriend(id)} title="Quitar">
                  ✕
                </button>
              </li>
            );
          })}
        </ul>
      </Section>

      {others.length > 0 && (
        <Section title="Resto del squad">
          <ul className="space-y-1">
            {others.map((u) => (
              <li key={u.id} className="flex items-center gap-3 rounded-md p-1.5">
                <button onClick={(e) => openUserMenu(u.id, e)} title="Foto · Perfil · Muro">
                  <Avatar user={u} size={36} dot />
                </button>
                <div className="min-w-0 flex-1">
                  <div className="truncate">{u.display_name}</div>
                  <div className="text-xs text-mute">@{u.handle}</div>
                </div>
                <button className="sc-btn btn btn-ghost px-2" onClick={() => openWall(u.id)}>
                  <Icon name="wall" />
                </button>
                {outgoing.has(u.id) ? (
                  <span className="text-xs text-mute">pendiente…</span>
                ) : (
                  !friendSet.has(u.id) && (
                    <button className="sc-btn btn btn-ghost" onClick={() => add(u.friend_code)}>
                      + Agregar
                    </button>
                  )
                )}
              </li>
            ))}
          </ul>
        </Section>
      )}
    </Panel>
  );
}
