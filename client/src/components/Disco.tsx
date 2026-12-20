// 🪩 Discoteca: un solo reproductor de YouTube para toda la app (sigue sonando aunque cambies de chat),
// panel con cola y votos, oyentes, mezclador (perfiles + volumen por persona + la música baja sola
// cuando alguien habla) y mini reproductor flotante. Se monta en <html> como el Cine (sin filtros del tema).
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { youtubeEmbedUrl, youtubePlayer, type YtPlayer } from "../lib/cinema-player";
import {
  allDiscoProfiles,
  createProfileFrom,
  deleteProfile,
  discoOp,
  expectedTime,
  joinDisco,
  leaveDisco,
  pickProfile,
  setDiscoMode,
  setDiscoOpen,
  setDiscoUi,
  updateProfile,
  useDisco,
  useDiscoProfile,
  useDiscoUi,
  type DiscoUi,
  useJoined,
  type DiscoProfile,
  type DiscoState,
  type Track,
} from "../lib/disco";
import { joinVoice, leaveVoice, myVid, setUserVolume, setVoiceMix, subscribeVoice, voiceState } from "../lib/voice";
import { getState, useApp } from "../lib/store";
import type { Room } from "../lib/types";
import { Avatar } from "./Avatar";
import { Icon } from "./Icon";

