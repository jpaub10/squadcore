// 🔐 Burbuja de "mensaje con clave" + creación de la clave personal.
import { useState, useSyncExternalStore } from "react";
import { hasLockKey, isUnlocked, lockNow, onLockChange, openedText, openLocked, setupLockKey, unlock } from "../lib/lockmsg";
import { renderRich } from "../lib/markdown";
import { clean } from "../lib/sanitize";
import type { Message } from "../lib/types";
import { Icon } from "./Icon";
import { Modal } from "./Voice";

let ver = 0;
onLockChange(() => ver++);
const useLockVersion = () => useSyncExternalStore(onLockChange, () => ver);

export function LockedBubble({ m }: { m: Message }) {
  useLockVersion();
  const [ask, setAsk] = useState(false);
  const [err, setErr] = useState("");
  const text = openedText(m.id);
  const tryOpen = async () => {
    setErr("");
    if (!hasLockKey()) return setAsk(true);
    if (!isUnlocked()) return setAsk(true);
    try {
      await openLocked(m.id, m.lock!);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };
  if (text !== undefined)
    return (
      <span className="sc-locked open block">
        <span className="mb-1 flex items-center gap-1 text-[11px] opacity-70">
          <Icon name="unlock" /> Abierto con tu clave
          <button className="ml-auto underline" onClick={lockNow}>
            cerrar
          </button>
        </span>
        <span className="msg-html break-words whitespace-pre-wrap" dangerouslySetInnerHTML={clean(renderRich(text))} />
      </span>
    );
  return (
    <>
      <button className="sc-locked flex items-center gap-2 py-1 text-left" onClick={() => void tryOpen()}>
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-shade/20 text-lg">
          <Icon name="lock" />
        </span>
        <span>
          <span className="block font-semibold">Mensaje con clave</span>
          <span className="block text-xs opacity-70">{err || "Toca para abrirlo con tu clave"}</span>
        </span>
      </button>
      {ask && (
        <UnlockModal
          onClose={() => setAsk(false)}
          onOpen={async () => {
            setAsk(false);
            await tryOpen();
          }}
        />
      )}
    </>
  );
}

function UnlockModal({ onClose, onOpen }: { onClose: () => void; onOpen: () => void }) {
  const [pin, setPin] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  if (!hasLockKey()) return <LockSetupModal onClose={onClose} onDone={onOpen} />;
  const go = async () => {
    setBusy(true);
    try {
      await unlock(pin);
      onOpen();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  };
  return (
    <Modal title="🔐 Pon tu clave" onClose={onClose}>
      <form
        className="space-y-3 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          void go();
        }}
      >
        <input className="sc-input input" type="password" autoFocus placeholder="Tu clave de mensajes secretos" value={pin} onChange={(e) => setPin(e.target.value)} />
        {err && <p className="text-xs text-red-400">{err}</p>}
        <p className="text-xs text-mute">Es TU clave (no la de la otra persona). Los mensajes quedan abiertos 5 minutos y se cierran solos al salir de la app.</p>
        <button className="sc-btn btn btn-primary w-full" disabled={busy || pin.length < 4}>
          {busy ? "Abriendo…" : "Abrir"}
        </button>
      </form>
    </Modal>
  );
}

export function LockSetupModal({ onClose, onDone, change }: { onClose: () => void; onDone: () => void; change?: boolean }) {
  const [old, setOld] = useState("");
  const [pin, setPin] = useState("");
  const [pin2, setPin2] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const go = async () => {
    if (pin !== pin2) return setErr("Las claves no coinciden");
    setBusy(true);
    try {
      await setupLockKey(pin, change ? old : undefined);
      onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  };
  return (
    <Modal title={change ? "Cambiar mi clave de mensajes secretos" : "🔐 Crea tu clave de mensajes secretos"} onClose={onClose}>
      <form
        className="space-y-3 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          void go();
        }}
      >
        {!change && (
          <p className="text-xs text-mute">
            Los mensajes con clave solo se leen poniendo una clave. Cada persona tiene <b>la suya</b>: tú abres con la tuya y la otra persona con la de ella. No es la contraseña de tu cuenta, y
            nadie (ni el servidor) puede recuperarla: si la olvidas, no podrás abrir esos mensajes.
          </p>
        )}
        {change && <input className="sc-input input" type="password" placeholder="Clave actual" value={old} onChange={(e) => setOld(e.target.value)} />}
        <input className="sc-input input" type="password" autoFocus placeholder="Nueva clave (mín. 4)" value={pin} onChange={(e) => setPin(e.target.value)} />
        <input className="sc-input input" type="password" placeholder="Repite la clave" value={pin2} onChange={(e) => setPin2(e.target.value)} />
        {err && <p className="text-xs text-red-400">{err}</p>}
        <button className="sc-btn btn btn-primary w-full" disabled={busy || pin.length < 4}>
          {busy ? "Guardando…" : change ? "Cambiar clave" : "Crear clave"}
        </button>
      </form>
    </Modal>
  );
}
