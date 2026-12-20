// 🎬 11. Cine: película en grupo sincronizada por el servidor; solo el líder controla.
// El escenario se monta FUERA de <body> (en <html>) para que ni los filtros, ni los overlays/scanlines
// del CSS personalizado del usuario, ni los del tema toquen la imagen.
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cinemaGet, cinemaOp, cinemaStart, expectedTime, mediaUrl, uploadMovie, useCinema, type CinemaState } from "../lib/cinema";
import { explainMediaError, isYoutubeUrl, probeVideo, videoPlayer, youtubeEmbedUrl, youtubeId, youtubePlayer, type Player } from "../lib/cinema-player";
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
  const [checking, setChecking] = useState("");
  const abortRef = useRef<(() => void) | null>(null);
  useEffect(() => () => abortRef.current?.(), []);
  const startLink = async () => {
    const u = url.trim();
    if (!/^https?:\/\/\S+$/i.test(u)) return toast("Pega un link de YouTube o un link directo de video (https://…mp4, .webm o .m3u8)");
    if (isYoutubeUrl(u)) return cinemaStart(room.id, { url: u, title: title.trim() || "YouTube" });
    const name = title.trim() || decodeURIComponent(u.split("/").pop()?.split("?")[0] || "") || "Película";
    // los .m3u8 los abre hls.js (no se pueden comprobar con un <video> normal en Chrome)
    if (/\.m3u8($|\?)/i.test(u)) return cinemaStart(room.id, { url: u, title: name });
    setChecking("Comprobando el link…");
    const r = await probeVideo(u);
    setChecking("");
    if (typeof r === "object") return toast(`🎬 ${explainMediaError(r.error, "video", u).msg}`);
    if (r === "unknown") toast("🎬 El link tarda en responder; se intenta igual");
    cinemaStart(room.id, { url: u, title: name });
  };
  const pick = async (f: File | undefined) => {
    if (!f) return;
    // ¿este dispositivo puede reproducirlo? (se prueba en local, antes de subir nada)
    setChecking("Comprobando el formato…");
    const local = URL.createObjectURL(f);
    const r = await probeVideo(local, 8000);
    URL.revokeObjectURL(local);
    setChecking("");
    if (typeof r === "object") return toast(`🎬 ${explainMediaError(r.error, "file", f.name).msg}`);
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
      <p className="sc-cinema-note">Elige la película. Quien la inicia es el <b>líder</b>: solo esa persona pausa, reanuda o vuelve atrás, y todos ven lo mismo al mismo segundo. Nadie puede adelantar la película.</p>
      <input className="sc-input input" placeholder="Título (opcional)" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
      <div className="flex gap-2">
        <input className="sc-input input flex-1" placeholder="Link de YouTube o directo: https://…/pelicula.mp4 o .m3u8" value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === "Enter" && startLink()} />
        <button className="sc-btn btn btn-primary" onClick={startLink} disabled={prog !== null || !!checking}>
          Iniciar
        </button>
      </div>
      <div className="text-center text-xs opacity-70">— o —</div>
      {checking ? (
        <p className="text-center text-sm opacity-80">⏳ {checking}</p>
      ) : prog === null ? (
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
      <p className="text-xs opacity-60">El archivo subido se borra solo 30 minutos después de terminar la función. Sirven links de YouTube y links directos al archivo (.mp4, .webm, .m3u8); los de Drive, Mega o páginas de películas no. Para archivos, lo más compatible es MP4 (H.264 + AAC).</p>
    </div>
  );
}