const thumb = (yt: string) => `https://i.ytimg.com/vi/${yt}/mqdefault.jpg`;
function fmt(t: number) {
  if (!Number.isFinite(t) || t < 0) return "0:00";
  const s = Math.floor(t);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function useHost() {
  const [host] = useState(() => {
    const el = document.createElement("div");
    el.className = "sc-disco-host";
    return el;
  });
  useEffect(() => {
    document.documentElement.appendChild(host);
    return () => host.remove();
  }, [host]);
  return host;
}

/** Montado una vez en App: existe mientras estés dentro de una discoteca. */
export function DiscoHost() {
  const j = useJoined();
  if (!j) return null;
  return <DiscoPlayer key={j.room} room={j.room} open={j.open} mode={j.mode} />;
}

function DiscoPlayer({ room, open, mode }: { room: string; open: boolean; mode: "music" | "call" }) {
  const host = useHost();
  const st = useDisco(room);
  const roomObj = useApp((s) => s.rooms[room]);
  const fref = useRef<HTMLIFrameElement>(null);
  const player = useRef<YtPlayer | null>(null);
  const loaded = useRef("");
  const stRef = useRef(st);
  stRef.current = st;
  const [blocked, setBlocked] = useState(false);
  const [err, setErr] = useState("");
  const [now, setNow] = useState(0);
  const [dur, setDur] = useState(0);
  const [drag, setDrag] = useState<number | null>(null);
  const profile = useDiscoProfile();
  const profRef = useRef(profile);
  profRef.current = profile;
  const [ducking, setDucking] = useState(false);

  // reproductor (uno solo: las canciones se cambian con loadVideoById)
  useEffect(() => {
    const f = fref.current;
    if (!f) return;
    const p = youtubePlayer(f, (m) => {
      setErr(m);
      // canción que no deja reproducirse fuera de YouTube: pasar a la siguiente
      const s = stRef.current;
      if (s?.now) window.setTimeout(() => discoOp(room, "ended", { id: s.now!.id }), 2500);
    });
    player.current = p;
    return () => {
      p.destroy();
      player.current = null;
    };
  }, [room]);

  // sincronización con el reloj del servidor
  useEffect(() => {
    let playing = false;
    const t = window.setInterval(() => {
      const p = player.current;
      const s = stRef.current;
      if (!p || !p.ready()) return;
      if (!s?.now) {
        if (!p.paused()) p.pause();
        loaded.current = "";
        setNow(0);
        setDur(0);
        return;
      }
      const want = expectedTime(s);
      if (loaded.current !== s.now.id) {
        loaded.current = s.now.id;
        setErr("");
        p.load(s.now.yt, want);
        return;
      }
      const D = p.duration();
      if (p.ended() || (D > 0 && want > D + 3)) {
        discoOp(room, "ended", { id: s.now.id });
        return;
      }
      if (drag === null && !p.buffering() && Math.abs(p.time() - want) > 2.5 && (!D || want < D)) p.seek(want);
      if (s.isPlaying && p.paused() && !playing) {
        playing = true;
        p.play()
          .then(() => setBlocked(false), () => setBlocked(true))
          .finally(() => (playing = false));
      } else if (!s.isPlaying && !p.paused()) p.pause();
      setNow(p.time());
      if (D) setDur(D);
    }, 500);
    return () => window.clearInterval(t);
  }, [room, drag]);

  // 🎚️ mezcla: volumen de la música (con «ducking» suave) y de las voces de la llamada
  useEffect(() => {
    let cur = -1;
    let duckUntil = 0;
    const t = window.setInterval(() => {
      const pr = profRef.current;
      const v = voiceState();
      const inCall = v.current === room;
      const someone = inCall && Object.entries(v.speaking).some(([vid, on]) => on && vid !== myVid);
      if (someone) duckUntil = Date.now() + 700; // mantener un poco tras la última sílaba
      const duck = inCall && pr.duck > 0 && Date.now() < duckUntil;
      setDucking((d) => (d !== duck ? duck : d));
      const target = pr.music * (duck ? 1 - pr.duck : 1);
      cur = cur < 0 ? target : cur + (target - cur) * (target < cur ? 0.45 : 0.12); // baja rápido, sube despacio
      player.current?.volume(cur);
      setVoiceMix(inCall ? pr.voices : 1);
    }, 120);
    return () => {
      window.clearInterval(t);
      setVoiceMix(1);
    };
  }, [room]);

  // modo «música + llamada»: entrar a la llamada de este chat
  useEffect(() => {
    const v = voiceState();
    if (mode === "call" && v.current !== room && !v.joining) void joinVoice(room).catch(() => {});
  }, [mode, room]);

  const tap = () => player.current?.play().then(() => setBlocked(false), () => {});
  const title = roomObj ? (roomObj.kind === "group" ? `#${roomObj.name}` : "Chat") : "Discoteca";

  // 🎧 solo audio: el reproductor de YouTube vive en un «soporte» invisible (sigue sonando). Con «Mostrar
  // video» activado y el panel abierto, el soporte se coloca justo encima del recuadro de la pantalla.
  const ui = useDiscoUi();
  const screenRef = useRef<HTMLDivElement>(null);
  const [holder, setHolder] = useState<React.CSSProperties>({});
  const showVideo = open && ui.video && !!st?.now && !blocked;
  useLayoutEffect(() => {
    const hide: React.CSSProperties = { left: 0, bottom: 0, width: 200, height: 113, opacity: 0, zIndex: -1, pointerEvents: "none" };
    if (!showVideo) return setHolder(hide);
    const place = () => {
      const r = screenRef.current?.getBoundingClientRect();
      if (r) setHolder({ left: r.left, top: r.top, width: r.width, height: r.height, opacity: 1, zIndex: 59, pointerEvents: "none", borderRadius: 14, overflow: "hidden" });
    };
    place();
    const ro = new ResizeObserver(place);
    if (screenRef.current) ro.observe(screenRef.current);
    window.addEventListener("resize", place);
    const t = window.setInterval(place, 400); // el panel puede desplazarse (scroll en el móvil)
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", place);
      window.clearInterval(t);
    };
  }, [showVideo]);
  const [tabOpen, setTabOpen] = useState(false);
  // la pestaña se vuelve a esconder al minimizar de nuevo y sola tras unos segundos sin tocarla
  useEffect(() => {
    if (open || !tabOpen) return void (open && setTabOpen(false));
    const t = window.setTimeout(() => setTabOpen(false), 6000);
    return () => window.clearTimeout(t);
  }, [open, tabOpen]);
  const cover = st?.now ? `https://i.ytimg.com/vi/${st.now.yt}/hqdefault.jpg` : "";
  const playing = !!st?.isPlaying && !blocked;

  return createPortal(
    <>
      <div className="sc-disco-yt" style={holder} aria-hidden={!showVideo}>
        {/* el iframe nunca se desmonta (si no, la música se cortaría) */}
        <iframe ref={fref} src={youtubeEmbedUrl("")} title="Discoteca" allow="autoplay; encrypted-media" referrerPolicy="strict-origin-when-cross-origin" />
      </div>
      <div
        className={`sc-disco ${open ? "sc-disco-open" : `sc-disco-mini sc-disco-st-${ui.style} sc-disco-pos-${ui.pos}${ui.style === "tab" && tabOpen ? " sc-disco-peek" : ""}`}`}
        style={{ ["--disco-idle" as string]: String(ui.idle) }}
        role={open ? "dialog" : "region"}
        aria-label="Discoteca"
      >
        {open && <div className="sc-disco-backdrop" onClick={() => setDiscoOpen(false)} />}
        <div className="sc-disco-card">
          <div ref={screenRef} className={`sc-disco-screen ${playing ? "is-playing" : ""}`} onClick={() => !open && (ui.style === "tab" ? setTabOpen(!tabOpen) : setDiscoOpen(true))}>
            {cover ? (
              <>
                <div className="sc-disco-cover-bg" style={{ backgroundImage: `url(${cover})` }} />
                <div className="sc-disco-vinyl">
                  <img src={cover} alt="" />
                </div>
                {open && <span className="sc-eq sc-disco-eq" aria-hidden><i /><i /><i /><i /><i /></span>}
              </>
            ) : (
              <div className="sc-disco-idle">🪩</div>
            )}
            {blocked && st?.now && (
              <button className="sc-disco-tap" onClick={(e) => (e.stopPropagation(), tap())}>
                {open ? "▶ Toca para escuchar" : "▶"}
              </button>
            )}
            {ducking && open && <span className="sc-disco-duck">🎙️ bajando la música</span>}
          </div>
          {open && st?.queue[0] && (
            <div className="sc-disco-next flex items-center gap-2">
              <img src={thumb(st.queue[0].yt)} alt="" className="h-10 w-[72px] rounded object-cover" />
              <div className="min-w-0">
                <div className="text-[10px] tracking-widest uppercase opacity-60">A continuación</div>
                <div className="truncate">{st.queue[0].title}</div>
              </div>
            </div>
          )}
          {open ? (
            <Panel room={room} title={title} st={st ?? null} mode={mode} now={drag ?? now} dur={dur} setDrag={setDrag} err={err} profile={profile} />
          ) : (
            <Mini room={room} st={st ?? null} now={now} dur={dur} />
          )}
        </div>
      </div>
    </>,
    host,
  );
}

