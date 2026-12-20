// 🔐 Diálogo de la clave de los chats bloqueados: crearla, escribirla para abrir, o «Olvidé mi clave».
import { useEffect, useRef, useState } from "react";
import { checkPin, closePinAsk, resetPinWithPassword, setPin, usePinAsk } from "../lib/chatlock";
import { errMsg, toast } from "../lib/store";
import { Icon } from "./Icon";

export function ChatLockLayer() {
  const ask = usePinAsk();
  if (!ask) return null;
  return <PinDialog key={ask.title + ask.mode} mode={ask.mode} title={ask.title} />;
}

function PinDialog({ mode, title }: { mode: "unlock" | "create" | "confirm"; title: string }) {
  const [pin, setPinV] = useState("");
  const [pin2, setPin2] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [forgot, setForgot] = useState(false);
  const [pw, setPw] = useState("");
  const [shake, setShake] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
    const k = (e: KeyboardEvent) => e.key === "Escape" && closePinAsk(false);
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [forgot]);
  const fail = (m: string) => {
    setErr(m);
    setShake((n) => n + 1);
    navigator.vibrate?.(60);
  };

  async function submit(e?: React.FormEvent) {
    e?.preventDefault();
    if (busy) return;
    setErr("");
    if (forgot) {
      if (!pw) return fail("Escribe la contraseña de tu cuenta");
      setBusy(true);
      try {
        await resetPinWithPassword(pw);
        toast("🔓 Clave quitada: tus chats ya no están bloqueados. Crea una nueva cuando quieras.");
        closePinAsk(false);
      } catch (e2) {
        fail(errMsg(e2));
      } finally {
        setBusy(false);
      }
      return;
    }
    if (mode === "create") {
      if (pin.length < 4) return fail("Mínimo 4 caracteres");
      if (pin !== pin2) return fail("Las dos claves no coinciden");
      setBusy(true);
      await setPin(pin);
      setBusy(false);
      toast("🔐 Clave creada");
      return closePinAsk(true);
    }
    setBusy(true);
    const ok = await checkPin(pin);
    setBusy(false);
    if (ok) closePinAsk(true);
    else {
      setPinV("");
      fail("Clave incorrecta");
    }
  }

  return (
    <div className="sc-modal sc-chatlock fixed inset-0 z-[70] flex items-center justify-center bg-backdrop/70 p-4" onClick={() => closePinAsk(false)}>
      <form key={shake} className={`sc-card card pop w-full max-w-xs space-y-3 p-5 text-center shadow-2xl ${shake ? "sc-shake" : ""}`} onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-panel2 text-2xl">
          <Icon name="lock" />
        </div>
        <div className="font-semibold">{forgot ? "Olvidé mi clave" : title}</div>
        {forgot ? (
          <>
            <p className="text-xs text-mute">Escribe la contraseña de tu cuenta de SquadCore. Se quitará la clave y tus chats bloqueados quedarán desbloqueados (no se borra nada).</p>
            <input ref={input} type="password" autoComplete="current-password" className="sc-input input text-center" placeholder="Contraseña de la cuenta" value={pw} onChange={(e) => setPw(e.target.value)} />
          </>
        ) : (
          <>
            {mode === "create" && <p className="text-xs text-mute">Una sola clave (PIN o contraseña) para todos tus chats bloqueados. Se pide cada vez que entres a uno.</p>}
            <input
              ref={input}
              type="password"
              inputMode={mode === "create" ? "text" : undefined}
              autoComplete={mode === "create" ? "new-password" : "off"}
              className="sc-input input text-center text-lg tracking-[0.3em]"
              placeholder={mode === "create" ? "Nueva clave" : "Clave"}
              value={pin}
              maxLength={64}
              onChange={(e) => setPinV(e.target.value)}
            />
            {mode === "create" && (
              <input type="password" autoComplete="new-password" className="sc-input input text-center text-lg tracking-[0.3em]" placeholder="Repítela" value={pin2} maxLength={64} onChange={(e) => setPin2(e.target.value)} />
            )}
          </>
        )}
        {err && <p className="text-xs text-red-400">{err}</p>}
        <div className="flex gap-2">
          <button type="button" className="sc-btn btn btn-ghost flex-1" onClick={() => (forgot ? setForgot(false) : closePinAsk(false))}>
            {forgot ? "Volver" : "Cancelar"}
          </button>
          <button type="submit" className="sc-btn btn btn-primary flex-1" disabled={busy}>
            {busy ? "…" : forgot ? "Quitar clave" : mode === "create" ? "Crear" : "Abrir"}
          </button>
        </div>
        {!forgot && mode !== "create" && (
          <button type="button" className="text-xs text-mute underline hover:text-fg" onClick={() => (setErr(""), setForgot(true))}>
            Olvidé mi clave
          </button>
        )}
      </form>
    </div>
  );
}
