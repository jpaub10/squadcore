// 🎟️ Rifas en el chat: crear, apuntarse, sorteo con ruleta y verificación.
// Título y premio van cifrados E2EE; el servidor solo ve cuántos ganadores y quién se apuntó.
// Sorteo verificable: el servidor publica el hash del secreto al crearla y lo revela al sortear;
// los ganadores son los de menor SHA-256(secreto:id). La app lo recalcula y muestra ✔.
import { useEffect, useMemo, useRef, useState } from "react";
import { sha256 } from "@noble/hashes/sha2.js";
import { api } from "../lib/api";
import { sealRaffle } from "../lib/e2ee";
import { playSfx } from "../lib/sounds";
import { toast, useApp } from "../lib/store";
import type { Message, RaffleCard, RaffleResultCard, Room } from "../lib/types";
import { displayName } from "../lib/util";
import { Avatar } from "./Avatar";
import { Icon } from "./Icon";
import { Modal } from "./Voice";

const hex = (s: string) => [...sha256(new TextEncoder().encode(s))].map((b) => b.toString(16).padStart(2, "0")).join("");

/** Repite el sorteo en el dispositivo: ¿el secreto coincide con el hash y da los mismos ganadores? */
export function verifyRaffle(c: RaffleCard): boolean {
  if (!c.seed || hex(c.seed) !== c.commit) return false;
  const order = c.entrants.map((u) => [hex(`${c.seed}:${u}`), u] as const).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const want = order.slice(0, c.winners).map((x) => x[1]);
  return want.length === c.picked.length && want.every((u, i) => u === c.picked[i]);
}

