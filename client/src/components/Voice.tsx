// 🔊 Interfaz de llamadas: canales de voz en la barra lateral, escenario de llamada (cámaras y
// pantallas compartidas), panel de control, llamada entrante, compartir pantalla y ajustes de voz.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { openRoom, setState, toast, useApp } from "../lib/store";
import type { Room, User } from "../lib/types";
import {
  canShareScreen,
  clearVoiceError,
  declineCall,
  joinVoice,
  leaveVoice,
  myVid,
  QUICK_SCREEN_PRESETS,
  saveSettings,
  SCREEN_PRESETS,
  screenPresetOf,
  setScreenQuality,
  setUserVolume,
  startScreen,
  stopScreen,
  subscribeVoice,
  toggleCamera,
  toggleDeaf,
  toggleMute,
  voiceState,
  watchScreen,
  type PeerView,
  type Quality,
  type ScreenPreset,
  type VMember,
} from "../lib/voice";
import { globalSafe, keyLabel } from "../lib/voice-keys";
import { isTauri } from "../lib/api";
import { CallProfiles } from "./CallProfiles";
import { ScreenViewer } from "./ScreenViewer";
import { bubbleOn, callBridge, setBubbleOn } from "../lib/callbg";
import { canRecord, onRecordingsChange, recordingNow, startRecording, stopRecording } from "../lib/recorder";
import { roomTitle } from "../lib/util";
import { Avatar } from "./Avatar";
import { Icon, type IconName } from "./Icon";

export function useVoice() {
  return useSyncExternalStore(subscribeVoice, voiceState);
}

function StreamVideo({ stream, muted = true, mirror = false, fit = "cover", className = "" }: { stream: MediaStream; muted?: boolean; mirror?: boolean; fit?: "cover" | "contain"; className?: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    if (v.srcObject !== stream) v.srcObject = stream;
    void v.play().catch(() => {});
  }, [stream]);
  return <video ref={ref} autoPlay playsInline muted={muted} className={`h-full w-full bg-stage ${fit === "cover" ? "object-cover" : "object-contain"} ${mirror ? "-scale-x-100" : ""} ${className}`} />;
}

function pingColor(q?: Quality) {
  if (!q || q.state === "new" || q.state === "connecting") return "text-mute";
  if (q.state !== "connected") return "text-red-400";
  if (q.rtt > 250 || q.loss > 5) return "text-red-400";
  if (q.rtt > 120 || q.loss > 1.5) return "text-yellow-400";
  return "text-green-400";
}
function pingText(q?: Quality) {
  if (!q || q.state === "new" || q.state === "connecting") return "conectando…";
  if (q.state === "disconnected") return "reconectando…";
  if (q.state === "failed") return "sin conexión directa";
  return `${q.rtt} ms${q.loss ? ` · ${q.loss}% pérdida` : ""}`;
}

// ---------------- barra lateral: canales de voz ----------------

