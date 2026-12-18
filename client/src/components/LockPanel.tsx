// 🔐 Ajustes → Mensajes con clave
import { useState } from "react";
import { hasLockKey, lockNow } from "../lib/lockmsg";
import { useApp } from "../lib/store";
import { LockSetupModal } from "./Locked";

export function LockPanel() {
  useApp((s) => s.me?.lock_pub);
  const [dlg, setDlg] = useState<"" | "new" | "change">("");
  const has = hasLockKey();
  return (
    <div className="space-y-2 text-sm">
      <p className="text-xs text-mute">
        Envía mensajes que solo se leen poniendo una clave (botón de llave al escribir). Cada persona usa <b>su propia clave</b>; el mensaje se puede abrir cuando quieras y se vuelve a cerrar
        solo. Va cifrado dos veces: con las llaves de clave y con el cifrado normal del chat.
      </p>
      <div className="flex flex-wrap gap-2">
        {has ? (
          <>
            <span className="self-center text-green-400">✅ Tienes tu clave creada</span>
            <button className="sc-btn btn btn-ghost" onClick={() => setDlg("change")}>
              Cambiar clave
            </button>
            <button className="sc-btn btn btn-ghost" onClick={lockNow}>
              Cerrar mensajes abiertos
            </button>
          </>
        ) : (
          <button className="sc-btn btn btn-primary" onClick={() => setDlg("new")}>
            Crear mi clave
          </button>
        )}
      </div>
      {dlg && <LockSetupModal change={dlg === "change"} onClose={() => setDlg("")} onDone={() => setDlg("")} />}
    </div>
  );
}