const STYLES: { id: DiscoUi["style"]; label: string; hint: string }[] = [
  { id: "tab", label: "🏷️ Pestaña", hint: "Un disquito pegado al borde; tócalo para ver los controles" },
  { id: "bubble", label: "🫧 Burbuja", hint: "Solo el disco girando en una esquina; tócalo para abrir" },
  { id: "bar", label: "▬ Barra", hint: "Barra con título y controles siempre a la vista" },
];
const POSITIONS: { id: DiscoUi["pos"]; label: string }[] = [
  { id: "tl", label: "↖ Arriba izq." },
  { id: "tr", label: "↗ Arriba der." },
  { id: "bl", label: "↙ Abajo izq." },
  { id: "br", label: "↘ Abajo der." },
];

/** ⚙️ cómo se ve la Discoteca en este dispositivo */
function ViewSettings() {
  const ui = useDiscoUi();
  return (
    <div className="space-y-4 text-sm">
      <label className="flex items-center justify-between gap-3">
        <span>
          🎬 Mostrar el video
          <span className="block text-xs opacity-60">Apagado = solo audio, con la portada de la canción</span>
        </span>
        <input type="checkbox" className="h-5 w-5 accent-[var(--sc-accent)]" checked={ui.video} onChange={(e) => setDiscoUi({ video: e.target.checked })} />
      </label>
      <div>
        <div className="mb-1.5 text-xs font-semibold tracking-wide uppercase opacity-70">Al minimizar</div>
        <div className="flex flex-wrap gap-1.5">
          {STYLES.map((o) => (
            <button key={o.id} className={`sc-disco-chip ${ui.style === o.id ? "on" : ""}`} onClick={() => setDiscoUi({ style: o.id })} title={o.hint}>
              {o.label}
            </button>
          ))}
        </div>
        <p className="mt-1 text-xs opacity-60">{STYLES.find((o) => o.id === ui.style)?.hint}</p>
      </div>
      <div>
        <div className="mb-1.5 text-xs font-semibold tracking-wide uppercase opacity-70">Dónde</div>
        <div className="grid grid-cols-2 gap-1.5">
          {POSITIONS.map((o) => (
            <button key={o.id} className={`sc-disco-chip ${ui.pos === o.id ? "on" : ""}`} onClick={() => setDiscoUi({ pos: o.id })}>
              {o.label}
            </button>
          ))}
        </div>
      </div>
      <label className="block">
        <span className="flex justify-between text-xs">
          <span>👻 Transparencia cuando no lo usas</span>
          <span>{Math.round(ui.idle * 100)} %</span>
        </span>
        <input type="range" className="w-full" min={0.35} max={1} step={0.05} value={ui.idle} onChange={(e) => setDiscoUi({ idle: Number(e.target.value) })} />
      </label>
      <p className="text-xs opacity-60">Se guarda solo en este dispositivo. La música sigue sonando aunque minimices o cambies de chat.</p>
    </div>
  );
}