export function VoiceChannels({ rooms, active }: { rooms: Room[]; active: string | null }) {
  const v = useVoice();
  const users = useApp((s) => s.users);
  const [open, setOpen] = useState(true);
  if (!rooms.length) return null;
  return (
    <section className="voice-channels mb-1">
      <div className="flex items-center gap-1 px-3 pt-2 pb-1 text-[11px] font-bold tracking-wider text-mute uppercase">
        <button className="flex-1 text-left" onClick={() => setOpen(!open)}>
          {open ? "▾" : "▸"} Canales de voz
        </button>
      </div>
      {open && (
        <ul className="px-2">
          {rooms.map((r) => {
            const members = v.rooms[r.id] || [];
            const here = v.current === r.id;
            return (
              <li key={r.id}>
                <button
                  className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-panel2 ${active === r.id ? "bg-panel2" : ""} ${here ? "text-green-400" : ""}`}
                  onClick={() => {
                    openRoom(r.id);
                    if (!here) void joinVoice(r.id);
                  }}
                  title={here ? "Estás en este canal" : "Entrar al canal de voz"}
                >
                  <Icon name="sound" />
                  <span className="min-w-0 flex-1 truncate">
                    {r.icon} {r.name}
                  </span>
                  {members.length > 0 && <span className="text-[10px] text-mute">{members.length}</span>}
                </button>
                {members.length > 0 && (
                  <ul className="mb-1 ml-7 space-y-0.5">
                    {members.map((m) => (
                      <MemberRow key={m.vid} m={m} user={users[m.user_id]} speaking={!!v.speaking[m.vid] && v.current === r.id} />
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function MemberRow({ m, user, speaking }: { m: VMember; user?: User; speaking: boolean }) {
  return (
    <li className={`flex items-center gap-2 rounded px-1 py-0.5 text-xs ${m.away ? "opacity-50" : ""}`}>
      <span className={`rounded-full ring-2 transition ${speaking ? "ring-green-400" : "ring-transparent"}`}>{user ? <Avatar user={user} size={20} /> : <span className="block h-5 w-5 rounded-full bg-panel2" />}</span>
      <span className="min-w-0 flex-1 truncate">{user?.display_name || "…"}</span>
      {m.screen && <span className="rounded bg-red-500 px-1 text-[9px] font-bold text-onmedia">EN VIVO</span>}
      {m.video && <Icon name="video" className="text-mute" />}
      {m.deaf ? <Icon name="deaf" className="text-red-400" /> : m.muted ? <Icon name="mic-off" className="text-red-400" /> : null}
    </li>
  );
}

// ---------------- panel de control (abajo en la barra lateral) ----------------

export function VoiceDock() {
  const v = useVoice();
  const rooms = useApp((s) => s.rooms);
  const users = useApp((s) => s.users);
  const meId = useApp((s) => s.me?.id || "");
  const [screenDlg, setScreenDlg] = useState(false);
  const [settings, setSettings] = useState(false);
  if (!v.current && !v.joining) return null;
  const room = v.current ? rooms[v.current] : null;
  const qs = Object.values(v.peers).map((p) => p.quality);
  const worst = qs.sort((a, b) => b.rtt - a.rtt)[0];
  return (
    <div className="voice-dock border-t border-line bg-panel2/60 px-3 py-2">
      <div className="flex items-center gap-2">
        <button className="min-w-0 flex-1 text-left" onClick={() => room && openRoom(room.id)} title="Ir a la llamada">
          <div className={`flex items-center gap-1 text-xs font-semibold ${v.joining ? "text-yellow-400" : pingColor(worst)}`}>
            <Icon name="signal" /> {v.joining ? "Conectando…" : v.outgoing ? "Llamando…" : "Voz conectada"}
          </div>
          <div className="truncate text-[11px] text-mute">
            {room ? roomTitle(room, users, meId) : ""}
            {worst && !v.joining ? ` · ${pingText(worst)}` : ""}
          </div>
        </button>
        <DockBtn icon="hangup" danger title="Desconectar" onClick={leaveVoice} />
      </div>
      <div className="mt-2 flex items-center justify-between gap-1">
        <DockBtn icon={v.muted || v.noMic ? "mic-off" : "mic"} active={v.muted || v.noMic} title={v.muted ? "Activar micrófono (Ctrl+Shift+M)" : "Silenciar (Ctrl+Shift+M)"} onClick={toggleMute} />
        <DockBtn icon={v.deaf ? "deaf" : "headphones"} active={v.deaf} title={v.deaf ? "Dejar de ensordecer (Ctrl+Shift+D)" : "Ensordecer (Ctrl+Shift+D)"} onClick={toggleDeaf} />
        <DockBtn icon={v.video ? "video" : "video-off"} on={v.video} title={v.video ? "Apagar cámara" : "Encender cámara"} onClick={() => void toggleCamera()} />
        {canShareScreen() && <DockBtn icon={v.screen ? "screen-off" : "screen"} on={v.screen} title={v.screen ? "Dejar de compartir" : "Compartir pantalla"} onClick={() => (v.screen ? stopScreen() : setScreenDlg(true))} />}
        <DockBtn icon="settings" title="Ajustes de voz y video" onClick={() => setSettings(true)} />
      </div>
      {v.settings.mode === "ptt" && (
        <div className={`mt-1 text-center text-[10px] ${v.pttDown ? "text-green-400" : "text-mute"}`}>
          {v.pttDown ? "🎙️ Hablando" : `Pulsa ${keyLabel(v.settings.pttKey)} para hablar`}
        </div>
      )}
      {screenDlg && <ScreenDialog onClose={() => setScreenDlg(false)} />}
      {settings && <VoiceSettingsModal onClose={() => setSettings(false)} />}
    </div>
  );
}

function DockBtn({ icon, title, onClick, active, on, danger }: { icon: IconName; title: string; onClick: () => void; active?: boolean; on?: boolean; danger?: boolean }) {
  return (
    <button
      className={`flex h-9 flex-1 items-center justify-center rounded-lg text-lg transition ${
        danger ? "max-w-10 bg-red-500/90 text-onmedia hover:bg-red-500" : active ? "bg-red-500/15 text-red-400" : on ? "bg-green-500/20 text-green-400" : "hover:bg-panel2"
      }`}
      title={title}
      aria-label={title}
      onClick={onClick}
    >
      <Icon name={icon} />
    </button>
  );
}

// ---------------- botones de llamada en la cabecera del chat ----------------

export function CallButtons({ room }: { room: Room }) {
  const v = useVoice();
  if (room.kind === "self") return null;
  const here = v.current === room.id;
  if (here) return null;
  return (
    <>
      <button className="pill-btn" onClick={() => void joinVoice(room.id)} title={room.kind === "dm" ? "Llamada de voz" : "Entrar a la llamada de voz"}>
        <Icon name="call" />
      </button>
      <button className="pill-btn" onClick={() => void joinVoice(room.id, { video: true })} title="Videollamada">
        <Icon name="video" />
      </button>
    </>
  );
}

// ---------------- escenario de la llamada (en el chat) ----------------

type Tile = { key: string; vid: string; user_id: string; kind: "cam" | "screen"; stream: MediaStream | null; me: boolean; peer?: PeerView; m: VMember };

export function CallStage({ room }: { room: Room }) {
  const v = useVoice();
  const users = useApp((s) => s.users);
  const [size, setSize] = useState<"min" | "normal" | "max">("normal");
  const [focus, setFocus] = useState<string | null>(null);
  const [screenDlg, setScreenDlg] = useState(false);
  // visor a pantalla completa de una pantalla compartida: vive aquí (no dentro del mosaico) para que
  // cambiar el foco / la cuadrícula o un re-render del mosaico no lo desmonte y saque de pantalla completa
  const [fullVid, setFullVid] = useState<string | null>(null);
  const closeFull = useCallback(() => setFullVid(null), []);
  const fsLock = useRef(0);
  const stageRef = useRef<HTMLDivElement>(null);
  const members = v.rooms[room.id] || [];
  const here = v.current === room.id;

  if (!here) {
    if (!members.length) return null;
    return (
      <div className="call-banner flex items-center gap-3 border-b border-line bg-green-500/10 px-3 py-2">
        <div className="flex -space-x-2">
          {members.slice(0, 5).map((m) => (users[m.user_id] ? <Avatar key={m.vid} user={users[m.user_id]!} size={28} /> : null))}
        </div>
        <div className="min-w-0 flex-1 text-sm">
          <div className="font-semibold text-green-400">{room.voice ? "Canal de voz activo" : "Llamada en curso"}</div>
          <div className="truncate text-xs text-mute">{members.map((m) => users[m.user_id]?.display_name || "…").join(", ")}</div>
        </div>
        <button className="sc-btn btn btn-primary" onClick={() => void joinVoice(room.id)} disabled={v.joining}>
          <Icon name="call" /> Unirse
        </button>
        <button className="sc-btn btn btn-ghost px-2" onClick={() => void joinVoice(room.id, { video: true })} title="Unirse con cámara" disabled={v.joining}>
          <Icon name="video" />
        </button>
      </div>
    );
  }

  // mosaicos: cámara (o avatar) de cada uno + una pantalla por cada quien comparte
  const tiles: Tile[] = [];
  for (const m of members) {
    const me = m.vid === myVid;
    const peer = v.peers[m.vid];
    if (!me && !peer) continue;
    tiles.push({ key: `${m.vid}:cam`, vid: m.vid, user_id: m.user_id, kind: "cam", stream: me ? v.localCam : (peer?.cam ?? null), me, peer, m });
    if (m.screen) tiles.push({ key: `${m.vid}:screen`, vid: m.vid, user_id: m.user_id, kind: "screen", stream: me ? v.localScreen : (peer?.screen ?? null), me, peer, m });
  }
  const focused = tiles.find((t) => t.key === focus) || null;
  const others = focused ? tiles.filter((t) => t !== focused) : tiles;
  const heights = { min: "h-24", normal: "h-[38vh] md:h-[44vh]", max: "h-[72vh]" };

  const fullscreen = () => {
    const el = stageRef.current;
    if (!el) return;
    // candado anti doble clic: un segundo toggle mientras el anterior aún está en curso lo deshacía
    const now = Date.now();
    if (now - fsLock.current < 600) return;
    fsLock.current = now;
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    else void el.requestFullscreen?.().catch(() => {});
  };
  const fullStream = fullVid ? (v.peers[fullVid]?.screen ?? null) : null;
  const fullUser = fullVid ? users[members.find((m) => m.vid === fullVid)?.user_id || ""] : undefined;

  return (
    <div ref={stageRef} className={`call-stage relative flex shrink-0 flex-col border-b border-line bg-shade/85 ${heights[size]} transition-[height]`}>
      {v.outgoing && (
        <div className="absolute inset-x-0 top-2 z-10 flex justify-center">
          <span className="animate-pulse rounded-full bg-shade/70 px-3 py-1 text-xs text-onmedia">📞 Llamando… esperando respuesta</span>
        </div>
      )}
      <RecBadge members={members} users={users} />
      <div className="min-h-0 flex-1 p-2">
        {focused && size !== "min" ? (
          <div className="flex h-full gap-2">
            <div className="min-w-0 flex-1">
              <TileView t={focused} users={users} speaking={!!v.speaking[focused.vid]} big onClick={() => setFocus(null)} onFull={setFullVid} />
            </div>
            {others.length > 0 && (
              <div className="scroll-thin hidden w-40 shrink-0 flex-col gap-2 overflow-y-auto md:flex">
                {others.map((t) => (
                  <div key={t.key} className="h-24 shrink-0">
                    <TileView t={t} users={users} speaking={!!v.speaking[t.vid]} onClick={() => setFocus(t.key)} onFull={setFullVid} />
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className={`grid h-full gap-2 ${size === "min" ? "grid-flow-col auto-cols-[8rem]" : tiles.length <= 1 ? "grid-cols-1" : tiles.length <= 4 ? "grid-cols-2" : tiles.length <= 9 ? "grid-cols-3" : "grid-cols-4"} overflow-auto`}>
            {tiles.map((t) => (
              <TileView key={t.key} t={t} users={users} speaking={!!v.speaking[t.vid]} onClick={() => setFocus(t.key)} compact={size === "min"} onFull={setFullVid} />
            ))}
          </div>
        )}
      </div>
      {/* controles */}
      <div className="flex items-center justify-center gap-2 bg-shade/60 px-2 py-1.5">
        <StageBtn icon={v.muted || v.noMic ? "mic-off" : "mic"} active={v.muted || v.noMic} title="Micrófono" onClick={toggleMute} />
        <StageBtn icon={v.deaf ? "deaf" : "headphones"} active={v.deaf} title="Ensordecer" onClick={toggleDeaf} />
        <StageBtn icon={v.video ? "video" : "video-off"} on={v.video} title="Cámara" onClick={() => void toggleCamera()} />
        {canShareScreen() && <StageBtn icon={v.screen ? "screen-off" : "screen"} on={v.screen} title={v.screen ? "Dejar de compartir" : "Compartir pantalla"} onClick={() => (v.screen ? stopScreen() : setScreenDlg(true))} />}
        {v.screen && (
          <select
            className="sc-screen-quality h-9 rounded-full bg-hilite/10 px-2 text-xs text-onmedia"
            title="Calidad de la pantalla compartida"
            value={v.settings.screenPreset}
            onChange={(e) => void setScreenQuality(e.target.value as ScreenPreset)}
          >
            {!QUICK_SCREEN_PRESETS.includes(v.settings.screenPreset) && <option value={v.settings.screenPreset}>{screenPresetOf(v.settings.screenPreset).label}</option>}
            {QUICK_SCREEN_PRESETS.map((k) => (
              <option key={k} value={k} className="text-stage">
                {SCREEN_PRESETS[k].label}
              </option>
            ))}
          </select>
        )}
        <RecordButton />
        <StageBtn icon="hangup" danger title="Colgar" onClick={leaveVoice} />
        <span className="mx-1 h-6 w-px bg-hilite/20" />
        <StageBtn icon={size === "min" ? "maximize" : "minimize"} title={size === "min" ? "Agrandar" : "Achicar"} onClick={() => setSize(size === "min" ? "normal" : "min")} />
        {size !== "min" && <StageBtn icon="up" title={size === "max" ? "Tamaño normal" : "Más grande"} onClick={() => setSize(size === "max" ? "normal" : "max")} />}
        <StageBtn icon="frame" title="Pantalla completa" onClick={fullscreen} />
      </div>
      {screenDlg && <ScreenDialog onClose={() => setScreenDlg(false)} />}
      {fullVid && fullStream && <ScreenViewer stream={fullStream} title={`Pantalla de ${fullUser?.display_name || "…"}`} onClose={closeFull} />}
    </div>
  );
}

// ---------------- 🔴 grabación ----------------

/** Todos ven quién está grabando la llamada. */
function RecBadge({ members, users }: { members: VMember[]; users: Record<string, User> }) {
  const recs = members.filter((m) => m.rec);
  if (!recs.length) return null;
  const names = [...new Set(recs.map((m) => (m.vid === myVid ? "Tú" : users[m.user_id]?.display_name?.split(" ")[0] || "…")))];
  return (
    <div className="pointer-events-none absolute left-2 top-2 z-10 flex items-center gap-1.5 rounded-full bg-shade/70 px-2.5 py-1 text-xs font-semibold text-onmedia">
      <span className="rec-dot" /> {names.join(", ")} {names.length === 1 && names[0] !== "Tú" ? "está grabando" : names[0] === "Tú" && names.length === 1 ? "estás grabando" : "grabando"}
    </div>
  );
}

function RecordButton() {
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(recordingNow());
  const [, tick] = useState(0);
  useEffect(() => {
    if (!now) return;
    const t = window.setInterval(() => tick((x) => x + 1), 1000);
    return () => window.clearInterval(t);
  }, [now]);
  useEffect(() => onRecordingsChange(() => setNow(recordingNow())), []);
  if (!canRecord()) return null;
  const start = async (mode: "audio" | "video") => {
    setOpen(false);
    try {
      await startRecording(mode);
    } catch (e) {
      toast(`No se pudo grabar: ${e instanceof Error ? e.message : e}`);
    }
    setNow(recordingNow());
  };
  if (now) {
    const s = Math.floor((Date.now() - now.started) / 1000);
    return (
      <button className="flex h-9 items-center gap-1.5 rounded-full bg-red-500/90 px-3 text-xs font-bold text-onmedia hover:bg-red-500" title="Detener grabación" onClick={() => void stopRecording().then(() => setNow(null))}>
        <Icon name="stop" /> {Math.floor(s / 60)}:{String(s % 60).padStart(2, "0")}
      </button>
    );
  }
  return (
    <div className="relative">
      <StageBtn icon="rec" title="Grabar llamada" onClick={() => setOpen(!open)} />
      {open && (
        <div className="absolute bottom-11 left-1/2 z-20 w-56 -translate-x-1/2 overflow-hidden rounded-xl border border-hilite/10 bg-panel text-sm shadow-2xl">
          <button className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-panel2" onClick={() => void start("audio")}>
            <Icon name="mic" /> Grabar solo audio
          </button>
          <button className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-panel2" onClick={() => void start("video")}>
            <Icon name="video" /> Grabar video y audio
          </button>
          <div className="border-t border-line px-3 py-1.5 text-[11px] text-mute">Se guarda solo en tu dispositivo. Todos verán 🔴 mientras grabas.</div>
        </div>
      )}
    </div>
  );
}

function StageBtn({ icon, title, onClick, active, on, danger }: { icon: IconName; title: string; onClick: () => void; active?: boolean; on?: boolean; danger?: boolean }) {
  return (
    <button
      className={`flex h-9 w-9 items-center justify-center rounded-full text-lg text-onmedia transition ${danger ? "w-12 bg-red-500 hover:bg-red-600" : active ? "bg-red-500/30 text-red-300" : on ? "bg-green-500/30 text-green-300" : "bg-hilite/10 hover:bg-hilite/20"}`}
      title={title}
      aria-label={title}
      onClick={onClick}
    >
      <Icon name={icon} />
    </button>
  );
}

function TileView({ t, users, speaking, big, compact, onClick, onFull }: { t: Tile; users: Record<string, User>; speaking: boolean; big?: boolean; compact?: boolean; onClick: () => void; onFull: (vid: string) => void }) {
  const v = useVoice();
  const u = users[t.user_id];
  const [vol, setVol] = useState(false);
  const setFull = (on: boolean) => on && onFull(t.vid);
  const name = (t.me ? "Tú" : u?.display_name || "…") + (t.kind === "screen" ? " · pantalla" : "");
  const isScreen = t.kind === "screen";
  const watching = t.me || !!t.peer?.watching;
  return (
    <div
      className={`group relative h-full min-h-0 overflow-hidden rounded-xl bg-tile ring-2 transition ${speaking && !isScreen ? "ring-green-400" : "ring-transparent"}`}
      onDoubleClick={() => (t.kind === "screen" && t.stream && !t.me ? setFull(true) : onClick())}
    >
      {isScreen && !watching ? (
        <div className="flex h-full flex-col items-center justify-center gap-2 p-2 text-center text-onmedia">
          <span className="rounded bg-red-500 px-1.5 text-[10px] font-bold">EN VIVO</span>
          {!compact && <span className="text-xs opacity-80">{u?.display_name} comparte su pantalla</span>}
          <button className="sc-btn btn btn-primary text-xs" onClick={() => watchScreen(t.vid, true)}>
            <Icon name="eye" /> Ver stream
          </button>
        </div>
      ) : t.stream ? (
        <StreamVideo stream={t.stream} mirror={t.me && !isScreen && v.settings.mirror !== false} fit={isScreen || big ? "contain" : "cover"} />
      ) : isScreen ? (
        <div className="flex h-full items-center justify-center text-xs text-onmedia/70">{t.me ? "Compartiendo…" : "Cargando stream…"}</div>
      ) : (
        <div className="flex h-full items-center justify-center">{u && <Avatar user={u} size={compact ? 36 : big ? 96 : 64} />}</div>
      )}
      <div className="absolute inset-x-0 bottom-0 flex items-center gap-1 bg-gradient-to-t from-shade/80 to-transparent px-2 py-1 text-[11px] text-onmedia">
        {t.m.deaf ? <Icon name="deaf" className="text-red-400" /> : t.m.muted && !isScreen ? <Icon name="mic-off" className="text-red-400" /> : null}
        <span className="min-w-0 flex-1 truncate">{name}</span>
        {!t.me && !isScreen && t.peer && (
          <span className={pingColor(t.peer.quality)} title={pingText(t.peer.quality)}>
            <Icon name="signal" />
          </span>
        )}
      </div>
      <div className="absolute top-1 right-1 flex gap-1 opacity-0 transition group-hover:opacity-100 max-md:opacity-100">
        {!t.me && !isScreen && (
          <button className="rounded bg-shade/60 p-1 text-onmedia" title="Volumen" onClick={() => setVol(!vol)}>
            <Icon name="sound" />
          </button>
        )}
        {isScreen && !t.me && watching && t.stream && (
          <button className="sc-screen-full rounded bg-shade/60 p-1 text-onmedia" title="Ver en pantalla completa" aria-label="Pantalla completa" onClick={(e) => (e.stopPropagation(), setFull(true))}>
            ⛶
          </button>
        )}
        {isScreen && !t.me && watching && (
          <button className="rounded bg-shade/60 p-1 text-onmedia" title="Dejar de ver" onClick={() => watchScreen(t.vid, false)}>
            <Icon name="eye-off" />
          </button>
        )}
        <button className="rounded bg-shade/60 p-1 text-onmedia" title={big ? "Quitar foco" : "Enfocar"} onClick={onClick}>
          <Icon name={big ? "minimize" : "maximize"} />
        </button>
      </div>
      {vol && (
        <div className="absolute top-8 right-1 flex items-center gap-2 rounded-lg bg-shade/80 px-2 py-1 text-[11px] text-onmedia">
          <input type="range" min={0} max={100} value={Math.round((v.settings.volumes[t.user_id] ?? 1) * 100)} onChange={(e) => setUserVolume(t.user_id, Number(e.target.value) / 100)} />
          {Math.round((v.settings.volumes[t.user_id] ?? 1) * 100)}%
        </div>
      )}
    </div>
  );
}

// ---------------- compartir pantalla ----------------

function ScreenDialog({ onClose }: { onClose: () => void }) {
  const v = useVoice();
  const [preset, setPreset] = useState<ScreenPreset>(v.settings.screenPreset);
  const [audio, setAudio] = useState(v.settings.screenAudio);
  return (
    <Modal onClose={onClose} title="Compartir pantalla">
      <div className="space-y-2">
        {(Object.keys(SCREEN_PRESETS) as ScreenPreset[]).map((k) => {
          const p = SCREEN_PRESETS[k];
          return (
            <label key={k} className={`flex cursor-pointer gap-3 rounded-lg border p-2 ${preset === k ? "border-accent bg-accent/10" : "border-line"}`}>
              <input type="radio" checked={preset === k} onChange={() => setPreset(k)} />
              <span>
                <span className="block text-sm font-semibold">{p.label}</span>
                <span className="block text-xs text-mute">{p.hint}</span>
              </span>
            </label>
          );
        })}
        <label className="flex items-center gap-2 pt-1 text-sm">
          <input type="checkbox" checked={audio} onChange={(e) => setAudio(e.target.checked)} />
          Incluir el sonido (del juego / de la pestaña)
        </label>
        <p className="text-xs text-mute">
          Se envía directo a cada persona que pulse «Ver stream» (P2P, sin servidor). Los presets nítidos (720p / 1080p) priorizan que el texto se lea (VP9 si está disponible); los de juego usan H.264 por hardware para no quitarle rendimiento al juego. Puedes cambiar la calidad durante la transmisión. En Windows, para el sonido, elige «Pantalla completa» y marca «Compartir audio del sistema».
        </p>
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <button className="sc-btn btn btn-ghost" onClick={onClose}>
          Cancelar
        </button>
        <button
          className="sc-btn btn btn-primary"
          onClick={() => {
            onClose();
            void startScreen(preset, audio);
          }}
        >
          <Icon name="screen" /> Elegir qué compartir
        </button>
      </div>
    </Modal>
  );
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  // 18. cerrar SOLO si la pulsación empezó en el fondo: así el mismo toque/clic que abrió la ventana
  // (o el click que el navegador sintetiza tras el toque) no la cierra al caer sobre el fondo recién montado
  const downOnBackdrop = useRef(false);
  return (
    <div
      className="sc-modal fixed inset-0 z-50 flex items-center justify-center bg-backdrop/50 p-3"
      onPointerDown={(e) => (downOnBackdrop.current = e.target === e.currentTarget)}
      onClick={(e) => {
        if (e.target === e.currentTarget && downOnBackdrop.current) onClose();
        downOnBackdrop.current = false;
      }}
    >
      <div className="pop sc-card card scroll-thin max-h-[90vh] w-full max-w-md overflow-y-auto p-4 text-fg shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center">
          <h3 className="flex-1 font-semibold">{title}</h3>
          <button className="sc-btn btn btn-ghost px-2" onClick={onClose} aria-label="Cerrar">
            <Icon name="close" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

// ---------------- ajustes de voz ----------------

function VoiceSettingsModal({ onClose }: { onClose: () => void }) {
  const v = useVoice();
  const s = v.settings;
  const [devs, setDevs] = useState<MediaDeviceInfo[]>([]);
  const [capturing, setCapturing] = useState(false);
  useEffect(() => {
    const load = () => navigator.mediaDevices?.enumerateDevices().then(setDevs).catch(() => {});
    load();
    navigator.mediaDevices?.addEventListener?.("devicechange", load);
    return () => navigator.mediaDevices?.removeEventListener?.("devicechange", load);
  }, []);
  useEffect(() => {
    if (!capturing) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      if (e.code !== "Escape") saveSettings({ pttKey: e.code });
      setCapturing(false);
    };
    const onMouse = (e: PointerEvent) => {
      if (e.button === 3 || e.button === 4) {
        e.preventDefault();
        saveSettings({ pttKey: e.button === 3 ? "Mouse3" : "Mouse4" });
        setCapturing(false);
      }
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onMouse, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onMouse, true);
    };
  }, [capturing]);
  const sel = (kind: MediaDeviceKind) => devs.filter((d) => d.kind === kind);
  const canSink = "setSinkId" in HTMLMediaElement.prototype;
  const desktop = isTauri && !/android|iphone|ipad/i.test(navigator.userAgent);
  return (
    <Modal title="Ajustes de voz y video" onClose={onClose}>
      <div className="space-y-3 text-sm">
        <Field label="Micrófono">
          <select className="sc-input input" value={s.input} onChange={(e) => saveSettings({ input: e.target.value })}>
            <option value="">Predeterminado</option>
            {sel("audioinput").map((d, i) => (
              <option key={d.deviceId || i} value={d.deviceId}>
                {d.label || `Micrófono ${i + 1}`}
              </option>
            ))}
          </select>
        </Field>
        {canSink && (
          <Field label="Salida (audífonos / parlantes)">
            <select className="sc-input input" value={s.output} onChange={(e) => saveSettings({ output: e.target.value })}>
              <option value="">Predeterminada</option>
              {sel("audiooutput").map((d, i) => (
                <option key={d.deviceId || i} value={d.deviceId}>
                  {d.label || `Salida ${i + 1}`}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="Cámara">
          <select className="sc-input input" value={s.camera} onChange={(e) => saveSettings({ camera: e.target.value })}>
            <option value="">Predeterminada</option>
            {sel("videoinput").map((d, i) => (
              <option key={d.deviceId || i} value={d.deviceId}>
                {d.label || `Cámara ${i + 1}`}
              </option>
            ))}
          </select>
        </Field>
        <div className="space-y-1">
          <Check label="Supresión de ruido (teclado, ventilador…)" v={s.noiseSuppression} on={(x) => saveSettings({ noiseSuppression: x })} />
          <Check label="Cancelación de eco (si usas parlantes)" v={s.echoCancellation} on={(x) => saveSettings({ echoCancellation: x })} />
          <Check label="Control automático de volumen del micrófono" v={s.autoGain} on={(x) => saveSettings({ autoGain: x })} />
          <Check label="Realce de claridad de voz (2–4 kHz)" v={s.presence ?? true} on={(x) => saveSettings({ presence: x })} />
          <Check label="Limitar picos fuertes del micrófono (gritos, golpes)" v={s.peakLimit ?? true} on={(x) => saveSettings({ peakLimit: x })} />
        </div>
        <Field label={`Salida: cuidado de oídos${(s.outMode ?? "auto") === "auto" ? ` · detectado: ${v.outDetected === "headphones" ? "🎧 audífonos" : "🔊 altavoz"}` : ""}`}>
          <div className="grid grid-cols-4 gap-1">
            {([["auto", "Auto"], ["headphones", "🎧 Audífonos"], ["speaker", "🔊 Altavoz"], ["off", "Sin filtro"]] as const).map(([k, l]) => (
              <button key={k} className={`sc-btn btn text-xs ${(s.outMode ?? "auto") === k ? "btn-primary" : "btn-ghost"}`} onClick={() => saveSettings({ outMode: k })}>
                {l}
              </button>
            ))}
          </div>
          <p className="mt-1 text-xs text-mute">🎧 limita el volumen máximo y suaviza picos para proteger tus oídos · 🔊 realza la voz y fuerza la cancelación de eco.</p>
        </Field>
        <Field label="Modo de entrada">
          <div className="flex gap-2">
            <button className={`sc-btn btn flex-1 ${s.mode === "voice" ? "btn-primary" : "btn-ghost"}`} onClick={() => saveSettings({ mode: "voice" })}>
              Actividad de voz
            </button>
            <button className={`sc-btn btn flex-1 ${s.mode === "ptt" ? "btn-primary" : "btn-ghost"}`} onClick={() => saveSettings({ mode: "ptt" })}>
              Pulsar para hablar
            </button>
          </div>
        </Field>
        {s.mode === "ptt" && (
          <div className="space-y-2 rounded-lg border border-line p-2">
            <div className="flex items-center gap-2">
              <span className="flex-1">
                Tecla: <b>{keyLabel(s.pttKey)}</b>
              </span>
              <button className="sc-btn btn btn-ghost text-xs" onClick={() => setCapturing(true)}>
                <Icon name="keyboard" /> {capturing ? "Pulsa una tecla o botón del ratón…" : "Cambiar"}
              </button>
            </div>
            <label className="flex items-center gap-2 text-xs">
              Retardo al soltar
              <input type="range" min={0} max={800} step={50} value={s.pttRelease} onChange={(e) => saveSettings({ pttRelease: Number(e.target.value) })} />
              {s.pttRelease} ms
            </label>
            {desktop && !globalSafe(s.pttKey) && <p className="text-xs text-yellow-400">Para que funcione con el juego en primer plano, usa una tecla especial (F1–F24, Insert, Pausa, teclado numérico…). Una letra solo funciona con SquadCore enfocado.</p>}
          </div>
        )}
        {desktop && (
          <div className="space-y-1">
            <Check label="Atajos globales (funcionan dentro del juego)" v={s.globalKeys} on={(x) => saveSettings({ globalKeys: x })} />
            <p className="text-xs text-mute">Ctrl+Shift+M silenciar · Ctrl+Shift+D ensordecer{s.mode === "ptt" && globalSafe(s.pttKey) ? ` · ${keyLabel(s.pttKey)} hablar` : ""}</p>
          </div>
        )}
        {callBridge() && <Check label="Burbuja flotante al salir de la app durante una llamada" v={bubbleOn()} on={(x) => (setBubbleOn(x), setDevs([...devs]))} />}
        <CallProfiles s={s} />
        <p className="text-xs text-mute">Las llamadas van directo entre los dispositivos (P2P, cifradas DTLS-SRTP). El servidor solo sabe quién está en la llamada.</p>
      </div>
    </Modal>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-xs font-semibold text-mute">{label}</span>
      {children}
    </label>
  );
}
function Check({ label, v, on }: { label: string; v: boolean; on: (x: boolean) => void }) {
  return (
    <label className="flex items-center gap-2">
      <input type="checkbox" checked={v} onChange={(e) => on(e.target.checked)} /> {label}
    </label>
  );
}

// ---------------- llamada entrante + errores ----------------

export function IncomingCall() {
  const v = useVoice();
  const users = useApp((s) => s.users);
  useEffect(() => {
    if (!v.error) return;
    toast(`📞 ${v.error}`);
    clearVoiceError();
  }, [v.error]);
  const r = v.ringing;
  if (!r) return null;
  const u = users[r.from];
  const accept = (video: boolean) => {
    openRoom(r.room);
    setState({ mobileMain: true });
    void joinVoice(r.room, { video });
  };
  return (
    <div className="fixed inset-x-0 top-3 z-50 flex justify-center px-3">
      <div className="pop sc-card card flex w-full max-w-sm items-center gap-3 p-3 shadow-2xl">
        <span className="animate-pulse rounded-full ring-4 ring-green-400/60">{u ? <Avatar user={u} size={48} /> : <Icon name="incoming" />}</span>
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold">{u?.display_name || "Alguien"}</div>
          <div className="text-xs text-mute">{r.video ? "Videollamada entrante…" : "Llamada entrante…"}</div>
        </div>
        <button className="flex h-11 w-11 items-center justify-center rounded-full bg-red-500 text-onmedia" onClick={declineCall} title="Rechazar">
          <Icon name="hangup" />
        </button>
        <button className="flex h-11 w-11 items-center justify-center rounded-full bg-green-500 text-onmedia" onClick={() => accept(false)} title="Contestar">
          <Icon name="call" />
        </button>
        {r.video && (
          <button className="flex h-11 w-11 items-center justify-center rounded-full bg-green-600 text-onmedia" onClick={() => accept(true)} title="Contestar con video">
            <Icon name="video" />
          </button>
        )}
      </div>
    </div>
  );
}
