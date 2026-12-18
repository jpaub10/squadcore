// 🟢 Ajustes de estados (renombrar / crear) y de actividad (juegos / Spotify).
import { useEffect, useRef, useState } from "react";
import { activityPrefs, canDetect, currentPlay, KIND_NAMES, localPlaytime, myStatuses, onPlaytime, saveStatuses, setActivityPrefs, sinceText, type ActivityPrefs } from "../lib/presence";
import { api, upload } from "../lib/api";
import { errMsg, toast } from "../lib/store";
import type { GameStat, WallProfile } from "../lib/types";
import { fmtHours, GameIcon } from "./UserCard";
import type { PresenceKind, StatusDef } from "../lib/types";
import { useApp } from "../lib/store";
import { Icon } from "./Icon";

const BASE_IDS = ["online", "idle", "dnd", "invisible"];

export function StatusSettings() {
  useApp((s) => s.prefs.statuses);
  const list = myStatuses();
  const [draft, setDraft] = useState<StatusDef>({ id: "", kind: "dnd", label: "", emoji: "🎮", color: "#9b59b6" });
  const [ap, setAp] = useState<ActivityPrefs>(activityPrefs());
  const [exe, setExe] = useState("");
  const [gname, setGname] = useState("");
  const [manual, setManual] = useState(ap.manual?.name || "");
  const [icon, setIcon] = useState("");
  const exeInput = useRef<HTMLInputElement>(null);
  const me = useApp((s) => s.me);
  const [server, setServer] = useState<GameStat[]>([]);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!me) return;
    const load = () => api<{ profile: WallProfile }>(`/api/walls/${me.id}/profile`).then((r) => setServer(r.profile.games || [])).catch(() => {});
    void load();
    const off = onPlaytime(() => {
      tick((n) => n + 1);
      window.setTimeout(load, 1500);
    });
    const t = window.setInterval(() => tick((n) => n + 1), 30_000);
    return () => (off(), window.clearInterval(t));
  }, [me?.id]);
  // total = lo del servidor (todos tus PCs) o, sin conexión, lo de este equipo
  const local = localPlaytime();
  const names = [...new Set([...server.map((g) => g.name), ...Object.keys(local)])];
  const cur = currentPlay();
  const hours = names
    .map((n) => {
      const sv = server.find((g) => g.name === n);
      return { name: n, ms: Math.max(sv?.ms || 0, local[n]?.ms || 0), icon: ap.icons?.[n] || sv?.icon, last: Math.max(sv?.last || 0, local[n]?.last || 0) };
    })
    .sort((a, b) => b.ms - a.ms);
  const setGameIcon = (name: string, ic: string) => {
    updAct({ icons: { ...(ap.icons || {}), [name]: ic } });
    api("/api/walls/me/profile", { method: "PUT", body: { game_icons: { [name]: ic } } }).catch(() => {});
  };
  const uploadIcon = (name: string) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/png,image/jpeg,image/webp,image/gif";
    input.onchange = async () => {
      const f = input.files?.[0];
      if (!f) return;
      try {
        const a = await upload(f, "walls");
        if (name) setGameIcon(name, a.url);
        else setIcon(a.url);
        toast("🖼️ Icono listo");
      } catch (e) {
        toast(errMsg(e));
      }
    };
    input.click();
  };
  const updAct = (p: Partial<ActivityPrefs>) => {
    setActivityPrefs(p);
    setAp(activityPrefs());
  };
  const edit = (id: string, patch: Partial<StatusDef>) => saveStatuses(list.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  const add = () => {
    if (!draft.label.trim()) return;
    saveStatuses([...list, { ...draft, id: `c${Date.now().toString(36)}`, label: draft.label.trim() }]);
    setDraft({ ...draft, label: "" });
  };

  return (
    <div id="sc-status-settings" className="space-y-5 text-sm">
      <div>
        <div className="mb-2 font-medium">Tus estados</div>
        <p className="mb-2 text-xs text-mute">
          Ponle tu nombre, emoji y color a cada uno, o crea los tuyos. El tipo define qué hace: <b>No molestar</b> silencia avisos y sonidos; <b>Invisible</b> hace que te vean
          desconectado; <b>Ausente</b> se pone solo tras 10 min sin usar el equipo.
        </p>
        <div className="space-y-1.5">
          {list.map((s) => (
            <div key={s.id} className="flex items-center gap-1.5">
              <input type="color" className="h-8 w-8 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0" value={s.color} onChange={(e) => edit(s.id, { color: e.target.value })} title="Color" />
              <input className="sc-input input w-14! shrink-0 px-1! py-1 text-center" value={s.emoji} maxLength={8} placeholder="😀" onChange={(e) => edit(s.id, { emoji: e.target.value })} title="Emoji" />
              <input className="sc-input input w-auto! min-w-0 flex-1 py-1" value={s.label} maxLength={32} onChange={(e) => edit(s.id, { label: e.target.value })} />
              <span className="w-24 shrink-0 truncate text-[11px] text-mute" title="Tipo">
                {KIND_NAMES[s.kind]}
              </span>
              {BASE_IDS.includes(s.id) ? (
                <span className="w-8" />
              ) : (
                <button className="pill-btn shrink-0 text-red-400" title="Borrar estado" onClick={() => saveStatuses(list.filter((x) => x.id !== s.id))}>
                  <Icon name="trash" />
                </button>
              )}
            </div>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-1.5 rounded-lg bg-panel2/50 p-2">
          <input type="color" className="h-8 w-8 cursor-pointer rounded border-0 bg-transparent p-0" value={draft.color} onChange={(e) => setDraft({ ...draft, color: e.target.value })} />
          <input className="sc-input input w-14! px-1! py-1 text-center" value={draft.emoji} maxLength={8} onChange={(e) => setDraft({ ...draft, emoji: e.target.value })} />
          <input className="sc-input input w-auto! min-w-0 flex-1 py-1" placeholder="Nuevo estado (ej. Rankeando)" value={draft.label} maxLength={32} onChange={(e) => setDraft({ ...draft, label: e.target.value })} onKeyDown={(e) => e.key === "Enter" && add()} />
          <select className="sc-input input w-auto! py-1" value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as PresenceKind })} title="Funciona como…">
            {(Object.keys(KIND_NAMES) as PresenceKind[]).map((k) => (
              <option key={k} value={k}>
                como {KIND_NAMES[k]}
              </option>
            ))}
          </select>
          <button className="sc-btn btn btn-primary py-1" onClick={add} disabled={!draft.label.trim()}>
            <Icon name="plus" /> Crear
          </button>
        </div>
      </div>

      <div>
        <div className="mb-2 font-medium">🎮 Juegos & Actividad</div>
        {canDetect ? (
          <>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={ap.games} onChange={(e) => updAct({ games: e.target.checked })} /> 🎮 Mostrar a qué estoy jugando (detecta el juego abierto)
            </label>
            <label className="mt-1 flex items-center gap-2">
              <input type="checkbox" checked={ap.music} onChange={(e) => updAct({ music: e.target.checked })} /> 🎵 Mostrar lo que escucho en Spotify (app de escritorio)
            </label>
            <div className="mt-2 text-xs text-mute">¿Un juego que no se detecta? Elige su <b>.exe</b> o escribe el nombre del proceso (ej. ModernWarfare.exe, iw8mp.exe):</div>
            <div className="mt-1 flex flex-wrap gap-1.5">
              <button className="sc-btn btn btn-ghost py-1" onClick={() => exeInput.current?.click()} title="Elegir el ejecutable del juego">
                <Icon name="folder" className="sc-lead" /> Elegir .exe
              </button>
              <input
                ref={exeInput}
                type="file"
                hidden
                accept=".exe,.app,application/x-msdownload,application/vnd.microsoft.portable-executable,*/*"
                onChange={(e) => {
                  // solo se usa el NOMBRE del archivo (el proceso); la ruta y el contenido no salen del equipo
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (!f) return;
                  setExe(f.name.toLowerCase());
                  if (!gname.trim()) setGname(f.name.replace(/\.(exe|app)$/i, "").replace(/[-_]+/g, " "));
                }}
              />
              <input className="sc-input input w-40! py-1" placeholder="juego.exe" value={exe} onChange={(e) => setExe(e.target.value)} />
              <input className="sc-input input w-auto! min-w-0 flex-1 py-1" placeholder="Nombre a mostrar" value={gname} onChange={(e) => setGname(e.target.value)} />
              <input className="sc-input input w-14! px-1! py-1 text-center" placeholder="🎮" title="Icono (emoji) — opcional" value={icon.startsWith("http") || icon.startsWith("/") ? "🖼️" : icon} maxLength={8} onChange={(e) => setIcon(e.target.value)} />
              <button className="sc-btn btn btn-ghost px-2 py-1" title="Subir imagen como icono" onClick={() => uploadIcon("")}>
                <Icon name="image" />
              </button>
              <button
                className="sc-btn btn btn-ghost py-1"
                disabled={!exe.trim() || !gname.trim()}
                onClick={() => {
                  updAct({ extra: [...ap.extra.filter(([x]) => x !== exe.trim().toLowerCase()), [exe.trim().toLowerCase(), gname.trim()]] });
                  if (icon.trim()) setGameIcon(gname.trim(), icon.trim());
                  setExe("");
                  setGname("");
                  setIcon("");
                }}
              >
                <Icon name="plus" /> Agregar
              </button>
            </div>
            {ap.extra.length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1">
                {ap.extra.map(([x, n]) => (
                  <span key={x} className="flex items-center gap-1 rounded-full bg-panel2 px-2 py-0.5 text-xs">
                    <button title="Cambiar icono (imagen)" onClick={() => uploadIcon(n)}>
                      <GameIcon icon={ap.icons?.[n]} />
                    </button>
                    {n} <span className="text-mute">({x})</span>
                    <button onClick={() => updAct({ extra: ap.extra.filter(([y]) => y !== x) })} title="Quitar">
                      ✕
                    </button>
                  </span>
                ))}
              </div>
            )}
          </>
        ) : (
          <p className="text-xs text-mute">La detección automática de juegos y Spotify funciona en la app de escritorio (Windows, macOS, Linux). Aquí puedes ponerla a mano:</p>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <input className="sc-input input w-auto! min-w-0 flex-1 py-1" placeholder="🎮 Jugando a… (a mano)" value={manual} maxLength={80} onChange={(e) => setManual(e.target.value)} />
          <button className="sc-btn btn btn-primary py-1" disabled={!manual.trim()} onClick={() => updAct({ manual: { kind: "game", name: manual.trim() } })}>
            Mostrar
          </button>
          {ap.manual && (
            <button
              className="sc-btn btn btn-ghost py-1"
              onClick={() => {
                setManual("");
                updAct({ manual: null });
              }}
            >
              Quitar
            </button>
          )}
        </div>
        {ap.manual && <p className="mt-1 text-xs text-accent">Mostrando: 🎮 Jugando a {ap.manual.name}</p>}
        <div className="mt-4">
          <div className="mb-1 text-xs font-semibold tracking-wide text-mute uppercase">⏱️ Horas jugadas</div>
          {cur && (
            <div className="mb-1.5 rounded-lg bg-accent/10 px-2 py-1.5 text-xs">
              Sesión actual: <b>{cur.name}</b> · {sinceText(cur.start)}
            </div>
          )}
          {hours.length === 0 ? (
            <p className="text-xs text-mute">{canDetect ? "Aún no hay sesiones: abre un juego y se irán sumando solas (se guardan en tu perfil)." : "Las horas se cuentan en la app de escritorio y aparecen aquí y en tu perfil."}</p>
          ) : (
            <div className="space-y-1">
              {hours.map((g) => (
                <div key={g.name} className="flex items-center gap-2 rounded-lg bg-panel2/50 px-2 py-1 text-xs">
                  <GameIcon icon={g.icon} />
                  <span className="min-w-0 flex-1 truncate">{g.name}</span>
                  {g.last > 0 && <span className="text-mute">últ. vez hace {sinceText(g.last)}</span>}
                  <b className="tabular-nums">{fmtHours(g.ms + (cur?.name === g.name ? Math.max(0, Date.now() - cur.flushed) : 0))}</b>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