function Controls({ room, st, now, dur, big }: { room: string; st: DiscoState | null; now: number; dur: number; big?: boolean }) {
  const t = st?.now;
  return (
    <div className={`flex items-center ${big ? "gap-3" : "gap-1"}`}>
      <button className="sc-disco-btn" disabled={!t} onClick={() => t && discoOp(room, "seek", { time: Math.max(0, now - 10) })} title="Atrás 10 s">
        <Icon name="undo" />
      </button>
      <button className={`sc-disco-btn ${big ? "sc-disco-main" : ""}`} disabled={!t} onClick={() => t && discoOp(room, st!.isPlaying ? "pause" : "play", { time: now })} title={st?.isPlaying ? "Pausar para todos" : "Reproducir para todos"}>
        {st?.isPlaying ? "⏸" : "▶"}
      </button>
      <button className="sc-disco-btn" disabled={!t} onClick={() => t && discoOp(room, "skip", { id: t.id })} title="Siguiente canción">
        ⏭
      </button>
      {big && dur > 0 && <span className="text-xs tabular-nums opacity-70">{fmt(now)} / {fmt(dur)}</span>}
    </div>
  );
}

function Mini({ room, st, now, dur }: { room: string; st: DiscoState | null; now: number; dur: number }) {
  return (
    <div className="sc-disco-mini-bar">
      <button className="min-w-0 flex-1 text-left" onClick={() => setDiscoOpen(true)} title="Abrir la Discoteca">
        <div className="truncate text-xs font-semibold">🪩 {st?.now?.title || "Discoteca: añade una canción"}</div>
        <div className="truncate text-[10px] opacity-70">{st?.queue.length ? `${st.queue.length} en cola` : st?.now?.author || "Toca para abrir"}</div>
        {dur > 0 && (
          <div className="mt-1 h-0.5 overflow-hidden rounded bg-white/15">
            <div className="h-full bg-[var(--sc-accent)]" style={{ width: `${Math.min(100, (now / dur) * 100)}%` }} />
          </div>
        )}
      </button>
      <Controls room={room} st={st} now={now} dur={dur} />
      <button className="sc-disco-btn" onClick={leaveDisco} title="Salir de la Discoteca">
        <Icon name="close" />
      </button>
    </div>
  );
}

type Tab = "cola" | "mezcla" | "gente" | "historial" | "vista";

