// 🟢 Selector de estado (en la cabecera de la barra lateral, sobre tu avatar).
import { useEffect, useRef, useState } from "react";
import { activityLine, myStatuses, presenceColor, presenceLabel, setStatus, setStatusText } from "../lib/presence";
import { errMsg, setView, toast, useApp } from "../lib/store";
import { Icon } from "./Icon";

export function StatusPicker({ onClose }: { onClose: () => void }) {
  const me = useApp((s) => s.me);
  useApp((s) => s.prefs.statuses); // re-render al editar estados
  const [text, setText] = useState(me?.presence?.text || "");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && onClose();
    window.addEventListener("pointerdown", h);
    return () => window.removeEventListener("pointerdown", h);
  }, [onClose]);
  if (!me) return null;
  const cur = me.presence;
  const pick = async (i: number) => {
    try {
      await setStatus(myStatuses()[i], text);
      onClose();
    } catch (e) {
      toast(errMsg(e));
    }
  };
  return (
    <div ref={ref} className="status-picker absolute left-2 top-14 z-40 w-72 overflow-hidden rounded-xl border border-line bg-panel shadow-2xl">
      <div className="border-b border-line p-2">
        <input
          className="sc-input input w-full py-1.5 text-sm"
          placeholder="💬 ¿Qué estás haciendo? (mensaje de estado)"
          value={text}
          maxLength={120}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void setStatusText(text).then(onClose)}
          onBlur={() => text !== (cur?.text || "") && void setStatusText(text)}
        />
        {me.activity && <div className="mt-1.5 truncate px-1 text-xs text-accent">{activityLine(me.activity)}</div>}
      </div>
      <div className="scroll-thin max-h-72 overflow-y-auto py-1">
        {myStatuses().map((s, i) => {
          const active = (cur?.kind || "online") === s.kind && (cur?.label || "") === (s.id === "online" && !cur?.label ? "" : s.label);
          return (
            <button key={s.id} className={`flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm hover:bg-panel2 ${active ? "bg-panel2" : ""}`} onClick={() => void pick(i)}>
              <span className="h-3 w-3 shrink-0 rounded-full" style={{ background: s.kind === "invisible" ? "#80848e" : s.color }} />
              <span className="min-w-0 flex-1 truncate">
                {s.emoji && `${s.emoji} `}
                {s.label}
              </span>
              {s.kind === "dnd" && <span className="text-[10px] text-mute">sin avisos</span>}
              {s.kind === "invisible" && <span className="text-[10px] text-mute">te ven desconectado</span>}
            </button>
          );
        })}
      </div>
      <button
        className="flex w-full items-center gap-2 border-t border-line px-3 py-2 text-left text-xs text-mute hover:bg-panel2 hover:text-text"
        onClick={() => {
          onClose();
          setView("settings");
          setTimeout(() => document.getElementById("sc-status-settings")?.scrollIntoView({ behavior: "smooth" }), 150);
        }}
      >
        <Icon name="edit" /> Renombrar / crear estados · actividad
      </button>
    </div>
  );
}

/** Puntito + texto de estado propio bajo tu nombre. */
export function MyStatusLine() {
  const me = useApp((s) => s.me);
  if (!me) return null;
  return (
    <span className="flex min-w-0 items-center gap-1 text-xs text-mute">
      <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: presenceColor(true, me.presence) }} />
      <span className="truncate">{me.presence?.text || presenceLabel(true, me.presence)}</span>
    </span>
  );
}
