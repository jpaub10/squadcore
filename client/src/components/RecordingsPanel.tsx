// 🔴 Grabaciones de llamadas guardadas en este dispositivo.
import { useEffect, useState } from "react";
import { canOpenFolder, deleteRecording, exportRecording, listRecordings, onRecordingsChange, openRecordingsFolder, recordingBlob, renameRecording, type RecMeta } from "../lib/recorder";
import { toast } from "../lib/store";
import { Icon } from "./Icon";

const fmtSize = (b: number) => (b > 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);
const fmtDur = (ms: number) => {
  const s = Math.round(ms / 1000);
  return s >= 3600 ? `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

export function RecordingsPanel() {
  const [list, setList] = useState<RecMeta[] | null>(null);
  const [playing, setPlaying] = useState<{ id: string; url: string } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const load = () => void listRecordings().then(setList).catch(() => setList([]));
  useEffect(() => {
    load();
    return onRecordingsChange(load);
  }, []);
  useEffect(() => () => void (playing && URL.revokeObjectURL(playing.url)), [playing]);

  const play = async (m: RecMeta) => {
    if (playing?.id === m.id) return setPlaying(null);
    setPlaying({ id: m.id, url: URL.createObjectURL(await recordingBlob(m)) });
  };
  const save = async (m: RecMeta) => {
    try {
      const where = await exportRecording(m);
      toast(`💾 Guardada en ${where}`);
    } catch (e) {
      toast(`No se pudo guardar: ${e instanceof Error ? e.message : e}`);
    }
  };

  if (!list) return <p className="text-sm text-mute">Cargando…</p>;
  return (
    <div className="space-y-2 text-sm">
      <div className="flex items-center gap-2">
        <p className="flex-1 text-xs text-mute">
          Graba desde el botón <Icon name="rec" /> en una llamada (solo audio, o video y audio). Se guardan solo en este dispositivo
          {canOpenFolder() ? " y en Descargas/SquadCore." : "; pulsa Descargar para tener el archivo."}
        </p>
        {canOpenFolder() && (
          <button className="sc-btn btn btn-ghost shrink-0 px-2 text-xs" onClick={() => void openRecordingsFolder()}>
            <Icon name="folder" /> Abrir carpeta
          </button>
        )}
      </div>
      {!list.length && <p className="rounded-lg bg-panel2/50 p-3 text-center text-mute">Aún no hay grabaciones.</p>}
      {list.map((m) => (
        <div key={m.id} className="rounded-lg bg-panel2/50 p-2">
          <div className="flex items-center gap-2">
            <button className="pill-btn shrink-0" title={playing?.id === m.id ? "Cerrar" : "Reproducir"} onClick={() => void play(m)} disabled={!m.done}>
              <Icon name={playing?.id === m.id ? "close" : "play"} />
            </button>
            <div className="min-w-0 flex-1">
              {editing === m.id ? (
                <input
                  className="sc-input input w-full py-1 text-sm"
                  autoFocus
                  defaultValue={m.name}
                  maxLength={80}
                  onBlur={(e) => {
                    void renameRecording(m.id, e.target.value);
                    setEditing(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                    if (e.key === "Escape") setEditing(null);
                  }}
                />
              ) : (
                <div className="truncate font-medium" title={m.name}>
                  {m.mode === "video" ? "🎬" : "🎙️"} {m.name}
                </div>
              )}
              <div className="text-xs text-mute">
                {m.done ? fmtDur(m.duration) : "🔴 grabando…"} · {fmtSize(m.size)}
                {m.savedTo ? ` · 💾 ${m.savedTo}` : ""}
              </div>
            </div>
            <button className="pill-btn shrink-0" title="Renombrar" onClick={() => setEditing(m.id)}>
              <Icon name="edit" />
            </button>
            <button className="pill-btn shrink-0" title={canOpenFolder() ? "Guardar otra copia en Descargas" : "Descargar"} onClick={() => void save(m)} disabled={!m.done}>
              <Icon name="download" />
            </button>
            <button
              className="pill-btn shrink-0 text-red-400"
              title="Borrar de la app"
              disabled={!m.done}
              onClick={() => confirm(`¿Borrar "${m.name}" de la app?${m.savedTo ? " (la copia en Descargas se queda)" : ""}`) && void deleteRecording(m.id)}
            >
              <Icon name="trash" />
            </button>
          </div>
          {playing?.id === m.id &&
            (m.mode === "video" ? (
              <video className="mt-2 max-h-80 w-full rounded-lg bg-stage" src={playing.url} controls autoPlay />
            ) : (
              <audio className="mt-2 w-full" src={playing.url} controls autoPlay />
            ))}
        </div>
      ))}
    </div>
  );
}
