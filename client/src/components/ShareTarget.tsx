// 📤 «¿A qué chat o grupo de SquadCore quieres enviarlo?» — lo que llega desde Instagram,
// la galería, el navegador… (ver lib/share.ts). Se cifra y envía como cualquier mensaje (E2EE).
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { errMsg, getState, openRoom, sendChat, toast, useApp } from "../lib/store";
import { clearShare, onShare, pendingShare } from "../lib/share";
import { roomIcon, roomTitle } from "../lib/util";
import { Avatar } from "./Avatar";
import { Icon } from "./Icon";

const isImage = (f: File) => f.type.startsWith("image/") || /\.(heic|heif|avif|jpe?g|png|gif|webp|bmp)$/i.test(f.name);

export function ShareTargetModal() {
  const share = useSyncExternalStore(onShare, pendingShare);
  const rooms = useApp((s) => s.rooms);
  const users = useApp((s) => s.users);
  const me = useApp((s) => s.me);
  const [q, setQ] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    setText(share?.text || "");
    setQ("");
  }, [share]);

  const images = useMemo(() => (share?.files || []).filter(isImage).slice(0, 6), [share]);
  const skipped = (share?.files.length || 0) - images.length;
  const thumbs = useMemo(() => images.map((f) => URL.createObjectURL(f)), [images]);
  useEffect(() => () => thumbs.forEach((u) => URL.revokeObjectURL(u)), [thumbs]);

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return Object.values(rooms)
      .filter((r) => !r.voice)
      .map((r) => ({ r, title: roomTitle(r, users, me?.id) }))
      .filter((x) => !needle || x.title.toLowerCase().includes(needle))
      .sort((a, b) => (b.r.last_msg_at || 0) - (a.r.last_msg_at || 0));
  }, [rooms, users, me?.id, q]);

  if (!share) return null;

  const send = async (roomId: string) => {
    if (busy) return;
    const t = text.trim();
    if (!t && !images.length) {
      toast("No hay nada que enviar");
      return;
    }
    setBusy(roomId);
    try {
      await sendChat(roomId, t, null, images);
      clearShare();
      openRoom(roomId);
      toast("📤 Enviado");
    } catch (e) {
      toast(errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="sc-share fixed inset-0 z-[70] flex items-end justify-center bg-backdrop/50 p-0 sm:items-center sm:p-3" onClick={() => !busy && clearShare()}>
      <div className="pop sc-card card flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-b-none p-0 text-fg shadow-2xl sm:rounded-b-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-line px-4 py-3">
          <Icon name="send" />
          <h3 className="flex-1 font-semibold">¿A qué chat o grupo de SquadCore quieres enviarlo?</h3>
          <button className="sc-btn btn btn-ghost px-2" onClick={clearShare} aria-label="Cancelar" disabled={!!busy}>
            <Icon name="close" />
          </button>
        </div>
        <div className="space-y-2 border-b border-line px-4 py-3">
          {thumbs.length > 0 && (
            <div className="flex gap-2 overflow-x-auto">
              {thumbs.map((u) => (
                <img key={u} src={u} alt="" className="h-16 w-16 shrink-0 rounded-lg object-cover" />
              ))}
            </div>
          )}
          <textarea className="sc-input input w-full text-sm" rows={Math.min(5, Math.max(2, text.split("\n").length))} value={text} onChange={(e) => setText(e.target.value)} placeholder="Añade un mensaje (opcional)" />
          {skipped > 0 && <p className="text-xs text-yellow-500">{skipped} archivo(s) no se pueden adjuntar (por ahora solo imágenes y GIF); se envía el texto / enlace.</p>}
          {share.lostFiles && !images.length && <p className="text-xs text-mute">Si compartiste una foto y no aparece aquí, vuelve a compartirla: la app no estaba lista para recibir archivos.</p>}
          <input className="sc-input input w-full text-sm" placeholder="Buscar chat o grupo…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="scroll-thin min-h-0 flex-1 overflow-y-auto py-1">
          {list.map(({ r, title }) => {
            const ic = roomIcon(r, users, getState().me?.id);
            return (
              <button key={r.id} className="flex w-full items-center gap-3 px-4 py-2 text-left hover:bg-panel2 disabled:opacity-50" onClick={() => void send(r.id)} disabled={!!busy}>
                {ic.user ? <Avatar user={ic.user} size={36} /> : <span className="flex h-9 w-9 items-center justify-center rounded-full bg-panel2 text-lg">{ic.emoji || "#"}</span>}
                <span className="min-w-0 flex-1 truncate text-sm">{title}</span>
                {busy === r.id ? <span className="text-xs text-mute">Enviando…</span> : <Icon name="send" className="opacity-50" />}
              </button>
            );
          })}
          {!list.length && <p className="px-4 py-6 text-center text-sm text-mute">No hay chats que coincidan.</p>}
        </div>
      </div>
    </div>
  );
}
