import { useState } from "react";
import { VaultMismatch, regenerateKeys, unlockWithPassword } from "../crypto/session";
import { errMsg, finishUnlock, logout, toast, useApp } from "../lib/store";
import type { User } from "../lib/types";
import { Logo } from "./Login";
import { Icon, withIcon } from "./Icon";

/** Sesión iniciada en un dispositivo sin llaves: la contraseña abre la bóveda E2EE localmente. */
export default function Unlock() {
  const me = useApp((s) => s.me)!;
  const [pw, setPw] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [mismatch, setMismatch] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    setBusy(true);
    try {
      await unlockWithPassword(me.id, me.handle, pw);
      await finishUnlock();
    } catch (e) {
      if (e instanceof VaultMismatch) setMismatch(true);
      else setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="app-h flex items-center justify-center bg-bg p-4">
      <div className="sc-card card pop w-full max-w-sm space-y-4 p-6">
        {mismatch ? (
          <RegenerateKeys user={me} password={pw} onDone={finishUnlock} onBack={() => setMismatch(false)} />
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <div className="flex flex-col items-center gap-2">
              <Logo />
              <h1 className="text-xl font-bold"><Icon name="lock" className="sc-lead" /> Desbloquear cifrado</h1>
              <p className="text-center text-sm text-mute">
                Hola <b className="text-fg">{me.display_name}</b>. Este dispositivo aún no tiene tus llaves E2EE: tu contraseña abre tu bóveda cifrada
                aquí mismo (nunca se envía al servidor).
              </p>
            </div>
            <input className="sc-input input" type="password" autoComplete="current-password" placeholder="Contraseña" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus required />
            {err && <p className="rounded bg-red-500/15 p-2 text-sm text-red-400">{err}</p>}
            <button className="sc-btn btn btn-accent w-full" disabled={busy}>
              {busy ? "Abriendo bóveda…" : "Desbloquear"}
            </button>
            <button type="button" className="sc-btn btn btn-ghost w-full" onClick={logout}>
              Cerrar sesión
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

export function RegenerateKeys({ user, password, onDone, onBack }: { user: User; password: string; onDone: () => unknown; onBack?: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  async function go() {
    setBusy(true);
    setErr("");
    try {
      await regenerateKeys(user.id, user.handle, password);
      toast("🔑 Llaves nuevas generadas");
      await onDone();
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-3">
      <h2 className="text-lg font-bold"><Icon name="warning" className="sc-lead" /> Tu bóveda usa otra contraseña</h2>
      <p className="text-sm text-mute">
        Tus llaves E2EE se cifraron con una contraseña anterior (quizá el admin restableció tu acceso). Si la recuerdas, vuelve atrás y úsala. Si no,
        genera llaves nuevas: tus amigos te volverán a compartir automáticamente las llaves de los chats en cuanto se conecten y confirmen tu nueva huella.
        Las notas Yo a Yo cifradas con las llaves antiguas no se podrán recuperar.
      </p>
      {err && <p className="rounded bg-red-500/15 p-2 text-sm text-red-400">{err}</p>}
      <button className="sc-btn btn btn-accent w-full" onClick={go} disabled={busy}>
        {withIcon(busy ? "Generando…" : "🔑 Generar llaves nuevas")}
      </button>
      {onBack && (
        <button className="sc-btn btn btn-ghost w-full" onClick={onBack}>
          ← Probar otra contraseña
        </button>
      )}
    </div>
  );
}