function Panel(props: { room: string; title: string; st: DiscoState | null; mode: "music" | "call"; now: number; dur: number; setDrag: (v: number | null) => void; err: string; profile: DiscoProfile }) {
  const { room, st, mode, now, dur } = props;
  const [tab, setTab] = useState<Tab>("cola");
  const [url, setUrl] = useState("");
  const users = useApp((s) => s.users);
  const me = useApp((s) => s.me?.id);
  const add = () => {
    if (!url.trim()) return;
    discoOp(room, "add", { url });
    setUrl("");
  };
  const listeners = Object.entries(st?.listeners || {});
  return (
    <div className="sc-disco-panel">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="text-[11px] tracking-widest uppercase opacity-60">🪩 Discoteca · {props.title}</div>
          <div className="truncate text-lg font-bold">{st?.now?.title || "Nada sonando"}</div>
          <div className="truncate text-xs opacity-70">
            {st?.now ? `${st.now.author ? st.now.author + " · " : ""}la puso ${users[st.now.by]?.display_name || "alguien"}` : "Pega un link de YouTube para empezar la fiesta"}
          </div>
        </div>
        <button className="sc-disco-btn" onClick={() => setDiscoOpen(false)} title="Minimizar (la música sigue)">
          <Icon name="down" />
        </button>
        <button className="sc-disco-btn" onClick={leaveDisco} title="Salir de la Discoteca">
          <Icon name="close" />
        </button>
      </div>
      {props.err && <p className="mt-1 text-xs text-amber-300">⚠️ {props.err} Pasando a la siguiente…</p>}
      <input
        type="range"
        className="mt-2 w-full"
        min={0}
        max={dur || 1}
        step={1}
        value={Math.min(now, dur || 1)}
        disabled={!dur}
        onChange={(e) => props.setDrag(Number(e.target.value))}
        onPointerUp={(e) => {
          discoOp(room, "seek", { time: Number((e.target as HTMLInputElement).value) });
          props.setDrag(null);
        }}
        aria-label="Posición de la canción"
      />
      <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
        <Controls room={room} st={st} now={now} dur={dur} big />
        <div className="inline-flex rounded-full border border-white/15 p-0.5 text-xs">
          <button className={`rounded-full px-2.5 py-1 ${mode === "music" ? "bg-[var(--sc-accent)] text-[var(--sc-onaccent)]" : ""}`} onClick={() => (setDiscoMode("music"), voiceState().current === room && leaveVoice())} title="Solo escuchar la música">
            🎧 Solo música
          </button>
          <button className={`rounded-full px-2.5 py-1 ${mode === "call" ? "bg-[var(--sc-accent)] text-[var(--sc-onaccent)]" : ""}`} onClick={() => setDiscoMode("call")} title="Música y además hablar en la llamada del chat">
            📞 Música + llamada
          </button>
        </div>
      </div>
      <div className="mt-3 flex gap-1 border-b border-white/10 text-sm">
        {(
          [
            ["cola", `🎵 Cola${st?.queue.length ? ` (${st.queue.length})` : ""}`],
            ["mezcla", "🎚️ Mezcla"],
            ["gente", `👥 ${listeners.length}`],
            ["historial", "🕘"],
            ["vista", "⚙️"],
          ] as [Tab, string][]
        ).map(([k, l]) => (
          <button key={k} className={`rounded-t-md px-3 py-1.5 ${tab === k ? "bg-white/10 font-semibold" : "opacity-70 hover:opacity-100"}`} onClick={() => setTab(k)}>
            {l}
          </button>
        ))}
      </div>
      <div className="sc-disco-tab scroll-thin">
        {tab === "cola" && (
          <>
            <div className="flex gap-2">
              <input
                className="sc-disco-input min-w-0 flex-1"
                placeholder="Link de YouTube (puedes pegar varios)"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && add()}
              />
              <button className="sc-disco-btn sc-disco-main px-3" onClick={add} disabled={!url.trim()}>
                + Añadir
              </button>
            </div>
            {!st?.queue.length ? (
              <p className="py-6 text-center text-sm opacity-60">La cola está vacía. ¡Añade canciones y vota 👍 las que quieras oír antes!</p>
            ) : (
              <ul className="mt-2 space-y-1">
                {st.queue.map((t, i) => (
                  <QueueRow key={t.id} t={t} i={i} room={room} me={me} by={users[t.by]?.display_name} />
                ))}
              </ul>
            )}
            {(st?.queue.length || 0) > 1 && (
              <button className="mt-2 text-xs underline opacity-60 hover:opacity-100" onClick={() => confirm("¿Vaciar la cola para todos?") && discoOp(room, "clear")}>
                Vaciar la cola
              </button>
            )}
          </>
        )}
        {tab === "vista" && <ViewSettings />}
        {tab === "mezcla" && <Mixer room={room} profile={props.profile} mode={mode} />}
        {tab === "gente" && (
          <ul className="space-y-1">
            {listeners.length === 0 && <p className="py-4 text-center text-sm opacity-60">Nadie más todavía.</p>}
            {listeners.map(([uid, l]) => (
              <li key={uid} className="flex items-center gap-2 rounded-lg bg-white/5 px-2 py-1.5 text-sm">
                <Avatar user={users[uid]} size={26} />
                <span className="min-w-0 flex-1 truncate">{users[uid]?.display_name || "Alguien"}</span>
                <span className="text-xs opacity-70">{l.mode === "call" ? "📞 en la llamada" : "🎧 solo música"}</span>
              </li>
            ))}
          </ul>
        )}
        {tab === "historial" && (
          <ul className="space-y-1">
            {!st?.history.length && <p className="py-4 text-center text-sm opacity-60">Aquí aparecerán las que ya sonaron.</p>}
            {st?.history.map((t) => (
              <li key={t.id} className="flex items-center gap-2 rounded-lg bg-white/5 p-1.5 text-sm">
                <img src={thumb(t.yt)} alt="" className="h-9 w-16 rounded object-cover" />
                <span className="min-w-0 flex-1 truncate">{t.title}</span>
                <button className="sc-disco-btn text-xs" onClick={() => discoOp(room, "playnow", { id: t.id })} title="Volver a ponerla">
                  ↺
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function QueueRow({ t, i, room, me, by }: { t: Track; i: number; room: string; me?: string; by?: string }) {
  const voted = !!me && t.votes.includes(me);
  return (
    <li className="sc-disco-row flex items-center gap-2 rounded-lg bg-white/5 p-1.5 text-sm">
      <span className="w-5 text-center text-xs opacity-50">{i + 1}</span>
      <img src={thumb(t.yt)} alt="" className="h-9 w-16 shrink-0 rounded object-cover" loading="lazy" />
      <div className="min-w-0 flex-1">
        <div className="truncate">{t.title}</div>
        <div className="truncate text-[11px] opacity-60">{by ? `de ${by}` : ""}</div>
      </div>
      <button className={`sc-disco-vote ${voted ? "on" : ""}`} onClick={() => discoOp(room, "vote", { id: t.id })} title={voted ? "Quitar mi voto" : "Votar para que suene antes"}>
        👍 {t.votes.length || ""}
      </button>
      <button className="sc-disco-btn text-xs" onClick={() => discoOp(room, "playnow", { id: t.id })} title="Ponerla ya">
        ▶
      </button>
      <button className="sc-disco-btn text-xs" onClick={() => discoOp(room, "remove", { id: t.id })} title="Quitar de la cola">
        <Icon name="close" />
      </button>
    </li>
  );
}

function Mixer({ room, profile, mode }: { room: string; profile: DiscoProfile; mode: "music" | "call" }) {
  const list = allDiscoProfiles();
  const users = useApp((s) => s.users);
  const me = useApp((s) => s.me?.id);
  const [v, setV] = useState(voiceState());
  useEffect(() => subscribeVoice(() => setV(voiceState())), []);
  const inCall = v.current === room;
  const people = useMemo(() => (v.rooms[room] || []).filter((m) => m.user_id !== me), [v.rooms, room, me]);
  const custom = !profile.builtin;
  const pct = (x: number) => `${Math.round(x * 100)} %`;
  const editOrFork = (patch: Partial<DiscoProfile>) => {
    // tocar un perfil predefinido crea uno propio a partir de él (los de fábrica no se pierden)
    if (custom) updateProfile(profile.id, patch);
    else {
      const p = createProfileFrom(profile, `${profile.name} (mío)`);
      updateProfile(p.id, patch);
    }
  };
  return (
    <div className="space-y-3 text-sm">
      <div>
        <div className="mb-1 text-xs font-semibold tracking-wide uppercase opacity-60">Perfil de sonido</div>
        <div className="flex flex-wrap gap-1.5">
          {list.map((p) => (
            <button key={p.id} className={`sc-disco-chip ${p.id === profile.id ? "on" : ""}`} onClick={() => pickProfile(p.id)} title={`Música ${pct(p.music)} · voces ${pct(p.voices)} · baja ${pct(p.duck)} al hablar`}>
              {p.emoji} {p.name}
            </button>
          ))}
        </div>
      </div>
      <Slider label="🎵 Música" value={profile.music} max={1} onChange={(x) => editOrFork({ music: x })} />
      <Slider label="🗣️ Voces de la llamada" value={profile.voices} max={1.6} onChange={(x) => editOrFork({ voices: x })} hint={mode === "music" ? "Se aplica cuando estés en la llamada" : undefined} />
      <Slider label="🎙️ Bajar la música cuando alguien habla" value={profile.duck} max={1} onChange={(x) => editOrFork({ duck: x })} />
      <div className="flex flex-wrap gap-2">
        <button
          className="sc-disco-btn px-3 text-xs"
          onClick={() => {
            const name = prompt("Nombre del perfil nuevo (se crea a partir del actual):", `${profile.name} (mío)`);
            if (name !== null) createProfileFrom(profile, name);
          }}
        >
          ＋ Crear perfil a partir de «{profile.name}»
        </button>
        {custom && (
          <>
            <button
              className="sc-disco-btn px-3 text-xs"
              onClick={() => {
                const name = prompt("Nuevo nombre:", profile.name);
                const emoji = name ? prompt("Emoji del perfil:", profile.emoji) : null;
                if (name) updateProfile(profile.id, { name: name.slice(0, 30), emoji: (emoji || profile.emoji).slice(0, 4) });
              }}
            >
              ✏️ Renombrar
            </button>
            <button className="sc-disco-btn px-3 text-xs" onClick={() => confirm(`¿Borrar el perfil «${profile.name}»?`) && deleteProfile(profile.id)}>
              🗑️ Borrar
            </button>
          </>
        )}
      </div>
      <div>
        <div className="mb-1 text-xs font-semibold tracking-wide uppercase opacity-60">Volumen de cada persona en la llamada</div>
        {!inCall ? (
          <p className="text-xs opacity-60">
            Estás en «Solo música». Cambia a <b>📞 Música + llamada</b> para hablar con los demás y ajustar a cada uno.
          </p>
        ) : people.length === 0 ? (
          <p className="text-xs opacity-60">Todavía no hay nadie más en la llamada.</p>
        ) : (
          people.map((m) => (
            <div key={m.vid} className="flex items-center gap-2 py-1">
              <Avatar user={users[m.user_id]} size={24} />
              <span className={`w-24 truncate ${v.speaking[m.vid] ? "text-[var(--sc-accent)]" : ""}`}>{users[m.user_id]?.display_name || "Alguien"}</span>
              <input type="range" className="min-w-0 flex-1" min={0} max={1} step={0.05} value={v.settings.volumes[m.user_id] ?? 1} onChange={(e) => setUserVolume(m.user_id, Number(e.target.value))} />
              <span className="w-10 text-right text-xs tabular-nums">{pct(v.settings.volumes[m.user_id] ?? 1)}</span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

function Slider({ label, value, max, onChange, hint }: { label: string; value: number; max: number; onChange: (v: number) => void; hint?: string }) {
  // se guarda al soltar (no en cada movimiento: así no se crean muchos perfiles ni se sincroniza de más)
  const [local, setLocal] = useState(value);
  useEffect(() => setLocal(value), [value]);
  return (
    <label className="block">
      <div className="flex justify-between text-xs">
        <span>{label}</span>
        <span className="tabular-nums opacity-70">{Math.round(local * 100)} %</span>
      </div>
      <input
        type="range"
        className="w-full"
        min={0}
        max={max}
        step={0.05}
        value={local}
        onChange={(e) => setLocal(Number(e.target.value))}
        onPointerUp={() => local !== value && onChange(local)}
        onKeyUp={() => local !== value && onChange(local)}
      />
      {hint && <div className="text-[11px] opacity-50">{hint}</div>}
    </label>
  );
}

/** Aviso en el chat cuando hay música sonando y no estás dentro. */
export function DiscoLiveBar({ room }: { room: Room }) {
  const st = useDisco(room.id);
  const j = useJoined();
  useEffect(() => {
    if (getState().rooms[room.id]) discoOp(room.id, "get");
  }, [room.id]);
  if (!st?.now || j?.room === room.id) return null;
  const n = Object.keys(st.listeners || {}).length;
  return (
    <button className="sc-disco-live flex w-full items-center gap-2 border-b border-line px-3 py-1.5 text-left text-xs hover:bg-panel2" onClick={() => joinDisco(room.id)}>
      🪩 <b className="truncate">Sonando: {st.now.title}</b>
      {n > 0 && <span className="shrink-0 text-mute">· {n} escuchando</span>}
      <span className="ml-auto shrink-0 underline">Entrar</span>
    </button>
  );
}
