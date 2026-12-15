import { useState } from "react";
import { api, defaultServer, isTauri, serverUrl, setBearer, setServerUrl } from "../lib/api";
import { afterLogin, errMsg } from "../lib/store";
import type { Role, User } from "../lib/types";

export function Logo({ size = 56 }: { size?: number }) {
  return <img src="/icons/icon.svg" width={size} height={size} alt="SquadCore" className="rounded-2xl" />;
}

export default function Login() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [server, setServer] = useState(serverUrl());
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [editServer, setEditServer] = useState(isTauri && !serverUrl());

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    setBusy(true);
    try {
      if (isTauri) {
        if (!/^https?:\/\//.test(server)) throw new Error("Indica la URL del servidor (https://…)");
        setServerUrl(server);
      }
      const r = await api<{ token: string; user: User; role: Role }>("/api/auth/login", { body: { username, password } });
      setBearer(r.token);
      const me = await api<{ prefs: any; vapid_public: string }>("/api/auth/me");
      await afterLogin(r.user, r.role, me.prefs, me.vapid_public);
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="app-h flex items-center justify-center bg-bg p-4">
      <form onSubmit={submit} className="card pop w-full max-w-sm space-y-4 p-6">
        <div className="flex flex-col items-center gap-2 pb-2">
          <Logo />
          <h1 className="text-2xl font-bold">SquadCore</h1>
          <p className="text-center text-sm text-mute">Acceso privado del squad. Solo con invitación.</p>
        </div>
        {isTauri &&
          (editServer ? (
            <label className="block space-y-1">
              <span className="text-xs text-mute">Servidor</span>
              <input className="input" value={server} onChange={(e) => setServer(e.target.value)} placeholder="https://squadcore.onrender.com" autoCapitalize="none" />
              {defaultServer && server !== defaultServer && (
                <button type="button" className="text-xs text-accent underline" onClick={() => setServer(defaultServer)}>
                  Usar el servidor oficial
                </button>
              )}
            </label>
          ) : (
            <p className="text-center text-xs text-mute">
              Servidor: {server.replace(/^https?:\/\//, "")} ·{" "}
              <button type="button" className="underline" onClick={() => setEditServer(true)}>
                cambiar
              </button>
            </p>
          ))}
        <label className="block space-y-1">
          <span className="text-xs text-mute">Usuario</span>
          <input className="input" autoComplete="username" autoCapitalize="none" value={username} onChange={(e) => setUsername(e.target.value)} required />
        </label>
        <label className="block space-y-1">
          <span className="text-xs text-mute">Contraseña</span>
          <input className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </label>
        {err && <p className="rounded bg-red-500/15 p-2 text-sm text-red-400">{err}</p>}
        <button className="btn btn-accent w-full py-2.5" disabled={busy}>
          {busy ? "Entrando…" : "Entrar"}
        </button>
        <p className="text-center text-xs text-mute">¿No tienes cuenta? Pide un link de invitación al admin.</p>
      </form>
    </div>
  );
}