function Screening({ room, st }: { room: Room; st: CinemaState }) {
  const me = useApp((s) => s.me?.id);
  const users = useApp((s) => s.users);
  const leader = st.leaderUserId === me;
  const leaderUser = users[st.leaderUserId];
  const vref = useRef<HTMLVideoElement>(null);
  const fref = useRef<HTMLIFrameElement>(null);
  const player = useRef<Player | null>(null);
  const hlsRef = useRef<any>(null);
  const [buffer, setBuffer] = useState<Buffer>(() => (localStorage.getItem("sc_cinema_buf") as Buffer) || "auto");
  const [levels, setLevels] = useState<{ i: number; h: number }[]>([]);
  const [level, setLevel] = useState(-1);
  const [blocked, setBlocked] = useState(false);
  const [status, setStatus] = useState("");
  /** error definitivo (no se reintenta solo): se explica y se ofrece reintentar / elegir otra */
  const [fatal, setFatal] = useState("");
  const [loading, setLoading] = useState(false);
  const [dur, setDur] = useState(0);
  const [now, setNow] = useState(0);
  const [drag, setDrag] = useState<number | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [vol, setVol] = useState(() => Number(localStorage.getItem("sc_cinema_vol") ?? 1));
  const yt = st.kind === "youtube" ? youtubeId(st.url) : null;
  // 💬 subtítulos (cada uno elige los suyos): -1 = sin subtítulos, n = pista n del video
  const [subs, setSubs] = useState<{ label: string }[]>([]);
  const [sub, setSub] = useState(() => Number(localStorage.getItem("sc_cinema_sub") ?? -1));
  useEffect(() => {
    localStorage.setItem("sc_cinema_sub", String(sub));
    const p = player.current as any;
    if (yt && p?.captions) p.captions(sub >= 0);
    const v = vref.current;
    if (!v || yt) return;
    const apply = () => {
      const list = Array.from(v.textTracks).filter((t) => t.kind === "subtitles" || t.kind === "captions");
      setSubs(list.map((t, i) => ({ label: t.label || t.language || `Pista ${i + 1}` })));
      list.forEach((t, i) => (t.mode = i === sub ? "showing" : "disabled"));
    };
    apply();
    v.textTracks.addEventListener("addtrack", apply);
    v.addEventListener("loadedmetadata", apply);
    return () => {
      v.textTracks.removeEventListener("addtrack", apply);
      v.removeEventListener("loadedmetadata", apply);
    };
  }, [sub, yt, reloadKey]);
  useEffect(() => {
    player.current?.volume(vol);
    localStorage.setItem("sc_cinema_vol", String(vol));
  }, [vol, reloadKey]);
  const src = mediaUrl(st);
  const stRef = useRef(st);
  stRef.current = st;
  const reload = () => {
    setFatal("");
    setStatus("");
    setReloadKey((k) => k + 1);
  };

  // ---- fuente: YouTube (iframe) o <video> (con HLS si hace falta) ----
  useEffect(() => {
    setFatal("");
    setStatus("");
    if (yt) {
      const f = fref.current;
      if (!f) return;
      const p = youtubePlayer(f, (msg) => setFatal(msg));
      player.current = p;
      p.volume(vol);
      return () => {
        p.destroy();
        player.current = null;
      };
    }
    const v = vref.current;
    if (!v) return;
    player.current = videoPlayer(v);
    v.volume = Math.max(0, Math.min(1, vol));
    let dead = false;
    let retry = 0;
    let retryTimer = 0;
    let resumeAt = 0;
    // solo los cortes de red se reintentan (y como mucho 5 veces); el resto se explica
    const reconnect = (why: string) => {
      if (dead) return;
      if (retry >= 5) return setFatal(`${why}. Revisa tu conexión y pulsa «Reintentar».`);
      setStatus(`📡 ${why}: reintentando (${retry + 1}/5)…`);
      resumeAt = v.currentTime;
      window.clearTimeout(retryTimer);
      retryTimer = window.setTimeout(() => {
        if (dead) return;
        // recargar la fuente sin desmontar nada y volver al mismo segundo
        if (hlsRef.current) hlsRef.current.startLoad(resumeAt);
        else {
          v.src = src;
          v.load();
        }
      }, Math.min(15000, 1500 * 2 ** retry++));
    };
    const onPlaying = () => {
      retry = 0;
      setStatus("");
    };
    const onError = () => {
      const e = explainMediaError(v.error?.code, st.kind, st.url);
      if (e.retry) reconnect(e.msg);
      else setFatal(e.msg);
    };
    v.addEventListener("playing", onPlaying);
    v.addEventListener("canplay", onPlaying);
    v.addEventListener("error", onError);
    v.preload = buffer === "saver" ? "metadata" : "auto";
    const native = v.canPlayType("application/vnd.apple.mpegurl");
    if (st.kind === "hls" && !native) {
      void import("hls.js").then(({ default: Hls }) => {
        if (dead) return;
        if (!Hls.isSupported()) return setFatal("Este navegador no reproduce HLS (.m3u8).");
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
            // manifiesto inaccesible desde el principio = link roto / sin permiso (CORS): no insistir
            if (!v.duration && d.details === "manifestLoadError") return setFatal("No se pudo abrir ese .m3u8 (link caducado o el sitio no permite verlo desde otra página).");
            reconnect("Red inestable");
          } else if (d.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecovers++ < 3) hls.recoverMediaError();
          else setFatal("La transmisión HLS falló. Pulsa «Reintentar» o prueba con otro link.");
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
      v.removeEventListener("playing", onPlaying);
      v.removeEventListener("canplay", onPlaying);
      v.removeEventListener("error", onError);
      hlsRef.current?.destroy();
      hlsRef.current = null;
      player.current = null;
      v.removeAttribute("src");
      v.load();
    };
  }, [src, st.kind, yt, buffer, reloadKey]);

  // ---- sincronización con el estado del servidor ----
  // Sin «perseguir» mientras carga: si se salta adelante cada vez que va atrasado por el búfer, nunca
  // termina de cargar (era el bucle de «reconectando»). Solo se corrige con datos suficientes, o una vez
  // al unirse tarde a la función.
  useEffect(() => {
    let joined = false;
    let playing = false;
    const tick = () => {
      const p = player.current;
      if (!p || fatal) return;
      const s = stRef.current;
      const want = expectedTime(s);
      const buffering = p.buffering();
      setLoading(s.isPlaying && buffering && p.ready());
      if (p.ready() && drag === null) {
        const d = Math.abs(p.time() - want);
        const D = p.duration();
        if ((!joined && d > 1) || (!buffering && d > DRIFT[buffer])) {
          if (!D || want < D) p.seek(want);
        }
        joined = true;
      }
      if (s.isPlaying && p.paused() && p.ready() && !playing) {
        playing = true;
        p.play().then(
          () => setBlocked(false),
          () => setBlocked(true), // el navegador exige un toque para reproducir con sonido
        ).finally(() => (playing = false));
      } else if (!s.isPlaying && !p.paused()) p.pause();
      setNow(p.time());
      const D = p.duration();
      if (D) setDur(D);
    };
    tick();
    const t = window.setInterval(tick, 500);
    return () => window.clearInterval(t);
  }, [st.seq, buffer, drag, reloadKey, fatal, yt]);

  const tapToJoin = () =>
    player.current?.play().then(
      () => setBlocked(false),
      () => {},
    );
  const pos = () => player.current?.time() ?? expectedTime(st);
  // solo hacia atrás: el servidor también rechaza cualquier salto hacia delante
  const seekTo = (t: number) => cinemaOp(room.id, "seek", { time: Math.max(0, Math.min(t, expectedTime(st))) });
  const setBuf = (b: Buffer) => {
    localStorage.setItem("sc_cinema_buf", b);
    setBuffer(b);
  };
  const others = useMemo(() => room.members.filter((u) => u !== me && users[u]?.online), [room.members, me, users]);
  const leaderAway = !leader && !leaderUser?.online;

  return (
    <>
      <div className="sc-cinema-stage">
        {yt ? (
          <iframe
            key={`${yt}-${reloadKey}`}
            ref={fref}
            className="sc-cinema-video sc-cinema-yt"
            src={youtubeEmbedUrl(yt)}
            title={st.title}
            allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
            referrerPolicy="strict-origin-when-cross-origin"
          />
        ) : (
          <video ref={vref} className="sc-cinema-video" playsInline onClick={() => blocked && tapToJoin()} />
        )}
        {blocked && !fatal && (
          <button className="sc-cinema-tap" onClick={tapToJoin}>
            ▶ Toca para unirte a la función
          </button>
        )}
        {fatal ? (
          <div className="sc-cinema-fatal">
            <p>⚠️ {fatal}</p>
            <div className="flex flex-wrap justify-center gap-2">
              <button className="sc-cinema-btn" onClick={reload}>
                ↻ Reintentar
              </button>
              {leader && (
                <button className="sc-cinema-btn" onClick={() => cinemaOp(room.id, "stop")}>
                  🎞️ Elegir otra película
                </button>
              )}
            </div>
          </div>
        ) : status ? (
          <div className="sc-cinema-status">{status}</div>
        ) : (
          loading && <div className="sc-cinema-status">⏳ Cargando…</div>
        )}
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
            // ⏩ no se puede adelantar: la barra solo deja ir hacia atrás del punto actual
            onChange={(e) => setDrag(Math.min(Number(e.target.value), expectedTime(st)))}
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
              <span className="text-[11px] opacity-60" title="En el Cine nadie puede adelantar la película">⏩ sin adelantar</span>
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
          {yt ? (
            <button className="sc-cinema-btn" onClick={() => setSub(sub >= 0 ? -1 : 0)} title="Subtítulos de YouTube (solo para ti)">
              {sub >= 0 ? "💬 Subtítulos: sí" : "💬 Subtítulos: no"}
            </button>
          ) : (
            subs.length > 0 && (
              <select className="sc-cinema-select" value={sub} onChange={(e) => setSub(Number(e.target.value))} title="Subtítulos (solo para ti)">
                <option value={-1}>💬 Sin subtítulos</option>
                {subs.map((s, i) => (
                  <option key={i} value={i}>
                    💬 {s.label}
                  </option>
                ))}
              </select>
            )
          )}
          <button className="sc-cinema-btn" onClick={reload} title="Recargar el video">
            ↻
          </button>
          <button className="sc-cinema-btn" onClick={() => void (document.fullscreenElement ? document.exitFullscreen() : (vref.current || fref.current)?.parentElement?.requestFullscreen?.())} title="Pantalla completa">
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
