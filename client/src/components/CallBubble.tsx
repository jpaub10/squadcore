// 🫧 Burbuja flotante de la llamada (dentro de la app): aparece cuando estás en una llamada pero
// mirando otro chat u otra pantalla. Se arrastra; tocarla vuelve a la llamada.
import { useRef, useState } from "react";
import { canPip, openPip } from "../lib/callbg";
import { openRoom, setView, useApp } from "../lib/store";
import { leaveVoice, toggleMute } from "../lib/voice";
import { Avatar } from "./Avatar";
import { Icon } from "./Icon";
import { useVoice } from "./Voice";

export function CallBubble() {
  const v = useVoice();
  const active = useApp((s) => s.activeRoom);
  const view = useApp((s) => s.view);
  const users = useApp((s) => s.users);
  const [pos, setPos] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem("sc_bubble_pos") || "") as { x: number; y: number };
    } catch {
      return { x: window.innerWidth - 90, y: window.innerHeight - 220 };
    }
  });
  const drag = useRef<{ dx: number; dy: number; moved: boolean } | null>(null);
  if (!v.current || (active === v.current && view === "chat")) return null;
  const members = v.rooms[v.current] || [];
  const speaking = members.find((m) => v.speaking[m.vid] && users[m.user_id]);
  const face = speaking || members.find((m) => users[m.user_id]);
  const clamp = (x: number, y: number) => ({ x: Math.max(4, Math.min(window.innerWidth - 76, x)), y: Math.max(4, Math.min(window.innerHeight - 120, y)) });
  return (
    <div
      className="call-bubble fixed z-[60] flex touch-none flex-col items-center gap-1 select-none"
      style={{ left: pos.x, top: pos.y }}
      onPointerDown={(e) => {
        (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
        drag.current = { dx: e.clientX - pos.x, dy: e.clientY - pos.y, moved: false };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const n = clamp(e.clientX - d.dx, e.clientY - d.dy);
        if (Math.abs(n.x - pos.x) + Math.abs(n.y - pos.y) > 3) d.moved = true;
        setPos(n);
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        drag.current = null;
        localStorage.setItem("sc_bubble_pos", JSON.stringify(pos));
        if (d && !d.moved && !(e.target as HTMLElement).closest("button.cb-mini")) {
          setView("chat");
          openRoom(v.current!);
        }
      }}
    >
      <div className={`relative rounded-full p-1 ${speaking ? "bg-green-500" : "bg-accent"} shadow-2xl`}>
        {face ? <Avatar user={users[face.user_id]} size={56} /> : <div className="flex h-14 w-14 items-center justify-center text-2xl">📞</div>}
        <span className="absolute -right-1 -top-1 rounded-full bg-shade/80 px-1.5 text-[10px] font-bold text-onmedia">{members.length}</span>
      </div>
      <div className="flex gap-1">
        <button className={`cb-mini flex h-7 w-7 items-center justify-center rounded-full text-sm ${v.muted ? "bg-red-500 text-onmedia" : "bg-panel text-fg"} shadow`} title="Silenciar" onClick={toggleMute}>
          <Icon name={v.muted ? "mic-off" : "mic"} />
        </button>
        {canPip() && (
          <button className="cb-mini flex h-7 w-7 items-center justify-center rounded-full bg-panel text-sm shadow" title="Mini ventana siempre encima" onClick={() => void openPip()}>
            <Icon name="frame" />
          </button>
        )}
        <button className="cb-mini flex h-7 w-7 items-center justify-center rounded-full bg-red-500 text-sm text-onmedia shadow" title="Colgar" onClick={leaveVoice}>
          <Icon name="hangup" />
        </button>
      </div>
    </div>
  );
}