export function RaffleCreate({ room, onClose }: { room: Room; onClose: () => void }) {
  const [title, setTitle] = useState("");
  const [prize, setPrize] = useState("");
  const [winners, setWinners] = useState(1);
  const [auto, setAuto] = useState(false);
  const [when, setWhen] = useState(() => {
    const d = new Date(Date.now() + 60 * 60_000);
    d.setSeconds(0, 0);
    return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  });
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setBusy(true);
    try {
      const enc = await sealRaffle(room.id, title.trim().slice(0, 120), prize.trim().slice(0, 300));
      const ends_at = auto ? new Date(when).getTime() : null;
      await api(`/api/rooms/${room.id}/raffles`, { method: "POST", body: { enc, winners, ends_at } });
      playSfx("join", true);
      onClose();
    } catch (err) {
      toast(`No se pudo crear la rifa: ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="🎟️ Nueva rifa" onClose={onClose}>
      <form className="space-y-3 text-sm" onSubmit={submit}>
        <label className="block">
          ¿Qué se rifa?
          <input className="sc-input input mt-1" autoFocus maxLength={120} placeholder="Ej.: Rifa del viernes" value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="block">
          Premio <span className="text-mute">(opcional)</span>
          <textarea className="sc-input input mt-1" rows={2} maxLength={300} placeholder="Ej.: Un juego de Steam a elección" value={prize} onChange={(e) => setPrize(e.target.value)} />
        </label>
        <label className="flex items-center gap-2">
          Ganadores
          <input className="sc-input input w-20!" type="number" min={1} max={20} value={winners} onChange={(e) => setWinners(Math.max(1, Math.min(20, Number(e.target.value) || 1)))} />
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> Sortear automáticamente a una hora
        </label>
        {auto && <input className="sc-input input" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />}
        <p className="text-xs text-mute">El sorteo es justo y verificable: nadie (ni tú, ni el servidor) puede elegir al ganador. Título y premio van cifrados.</p>
        <button className="sc-btn btn btn-primary w-full" disabled={busy || !title.trim()}>
          <Icon name="ticket" /> Crear rifa
        </button>
      </form>
    </Modal>
  );
}

function useCountdown(t: number | null) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!t) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [t]);
  if (!t) return "";
  const s = Math.max(0, Math.round((t - now) / 1000));
  if (s <= 0) return "sorteando…";
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return d ? `${d} d ${h} h` : h ? `${h} h ${m} min` : `${m}:${String(s % 60).padStart(2, "0")}`;
}

export function RaffleCardView({ m, room }: { m: Message; room: Room }) {
  const c = m.card as RaffleCard;
  const me = useApp((s) => s.me!);
  const users = useApp((s) => s.users);
  const [busy, setBusy] = useState(false);
  const [spin, setSpin] = useState<string | null>(null);
  const prev = useRef(c.status);
  const left = useCountdown(c.status === "open" ? c.ends_at : null);
  const inIt = c.entrants.includes(me.id);
  const mine = c.by === me.id;
  const verified = useMemo(() => (c.status === "drawn" ? verifyRaffle(c) : false), [c]);
  const name = (u: string) => (u === me.id ? "Tú" : displayName(users[u]) || "…");

  // ruleta: al pasar de abierta a sorteada mientras se mira el chat
  useEffect(() => {
    const was = prev.current;
    prev.current = c.status;
    if (was === "open" && c.status === "drawn" && c.entrants.length) {
      let i = 0;
      const pool = c.entrants;
      const id = setInterval(() => {
        setSpin(pool[i++ % pool.length]!);
        playSfx("react", true);
      }, 110);
      setTimeout(() => {
        clearInterval(id);
        setSpin(null);
        playSfx("ring", true);
        if (c.picked.includes(me.id)) toast("🏆 ¡Ganaste la rifa!");
      }, 2600);
      return () => clearInterval(id);
    }
  }, [c.status, c.entrants, c.picked, me.id]);

  const act = async (what: "join" | "draw" | "cancel") => {
    if (what === "cancel" && !confirm("¿Cancelar la rifa?")) return;
    setBusy(true);
    try {
      await api(`/api/rooms/${room.id}/raffles/${m.id}/${what}`, { method: "POST" });
      if (what === "join") playSfx(inIt ? "leave" : "send", true);
    } catch (err) {
      toast((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`sc-raffle my-1 w-72 max-w-full overflow-hidden rounded-xl border ${c.status === "drawn" ? "border-yellow-400/60" : "border-hilite/15"} bg-shade/20`}>
      <div className="flex items-center gap-2 bg-gradient-to-r from-fuchsia-600/40 to-amber-500/40 px-3 py-2">
        <span className="text-2xl">🎟️</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-bold">{c.title || "Rifa"}</span>
          <span className="block text-[11px] opacity-80">
            {c.status === "open" ? (c.ends_at ? `Sorteo en ${left}` : "Sorteo manual") : c.status === "drawn" ? "Sorteada" : "Cancelada"} · {c.winners} {c.winners === 1 ? "ganador" : "ganadores"}
          </span>
        </span>
      </div>
      <div className="space-y-2 px-3 py-2 text-sm">
        {c.prize && (
          <div className="flex gap-2">
            <Icon name="trophy" className="mt-0.5 shrink-0 text-amber-400" />
            <span className="break-words">{c.prize}</span>
          </div>
        )}
        {spin ? (
          <div className="flex items-center justify-center gap-2 rounded-lg bg-shade/30 py-3 text-lg font-bold">
            <Avatar user={users[spin]} size={28} /> {name(spin)}
          </div>
        ) : c.status === "drawn" ? (
          <div className="space-y-1">
            {c.picked.map((u, i) => (
              <div key={u} className="flex items-center gap-2 rounded-lg bg-amber-400/15 px-2 py-1">
                <span>{i === 0 ? "🥇" : i === 1 ? "🥈" : i === 2 ? "🥉" : "🏆"}</span>
                <Avatar user={users[u]} size={22} />
                <b className="truncate">{name(u)}</b>
              </div>
            ))}
            <div className={`text-[11px] ${verified ? "text-green-400" : "text-red-400"}`} title={`Hash publicado al crearla: ${c.commit}\nSecreto revelado: ${c.seed}`}>
              {verified ? "✔ Sorteo verificado en tu dispositivo" : "⚠ No se pudo verificar el sorteo"}
            </div>
          </div>
        ) : null}
        <div className="flex items-center gap-1">
          <div className="flex -space-x-2">
            {c.entrants.slice(0, 8).map((u) => (
              <span key={u} className="rounded-full ring-2 ring-shade/40" title={name(u)}>
                <Avatar user={users[u]} size={22} />
              </span>
            ))}
          </div>
          <span className="ml-1 text-xs opacity-80">
            {c.entrants.length} {c.entrants.length === 1 ? "participante" : "participantes"}
          </span>
        </div>
        {c.status === "open" && (
          <div className="flex flex-wrap gap-1.5">
            <button className={`sc-btn btn flex-1 py-1 text-xs ${inIt ? "btn-ghost" : "btn-primary"}`} disabled={busy} onClick={() => void act("join")}>
              {inIt ? "Salirme" : "🎟️ ¡Me apunto!"}
            </button>
            {mine && (
              <>
                <button className="sc-btn btn btn-ghost py-1 text-xs" disabled={busy || !c.entrants.length} onClick={() => void act("draw")} title="Sortear ahora">
                  🎲 Sortear
                </button>
                <button className="sc-btn btn btn-ghost py-1 text-xs" disabled={busy} onClick={() => void act("cancel")} title="Cancelar">
                  <Icon name="close" />
                </button>
              </>
            )}
          </div>
        )}
        <div className="text-[10px] opacity-60">Creada por {name(c.by)}</div>
      </div>
    </div>
  );
}

export function RaffleResultView({ m }: { m: Message }) {
  const c = m.card as RaffleResultCard;
  const me = useApp((s) => s.me!);
  const users = useApp((s) => s.users);
  const won = c.picked.includes(me.id);
  return (
    <div className={`flex items-center gap-2 py-0.5 ${won ? "font-semibold text-amber-300" : ""}`}>
      <span className="text-xl">{won ? "🏆" : "🎉"}</span>
      <span>
        {won ? "¡Ganaste" : "Ganó"} la rifa «{c.title || "Rifa"}»{won ? "!" : ":"} {!won && c.picked.map((u) => displayName(users[u]) || "…").join(", ")}
      </span>
    </div>
  );
}
