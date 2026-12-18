// 🎬 11. Cine: película en grupo sincronizada por el servidor; solo el líder controla.
// El escenario se monta FUERA de <body> (en <html>) para que ni los filtros, ni los overlays/scanlines
// del CSS personalizado del usuario, ni los del tema toquen la imagen.
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cinemaGet, cinemaOp, cinemaStart, expectedTime, mediaUrl, uploadMovie, useCinema, type CinemaState } from "../lib/cinema";
import { getState, toast, useApp } from "../lib/store";
import type { Room } from "../lib/types";
import { Icon } from "./Icon";

type Buffer = "auto" | "smooth" | "saver";
const BUFFER_LABEL: Record<Buffer, string> = { auto: "Automático", smooth: "Fluido (más búfer)", saver: "Ahorro de datos" };
const DRIFT: Record<Buffer, number> = { auto: 2, smooth: 3, saver: 2 };

function fmt(t: number) {
  if (!Number.isFinite(t)) return "--:--";
  const s = Math.max(0, Math.floor(t));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

function useHost() {
  const [host] = useState(() => {
    const el = document.createElement("div");
    el.className = "sc-cinema-host";
    return el;
  });
  useEffect(() => {
    // hijo de <html>, hermano de <body>: los filtros aplicados a body/#root no lo alcanzan
    document.documentElement.appendChild(host);
    return () => host.remove();
  }, [host]);
  return host;
}

export function CinemaModal({ room, onClose }: { room: Room; onClose: () => void }) {
  const host = useHost();
  const st = useCinema(room.id);
  useEffect(() => {
    cinemaGet(room.id);
    // red cortada o servidor reiniciado: volver a pedir el estado cada 15 s
    const t = window.setInterval(() => cinemaGet(room.id), 15_000);
    return () => window.clearInterval(t);
  }, [room.id]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && !document.fullscreenElement && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return createPortal(
    <div className="sc-cinema" role="dialog" aria-label="Cine">
      <div className="sc-cinema-bar">
        <span className="font-semibold">🎬 Cine{st ? ` · ${st.title}` : ""}</span>
        <button className="sc-cinema-btn" onClick={onClose} title="Cerrar (la función sigue para los demás)" aria-label="Cerrar">
          <Icon name="close" />
        </button>
      </div>
      {st === undefined ? <p className="sc-cinema-note">Conectando…</p> : st ? <Screening room={room} st={st} /> : <StartForm room={room} />}
    </div>,
    host,
  );
}

function StartForm({ room }: { room: Room }) {
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const [prog, setProg] = useState<number | null>(null);
  const abortRef = useRef<(() => void) | null>(null);
  useEffect(() => () => abortRef.current?.(), []);
  const startLink = () => {
    const u = url.trim();
    if (!/^https?:\/\/\S+$/i.test(u)) return toast("Pega un link directo de video (https://…mp4, .webm o .m3u8)");
    cinemaStart(room.id, { url: u, title: title.trim() || u.split("/").pop()?.split("?")[0] || "Película" });
  };
  const pick = (f: File | undefined) => {
    if (!f) return;
    setProg(0);
    const up = uploadMovie(room.id, f, setProg);
    abortRef.current = up.abort;
    up.promise
      .then((r) => cinemaStart(room.id, { fileId: r.fileId, title: title.trim() || f.name.replace(/\.[^.]+$/, "") }))
      .catch((e) => toast(`🎬 ${e.message}`))
      .finally(() => {
        abortRef.current = null;
        setProg(null);
      });
  };
  return (
    <div className="sc-cinema-form">
      <p className="sc-cinema-note">Elige la película. Quien la inicia es el <b>líder</b>: solo él pausa, reanuda o adelanta, y todos ven lo mismo al mismo segundo.</p>
      <input className="sc-input input" placeholder="Título (opcional)" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
      <div className="flex gap-2">
        <input className="sc-input input flex-1" placeholder="Link directo: https://…/pelicula.mp4 o .m3u8" value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === "Enter" && startLink()} />
        <button className="sc-btn btn btn-primary" onClick={startLink} disabled={prog !== null}>
          Iniciar
        </button>
      </div>
      <div className="text-center text-xs opacity-70">— o —</div>
      {prog === null ? (
        <label className="sc-btn btn btn-ghost cursor-pointer justify-center">
          <Icon name="upload" /> Subir un archivo de mi equipo (temporal)
          <input type="file" accept="video/*,.mkv,.mov" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
        </label>
      ) : (
        <div className="space-y-1">
          <div className="h-2 overflow-hidden rounded bg-white/10">
            <div className="h-full bg-white/70" style={{ width: `${Math.round(prog * 100)}%` }} />
          </div>
          <div className="flex justify-between text-xs">
            <span>Subiendo… {Math.round(prog * 100)}%</span>
            <button className="underline" onClick={() => abortRef.current?.()}>
              Cancelar
            </button>
          </div>
        </div>
      )}
      <p className="text-xs opacity-60">El archivo subido se borra solo 30 minutos después de terminar la función. Los links de YouTube y similares no sirven: tiene que ser el archivo de video.</p>
    </div>
  );
}

function Screening({ room, st }: { room: Room; st: CinemaState }) {
  const me = useApp((s) => s.me?.id);
  const users = useApp((s) => s.users);
  const leader = st.leaderUserId === me;
  const leaderUser = users[st.leaderUserId];
  const vref = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<any>(null);
  const [buffer, setBuffer] = useState<Buffer>(() => (localStorage.getItem("sc_cinema_buf") as Buffer) || "auto");
  const [levels, setLevels] = useState<{ i: number; h: number }[]>([]);
  const [level, setLevel] = useState(-1);
  const [blocked, setBlocked] = useState(false);
  const [status, setStatus] = useState("");
  const [dur, setDur] = useState(0);
  const [now, setNow] = useState(0);
  const [drag, setDrag] = useState<number | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [vol, setVol] = useState(() => Number(localStorage.getItem("sc_cinema_vol") ?? 1));
  useEffect(() => {
    if (vref.current) vref.current.volume = Math.max(0, Math.min(1, vol));
    localStorage.setItem("sc_cinema_vol", String(vol));
  }, [vol, reloadKey]);
  const src = mediaUrl(st);
  const stRef = useRef(st);
  stRef.current = st;

  // ---- fuente (con HLS si hace falta) + reconexión automática ----
  useEffect(() => {
    const v = vref.current;
    if (!v) return;
    let dead = false;
    let retry = 0;
    let retryTimer = 0;
    const reconnect = (why: string) => {
      if (dead) return;
      setStatus(`📡 ${why}: reconectando…`);
      window.clearTimeout(retryTimer);
      retryTimer = window.setTimeout(() => !dead && setReloadKey((k) => k + 1), Math.min(15000, 1500 * 2 ** retry++));
    };
    const onPlaying = () => {
      retry = 0;
      setStatus("");
    };
    const onError = () => reconnect("Se cortó el video");
    let stallTimer = 0;
    const onWaiting = () => {
      window.clearTimeout(stallTimer);
      stallTimer = window.setTimeout(() => stRef.current.isPlaying && v.readyState < 3 && reconnect("La transmisión se detuvo"), 12_000);
    };
    v.addEventListener("playing", onPlaying);
    v.addEventListener("canplay", onPlaying);
    v.addEventListener("error", onError);
    v.addEventListener("waiting", onWaiting);
    v.preload = buffer === "saver" ? "metadata" : "auto";
    const native = v.canPlayType("application/vnd.apple.mpegurl");
    if (st.kind === "hls" && !native) {
      void import("hls.js").then(({ default: Hls }) => {
        if (dead) return;
        if (!Hls.isSupported()) {
          setStatus("Este navegador no reproduce HLS (.m3u8)");
          return;
        }
        const cfg = buffer === "smooth" ? { maxBufferLength: 120, maxMaxBufferLength: 300, backBufferLength: 60 } : buffer === "saver" ? { maxBufferLength: 10, maxMaxBufferLength: 20, capLevelToPlayerSize: true } : { maxBufferLength: 30 };
        const hls = new Hls({ ...cfg, enableWorker: true });
        hlsRef.current = hls;
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          setLevels(hls.levels.map((l: any, i: number) => ({ i, h: l.height || 0 })).filter((l: { h: number }) => l.h));
          if (buffer === "saver") hls.currentLevel = 0;
        });
        let mediaRecovers = 0;
        hls.on(Hls.Events.ERROR, (_: unknown, d: any) => {
          if (!d.fatal) return;
          if (d.type === Hls.ErrorTypes.NETWORK_ERROR) {
            setStatus("📡 Red inestable: reintentando…");
            window.setTimeout(() => !dead && hls.startLoad(), 2000);
          } else if (d.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecovers++ < 3) hls.recoverMediaError();
          else reconnect("Error de transmisión");
        });
        hls.loadSource(src);
        hls.attachMedia(v);
      });
    } else {
      v.src = src;
    }
    return () => {
      dead = true;
      window.clearTimeout(retryTimer);
      window.clearTimeout(stallTimer);
      v.removeEventListener("playing", onPlaying);
      v.removeEventListener("canplay", onPlaying);
      v.removeEventListener("error", onError);
      v.removeEventListener("waiting", onWaiting);
      hlsRef.current?.destroy();
      hlsRef.current = null;
      v.removeAttribute("src");
      v.load();
    };
  }, [src, st.kind, buffer, reloadKey]);

  // ---- sincronización con el estado del servidor ----
  useEffect(() => {
    const v = vref.current;
    if (!v) return;
    const tick = () => {
      const s = stRef.current;
      const want = expectedTime(s);
      if (v.readyState >= 1 && drag === null) {
        const d = Math.abs(v.currentTime - want);
        if (d > DRIFT[buffer] && (!v.duration || want < v.duration)) v.currentTime = want;
      }
      if (s.isPlaying && v.paused && v.readyState >= 2) {
        v.play().then(
          () => setBlocked(false),
          () => setBlocked(true), // el navegador exige un toque para reproducir con sonido
        );
      } else if (!s.isPlaying && !v.paused) v.pause();
      setNow(v.currentTime);
      if (v.duration && Number.isFinite(v.duration)) setDur(v.duration);
    };
    tick();
    const t = window.setInterval(tick, 500);
    return () => window.clearInterval(t);
  }, [st.seq, buffer, drag, reloadKey]);

  const pos = () => vref.current?.currentTime ?? expectedTime(st);
  const seekTo = (t: number) => cinemaOp(room.id, "seek", { time: Math.max(0, dur ? Math.min(dur - 0.5, t) : t) });
  const setBuf = (b: Buffer) => {
    localStorage.setItem("sc_cinema_buf", b);
    setBuffer(b);
  };
  const others = useMemo(() => room.members.filter((u) => u !== me && users[u]?.online), [room.members, me, users]);
  const leaderAway = !leader && !leaderUser?.online;

  return (
    <>
      <div className="sc-cinema-stage">
        <video ref={vref} className="sc-cinema-video" playsInline onClick={() => blocked && vref.current?.play().then(() => setBlocked(false), () => {})} />
        {blocked && (
          <button className="sc-cinema-tap" onClick={() => vref.current?.play().then(() => setBlocked(false), () => {})}>
            ▶ Toca para unirte a la función
          </button>
        )}
        {status && <div className="sc-cinema-status">{status}</div>}
      </div>
      <div className="sc-cinema-controls">
        <div className="flex items-center gap-2 text-xs">
          <span className="tabular-nums">{fmt(drag ?? now)}</span>
          <input
            type="range"
            className="flex-1"
            min={0}
            max={dur || 1}
            step={1}
            value={drag ?? now}
            disabled={!leader || !dur}
            onChange={(e) => setDrag(Number(e.target.value))}
            onPointerUp={() => {
              if (drag !== null) seekTo(drag);
              setDrag(null);
            }}
            onKeyUp={() => {
              if (drag !== null) seekTo(drag);
              setDrag(null);
            }}
            aria-label="Posición de la película"
          />
          <span className="tabular-nums">{fmt(dur)}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {leader ? (
            <>
              <button className="sc-cinema-btn" onClick={() => seekTo(pos() - 30)} title="Atrasar 30 s">
                «30
              </button>
              <button className="sc-cinema-btn" onClick={() => seekTo(pos() - 10)} title="Atrasar 10 s">
                «10
              </button>
              <button className="sc-cinema-btn sc-cinema-main" onClick={() => cinemaOp(room.id, st.isPlaying ? "pause" : "play", { time: pos() })} title={st.isPlaying ? "Pausar para todos" : "Reanudar para todos"}>
                {st.isPlaying ? "⏸ Pausar" : "▶ Reproducir"}
              </button>
              <button className="sc-cinema-btn" onClick={() => seekTo(pos() + 10)} title="Adelantar 10 s">
                10»
              </button>
              <button className="sc-cinema-btn" onClick={() => seekTo(pos() + 30)} title="Adelantar 30 s">
                30»
              </button>
              {others.length > 0 && (
                <select className="sc-cinema-select" value="" onChange={(e) => e.target.value && cinemaOp(room.id, "lead", { to: e.target.value })} title="Pasar el control">
                  <option value="">👑 Pasar control…</option>
                  {others.map((u) => (
                    <option key={u} value={u}>
                      {users[u]?.display_name || "Alguien"}
                    </option>
                  ))}
                </select>
              )}
              <button className="sc-cinema-btn" onClick={() => confirm("¿Terminar la función para todos?") && cinemaOp(room.id, "stop")} title="Terminar la función">
                ⏹ Terminar
              </button>
            </>
          ) : (
            <span className="text-xs opacity-80">
              👑 Controla <b>{leaderUser?.display_name || "el líder"}</b> · {st.isPlaying ? "▶ reproduciendo" : "⏸ en pausa"}
              {leaderAway && (
                <button className="sc-cinema-btn ml-2" onClick={() => cinemaOp(room.id, "claim")}>
                  Tomar el control
                </button>
              )}
            </span>
          )}
          <span className="flex-1" />
          <label className="flex items-center gap-1 text-xs" title="Tu volumen (solo para ti)">
            🔊
            <input type="range" min={0} max={1} step={0.05} value={vol} onChange={(e) => setVol(Number(e.target.value))} className="w-20" aria-label="Volumen" />
          </label>
          <select className="sc-cinema-select" value={buffer} onChange={(e) => setBuf(e.target.value as Buffer)} title="Búfer / calidad">
            {(Object.keys(BUFFER_LABEL) as Buffer[]).map((b) => (
              <option key={b} value={b}>
                {BUFFER_LABEL[b]}
              </option>
            ))}
          </select>
          {levels.length > 1 && (
            <select
              className="sc-cinema-select"
              value={level}
              onChange={(e) => {
                const l = Number(e.target.value);
                setLevel(l);
                if (hlsRef.current) hlsRef.current.currentLevel = l;
              }}
              title="Calidad"
            >
              <option value={-1}>Calidad auto</option>
              {levels.map((l) => (
                <option key={l.i} value={l.i}>
                  {l.h}p
                </option>
              ))}
            </select>
          )}
          <button className="sc-cinema-btn" onClick={() => setReloadKey((k) => k + 1)} title="Recargar el video">
            ↻
          </button>
          <button className="sc-cinema-btn" onClick={() => void (document.fullscreenElement ? document.exitFullscreen() : vref.current?.parentElement?.requestFullscreen?.())} title="Pantalla completa">
            ⛶
          </button>
        </div>
      </div>
    </>
  );
}

/** Aviso en el chat cuando hay una función en curso. */
export function CinemaLiveBar({ room, onOpen }: { room: Room; onOpen: () => void }) {
  const st = useCinema(room.id);
  useEffect(() => {
    if (getState().rooms[room.id]) cinemaGet(room.id);
  }, [room.id]);
  if (!st) return null;
  return (
    <button className="sc-cinema-live flex w-full items-center gap-2 border-b border-line px-3 py-1.5 text-left text-xs hover:bg-panel2" onClick={onOpen}>
      🎬 <b className="truncate">Función en curso: {st.title}</b>
      <span className="ml-auto shrink-0 underline">Unirme</span>
    </button>
  );
}
