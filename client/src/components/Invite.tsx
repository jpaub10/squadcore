import { useEffect, useState } from "react";
import { api, setBearer } from "../lib/api";
import { afterLogin, errMsg, toast } from "../lib/store";
import { authKey } from "../crypto/identity";
import { VaultMismatch, regenerateKeys, unlockWithPassword } from "../crypto/session";
import type { Role, User } from "../lib/types";
import { Logo } from "./Login";

export default function Invite({ token }: { token: string }) {
  const [info, setInfo] = useState<{ display_name: string; suggested_handle: string; reset: boolean } | null>(null);
  const [err, setErr] = useState("");
  const [handle, setHandle] = useState("");
  const [name, setName] = useState("");
  const [bio, setBio] = useState("");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api(`/api/invites/${encodeURIComponent(token)}`)
      .then((i) => {
        setInfo(i);
        setName(i.display_name);
        setHandle(i.suggested_handle);
      })
      .catch((e) => setErr(errMsg(e) === "no encontrado" ? "Invitación inválida" : errMsg(e)));
  }, [token]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    if (pw !== pw2) return setErr("Las contraseñas no coinciden");
    if ([...pw].length < 8) return setErr("La contraseña debe tener al menos 8 caracteres");
    setBusy(true);
    try {
      // el servidor nunca recibe la contraseña: solo PBKDF2(contraseña); la contraseña protege tu bóveda E2EE
      const auth = await authKey(pw, handle);
      const r = await api<{ token: string; user: User; role: Role }>(`/api/invites/${encodeURIComponent(token)}/accept`, {
        body: { handle, auth, display_name: name, bio },
      });
      setBearer(r.token);
      try {
        // genera tus llaves X25519/Ed25519 en este dispositivo y sube la bóveda cifrada
        await unlockWithPassword(r.user.id, r.user.handle, pw);
      } catch (e) {
        if (!(e instanceof VaultMismatch)) throw e;
        // acceso restablecido sin la contraseña anterior: identidad nueva (tus amigos te re-comparten el historial)
        await regenerateKeys(r.user.id, r.user.handle, pw);
        toast("🔑 Llaves nuevas generadas: tus amigos te compartirán el historial al conectarse");
      }
      history.replaceState(null, "", "/");
      await afterLogin(r.user, r.role, null);
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="app-h flex items-center justify-center overflow-y-auto bg-bg p-4">
      <form onSubmit={submit} className="sc-card card pop w-full max-w-md space-y-4 p-6">
        <div className="flex flex-col items-center gap-2">
          <Logo />
          <h1 className="text-xl font-bold">{info?.reset ? "Restablecer acceso" : "Bienvenid@ al squad"}</h1>
        </div>
        {!info && !err && <p className="text-center text-mute">Verificando invitación…</p>}
        {info && (
          <>
            <p className="text-center text-sm text-mute">
              Hola <b className="text-fg">{info.display_name}</b>, elige tu handle y contraseña. Este link es de un solo uso.
            </p>
            <label className="block space-y-1">
              <span className="text-xs text-mute">Handle (para iniciar sesión)</span>
              <div className="flex items-center gap-1">
                <span className="text-mute">@</span>
                <input className="sc-input input" value={handle} onChange={(e) => setHandle(e.target.value.toLowerCase())} pattern="[a-z0-9_.]{3,20}" required autoCapitalize="none" />
              </div>
            </label>
            <label className="block space-y-1">
              <span className="text-xs text-mute">Nombre visible</span>
              <input className="sc-input input" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} />
            </label>
            <label className="block space-y-1">
              <span className="text-xs text-mute">Bio (opcional)</span>
              <input className="sc-input input" value={bio} onChange={(e) => setBio(e.target.value)} maxLength={300} />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <input className="sc-input input" type="password" placeholder="Contraseña (8+)" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} minLength={8} required />
              <input className="sc-input input" type="password" placeholder="Repetir" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} minLength={8} required />
            </div>
          </>
        )}
        {err && <p className="rounded bg-red-500/15 p-2 text-sm text-red-400">{err}</p>}
        {info && (
          <button className="sc-btn btn btn-accent w-full py-2.5" disabled={busy}>
            {busy ? "Creando…" : "Entrar a SquadCore"}
          </button>
        )}
        {!info && err && (
          <a href="/" className="sc-btn btn btn-ghost w-full">
            Ir al inicio
          </a>
        )}
      </form>
    </div>
  );
}
