// 🏅 Amistad y medallas: nivel, racha, estadísticas y vitrina de medallas con un contacto.
import { useSyncExternalStore } from "react";
import { bondLevel, bondsState, bondWith, currentStreak, earned, MEDALS, otherOf, subscribeBonds, type Tier } from "../lib/bonds";
import { openDm, useApp } from "../lib/store";
import type { Bond, User } from "../lib/types";
import { displayName } from "../lib/util";
import { Avatar } from "./Avatar";
import { Modal } from "./Voice";

const useBonds = () => useSyncExternalStore(subscribeBonds, bondsState);

const TIER: Record<Tier, string> = {
  bronze: "from-amber-700/60 to-amber-900/40 ring-amber-600/60",
  silver: "from-slate-300/50 to-slate-500/30 ring-slate-300/60",
  gold: "from-yellow-400/60 to-amber-600/40 ring-yellow-300/70",
  diamond: "from-cyan-300/50 to-indigo-500/40 ring-cyan-200/70",
  legend: "from-fuchsia-500/60 to-amber-400/50 ring-fuchsia-300/80",
};

const empty = (me: string, other: string): Bond => ({ id: "", a: me, b: other, msgs: 0, msgs_a: 0, msgs_b: 0, days: 0, streak: 0, best_streak: 0, last_both_day: 0, calls: 0, call_ms: 0, first_ts: 0, last_ts: 0 });

/** Insignia pequeña junto al nombre (cabecera del chat directo). */
export function BondBadge({ other }: { other: string }) {
  useBonds();
  const me = useApp((s) => s.me?.id);
  const b = me ? bondWith(me, other) : undefined;
  if (!b) return null;
  const lv = bondLevel(b);
  const st = currentStreak(b);
  return (
    <span className="sc-bond-badge ml-1 inline-flex items-center gap-0.5 text-xs" title={`Amistad nivel ${lv.n}: ${lv.name}${st > 1 ? ` · racha de ${st} días` : ""}`}>
      {lv.emoji}
      {st > 1 && <span className="text-orange-400">🔥{st}</span>}
    </span>
  );
}

export function BondView({ other, onClose }: { other: User; onClose: () => void }) {
  useBonds();
  const me = useApp((s) => s.me!);
  const b = bondWith(me.id, other.id) || empty(me.id, other.id);
  const lv = bondLevel(b);
  const st = currentStreak(b);
  const have = new Set(earned(b).map((m) => m.id));
  const hrs = b.call_ms / 3_600_000;
  const mineMsgs = b.a === me.id ? b.msgs_a : b.msgs_b;
  const theirMsgs = b.a === me.id ? b.msgs_b : b.msgs_a;
  return (
    <Modal title="🏅 Amistad y medallas" onClose={onClose}>
      <div className="space-y-4 text-sm">
        <div className="flex items-center gap-3">
          <div className="flex -space-x-3">
            <Avatar user={me} size={44} />
            <Avatar user={other} size={44} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-lg font-bold">
              {lv.emoji} {lv.name}
            </div>
            <div className="text-xs text-mute">
              Nivel {lv.n} con {displayName(other)} · {lv.points.toLocaleString()} puntos
            </div>
          </div>
          {st > 0 && (
            <div className="text-center" title="Días seguidos en que los dos escribieron">
              <div className="text-2xl">🔥</div>
              <div className="text-xs font-bold text-orange-400">{st} d</div>
            </div>
          )}
        </div>
        {lv.next && (
          <div>
            <div className="h-2 overflow-hidden rounded-full bg-hilite/10">
              <div className="h-full rounded-full bg-gradient-to-r from-accent to-amber-400 transition-all" style={{ width: `${Math.round(lv.next.progress * 100)}%` }} />
            </div>
            <div className="mt-1 text-xs text-mute">
              Faltan {(lv.next.at - lv.points).toLocaleString()} puntos para «{lv.next.name}» · chatear, hablar a diario y llamarse suma
            </div>
          </div>
        )}
        <div className="grid grid-cols-4 gap-2 text-center">
          {[
            ["💬", b.msgs.toLocaleString(), "mensajes"],
            ["📅", b.days, "días juntos"],
            ["🔥", b.best_streak, "mejor racha"],
            ["📞", hrs >= 1 ? `${hrs.toFixed(1)} h` : `${Math.round(b.call_ms / 60_000)} min`, "en llamada"],
          ].map(([e, v, l]) => (
            <div key={l as string} className="rounded-lg bg-hilite/5 p-2">
              <div>{e}</div>
              <div className="font-bold">{v}</div>
              <div className="text-[10px] text-mute">{l}</div>
            </div>
          ))}
        </div>
        {mineMsgs + theirMsgs > 0 && (
          <div className="text-xs text-mute">
            Tú {mineMsgs.toLocaleString()} · {displayName(other)} {theirMsgs.toLocaleString()} (desde que existe el contador)
          </div>
        )}
        <div>
          <div className="mb-2 font-semibold">
            Medallas {have.size}/{MEDALS.length}
          </div>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {MEDALS.map((m) => {
              const ok = have.has(m.id);
              const p = m.progress(b);
              return (
                <div key={m.id} className={`sc-medal relative rounded-xl p-2 text-center ring-1 ${ok ? `bg-gradient-to-br ${TIER[m.tier]}` : "bg-hilite/5 ring-hilite/10 opacity-60 grayscale"}`} title={m.hint}>
                  <div className={`text-2xl ${ok ? "drop-shadow-[0_0_6px_rgba(255,220,120,.6)]" : ""}`}>{m.emoji}</div>
                  <div className="text-[11px] leading-tight font-semibold">{m.name}</div>
                  <div className="mt-0.5 text-[9px] leading-tight opacity-80">{m.hint}</div>
                  {!ok && (
                    <div className="mt-1 h-1 overflow-hidden rounded-full bg-hilite/10">
                      <div className="h-full bg-accent" style={{ width: `${Math.round(p * 100)}%` }} />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
        <p className="text-[11px] text-mute">Cuenta los mensajes de su chat directo, los días en que los dos escribieron y el tiempo en llamada. El servidor solo cuenta: nunca lee los mensajes (van cifrados).</p>
      </div>
    </Modal>
  );
}

/** Ajustes → Mis amistades: ranking de mis amistades. */
export function BondsPanel() {
  const all = useBonds();
  const me = useApp((s) => s.me!);
  const users = useApp((s) => s.users);
  const list = Object.values(all)
    .filter((b) => b.a === me.id || b.b === me.id)
    .sort((x, y) => bondLevel(y).points - bondLevel(x).points);
  if (!list.length) return <p className="text-sm text-mute">Aún no hay amistades: escríbele a alguien por chat directo para empezar a ganar medallas.</p>;
  return (
    <div className="space-y-1.5 text-sm">
      {list.map((b, i) => {
        const o = otherOf(b, me.id);
        const lv = bondLevel(b);
        const st = currentStreak(b);
        return (
          <button key={b.id} className="flex w-full items-center gap-3 rounded-lg p-2 text-left hover:bg-panel2" onClick={() => void openDm(o)}>
            <span className="w-5 text-center font-bold text-mute">{i + 1}</span>
            <Avatar user={users[o]} size={32} />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{displayName(users[o]) || "…"}</span>
              <span className="block text-xs text-mute">
                {lv.emoji} {lv.name} · {earned(b).length} medallas{st > 1 ? ` · 🔥${st}` : ""}
              </span>
            </span>
            <span className="text-xs text-mute">{lv.points.toLocaleString()} pts</span>
          </button>
        );
      })}
    </div>
  );
}
