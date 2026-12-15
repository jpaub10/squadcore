import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api, mediaUrl, upload } from "../lib/api";
import { clean, stripTags } from "../lib/sanitize";
import { errMsg, getState, loadMessages, loadReminders, openWall, setState, toast, upsertMessage, useApp } from "../lib/store";
import type { BubbleStyle, Message, Room, User } from "../lib/types";
import { fmtDay, fmtRelative, fmtTime, hashColor, QUICK_EMOJIS, roomIcon, roomTitle } from "../lib/util";
import { socket } from "../lib/ws";
import { Avatar } from "./Avatar";

export default function ChatView() {
  const roomId = useApp((s) => s.activeRoom);
  const room = useApp((s) => (roomId ? s.rooms[roomId] : undefined));
  if (!room) {
    return (
      <div className="chat-bg flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-mute">
        <img src="/icons/icon.svg" width={84} height={84} alt="" className="opacity-80" />
        <h2 className="text-xl font-semibold text-fg">SquadCore</h2>
        <p className="max-w-sm text-sm">
          Elige una sala o un chat. Pulsa <kbd className="rounded border border-line px-1">Ctrl/⌘ K</kbd> para saltar a cualquier lugar.
        </p>
      </div>
    );
  }
  return <Chat key={room.id} room={room} />;
}

function Chat({ room }: { room: Room }) {
  const me = useApp((s) => s.me)!;
  const users = useApp((s) => s.users);
  const bubble = useApp((s) => s.prefs.bubble);
  const messages = useApp((s) => s.messages[room.id]);
  const hasMore = useApp((s) => s.hasMore[room.id]);
  const typing = useApp((s) => s.typing[room.id]);
  const [search, setSearch] = useState<string | null>(null);
  const [serverHits, setServerHits] = useState<Message[] | null>(null);
  const [editing, setEditing] = useState<Message | null>(null);
  const [sheet, setSheet] = useState<Message | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const prevHeight = useRef(0);

  const title = roomTitle(room, users, me.id);
  const icon = roomIcon(room, users, me.id);
  const other = icon.user;
  const typers = Object.keys(typing || {}).filter((u) => u !== me.id);

  const audience = useMemo(
    () => (room.kind === "group" ? Object.values(users).filter((u) => u.status === "active").map((u) => u.id) : room.members).filter((u) => u !== me.id),
    [room.kind, room.members, users, me.id],
  );

  // búsqueda en vivo: filtra lo cargado y consulta al servidor
  useEffect(() => {
    if (!search || search.trim().length < 2) return setServerHits(null);
    const t = window.setTimeout(() => {
      api<Message[]>(`/api/rooms/${room.id}/search?q=${encodeURIComponent(search.trim())}`).then(setServerHits).catch(() => {});
    }, 250);
    return () => window.clearTimeout(t);
  }, [search, room.id]);

  const shown = useMemo(() => {
    const list = messages || [];
    if (!search || search.trim().length < 2) return list;
    const n = search.trim().toLowerCase();
    const local = list.filter((m) => !m.deleted && stripTags(m.text).toLowerCase().includes(n));
    const ids = new Set(local.map((m) => m.id));
    return [...(serverHits || []).filter((m) => !ids.has(m.id)), ...local].sort((a, b) => a.ts - b.ts);
  }, [messages, search, serverHits]);

  // autoscroll al fondo si el usuario ya estaba abajo
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (prevHeight.current && el.scrollTop < 50 && el.scrollHeight > prevHeight.current && !stick.current) {
      el.scrollTop = el.scrollHeight - prevHeight.current; // tras cargar historial antiguo
    } else if (stick.current) {
      el.scrollTop = el.scrollHeight;
    }
    prevHeight.current = el.scrollHeight;
  }, [shown.length]);

  function onScroll() {
    const el = scroller.current!;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
    if (el.scrollTop < 40 && hasMore && messages?.length && !search) {
      prevHeight.current = el.scrollHeight;
      loadMessages(room.id, messages[0]!.ts);
    }
  }

  const subtitle = typers.length
    ? `${typers.map((u) => users[u]?.display_name || "alguien").join(", ")} está escribiendo…`
    : room.kind === "dm" && other
      ? other.online
        ? "en línea"
        : `últ. vez ${fmtRelative(other.last_seen)}`
      : room.kind === "self"
        ? "Chat privado Yo a Yo · solo tú lo ves"
        : room.topic;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex items-center gap-3 border-b border-line bg-panel px-3 py-2">
        <button className="text-xl md:hidden" onClick={() => setState({ mobileMain: false })} aria-label="Volver">
          ←
        </button>
        <button className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => other && openWall(other.id)}>
          {other ? <Avatar user={other} size={40} dot /> : <div className="flex h-10 w-10 items-center justify-center rounded-full bg-panel2 text-xl">{icon.emoji}</div>}
          <div className="min-w-0">
            <div className="flex items-center gap-2 truncate font-semibold">
              {title}
              {other?.clone_enabled && !other.online && <span className="rounded bg-accent2/20 px-1.5 text-[10px] text-accent2">🤖 Auto-Clon activo</span>}
            </div>
            <div className={`truncate text-xs ${typers.length ? "text-accent" : "text-mute"}`}>{subtitle}</div>
          </div>
        </button>
        <button className="btn btn-ghost px-2" onClick={() => setSearch(search === null ? "" : null)} title="Buscar en el chat">
          🔎
        </button>
      </header>
      {search !== null && (
        <div className="flex items-center gap-2 border-b border-line bg-panel px-3 py-2">
          <input autoFocus className="input" placeholder="Buscar mensajes…" value={search} onChange={(e) => setSearch(e.target.value)} />
          <span className="shrink-0 text-xs text-mute">{search.trim().length >= 2 ? `${shown.length} resultados` : ""}</span>
          <button className="btn btn-ghost px-2" onClick={() => setSearch(null)}>
            ✕
          </button>
        </div>
      )}

      <div ref={scroller} onScroll={onScroll} className="chat-bg scroll-thin min-h-0 flex-1 overflow-y-auto px-2 py-3 md:px-6">
        {hasMore && !search && <div className="py-2 text-center text-xs text-mute">Desliza arriba para cargar más…</div>}
        {!messages && <div className="py-10 text-center text-mute">Cargando…</div>}
        {messages && shown.length === 0 && (
          <div className="py-16 text-center text-mute">{search ? "Sin resultados" : room.kind === "self" ? "📝 Tu espacio privado. Escribe lo que quieras." : "Sé el primero en escribir 👋"}</div>
        )}
        {shown.map((m, i) => {
          const prev = shown[i - 1];
          const newDay = !prev || new Date(prev.ts).toDateString() !== new Date(m.ts).toDateString();
          const grouped = !!prev && !newDay && prev.author_id === m.author_id && prev.bot === m.bot && m.ts - prev.ts < 5 * 60_000 && !m.reply_to;
          return (
            <Fragment key={m.id}>
              {newDay && (
                <div className="sticky top-0 z-10 my-3 flex justify-center">
                  <span className="rounded-md bg-panel px-3 py-1 text-xs text-mute shadow">{fmtDay(m.ts)}</span>
                </div>
              )}
              <MessageRow
                m={m}
                me={me}
                author={users[m.author_id]}
                users={users}
                room={room}
                audience={audience}
                style={bubble}
                grouped={grouped}
                highlight={search && search.length >= 2 ? search : ""}
                onEdit={setEditing}
                onSheet={setSheet}
              />
            </Fragment>
          );
        })}
      </div>

      <Composer room={room} editing={editing} onDoneEdit={() => setEditing(null)} onStartEdit={setEditing} />
      {sheet && <ActionSheet m={sheet} me={me} onClose={() => setSheet(null)} onEdit={setEditing} room={room} />}
    </div>
  );
}

function readState(m: Message, room: Room, audience: string[]): "sent" | "some" | "all" {
  const n = audience.filter((u) => (room.reads[u] || 0) >= m.seq).length;
  if (audience.length && n === audience.length) return "all";
  return n > 0 ? "some" : "sent";
}

async function react(m: Message, emoji: string) {
  try {
    upsertMessage(await api<Message>(`/api/rooms/${m.room_id}/messages/${m.id}/react`, { body: { emoji } }));
  } catch (e) {
    toast(errMsg(e));
  }
}

async function remove(m: Message) {
  if (!confirm("¿Eliminar este mensaje para todos?")) return;
  try {
    await api(`/api/rooms/${m.room_id}/messages/${m.id}`, { method: "DELETE" });
  } catch (e) {
    toast(errMsg(e));
  }
}

function MessageRow(props: {
  m: Message;
  me: User;
  author?: User;
  users: Record<string, User>;
  room: Room;
  audience: string[];
  style: BubbleStyle;
  grouped: boolean;
  highlight: string;
  onEdit: (m: Message) => void;
  onSheet: (m: Message) => void;
}) {
  const { m, me, author, users, room, style, grouped } = props;
  const mine = m.author_id === me.id && !m.bot;
  const [dx, setDx] = useState(0);
  const gesture = useRef<{ x: number; y: number; t: number; timer?: number; moved: boolean } | null>(null);
  const name = author?.display_name || "Usuario";
  const linear = style === "discord" || style === "terminal";
  const right = mine && !linear;

  // gestos táctiles: deslizar → responder, mantener → menú
  function down(e: React.PointerEvent) {
    if (e.pointerType === "mouse") return;
    const g = { x: e.clientX, y: e.clientY, t: Date.now(), moved: false, timer: 0 };
    g.timer = window.setTimeout(() => {
      if (!g.moved) {
        navigator.vibrate?.(15);
        props.onSheet(m);
      }
    }, 450);
    gesture.current = g;
  }
  function move(e: React.PointerEvent) {
    const g = gesture.current;
    if (!g) return;
    const ddx = e.clientX - g.x;
    const ddy = Math.abs(e.clientY - g.y);
    if (Math.abs(ddx) > 8 || ddy > 8) {
      g.moved = true;
      window.clearTimeout(g.timer);
    }
    if (ddy < 30 && ddx > 0) setDx(Math.min(ddx, 90));
  }
  function up() {
    const g = gesture.current;
    if (g) window.clearTimeout(g.timer);
    if (dx > 60 && !m.deleted) setState({ replyTo: m });
    setDx(0);
    gesture.current = null;
  }

  const rs = mine ? readState(m, room, props.audience) : null;
  const ticks = rs && (
    <span className={`ml-1 text-[11px] ${rs === "all" ? "text-accent2" : "opacity-60"}`} title={rs === "all" ? "Leído" : rs === "some" ? "Leído por algunos" : "Enviado"}>
      {rs === "sent" ? "✓" : "✓✓"}
    </span>
  );

  const html = m.deleted ? "<i>🚫 mensaje eliminado</i>" : highlightHtml(m.text, props.highlight);

  const body = (
    <>
      {m.reply_to && (
        <div className="mb-1 rounded border-l-4 bg-black/15 px-2 py-1 text-xs" style={{ borderColor: hashColor(m.reply_to.author_id) }}>
          <div className="font-semibold" style={{ color: hashColor(m.reply_to.author_id) }}>
            {users[m.reply_to.author_id]?.display_name || "Usuario"}
          </div>
          <div className="truncate opacity-80">{m.reply_to.excerpt || "📎"}</div>
        </div>
      )}
      {m.attachments.map((a, i) => (
        <a key={i} href={mediaUrl(a.url)} target="_blank" rel="noreferrer" className="mb-1 block">
          <img src={mediaUrl(a.url)} alt="" loading="lazy" className="max-h-72 max-w-full rounded-md object-contain" />
        </a>
      ))}
      {m.card?.type === "reminder" && <ReminderCardView m={m} mine={m.author_id === me.id} />}
      {m.text && <span className="msg-html break-words whitespace-pre-wrap" dangerouslySetInnerHTML={clean(html)} />}
    </>
  );

  const meta = (
    <span className="ml-2 inline-flex translate-y-0.5 items-center gap-1 float-right text-[10px] whitespace-nowrap opacity-60">
      {m.bot && <span className="rounded bg-accent2/25 px-1 text-accent2 opacity-100">🤖 Auto-Clon</span>}
      {m.edited_at && !m.deleted && "editado"}
      {fmtTime(m.ts)}
      {ticks}
    </span>
  );

  const reactions = Object.entries(m.reactions).length > 0 && (
    <div className={`mt-0.5 flex flex-wrap gap-1 ${right ? "justify-end" : ""}`}>
      {Object.entries(m.reactions).map(([e, us]) => (
        <button
          key={e}
          onClick={() => react(m, e)}
          title={us.map((u) => users[u]?.display_name).join(", ")}
          className={`rounded-full border px-1.5 text-xs ${us.includes(me.id) ? "border-accent bg-accent/20" : "border-line bg-panel"}`}
        >
          {e} {us.length}
        </button>
      ))}
    </div>
  );

  const actions = !m.deleted && (
    <div className={`absolute -top-3 z-20 hidden gap-0.5 rounded-md border border-line bg-panel px-1 py-0.5 shadow-lg group-hover:flex ${right ? "left-0 -translate-x-full" : "right-0"}`}>
      {QUICK_EMOJIS.slice(0, 5).map((e) => (
        <button key={e} className="rounded px-1 hover:bg-panel2" onClick={() => react(m, e)}>
          {e}
        </button>
      ))}
      <button className="rounded px-1 hover:bg-panel2" title="Responder" onClick={() => setState({ replyTo: m })}>
        ↩
      </button>
      {mine && (
        <button className="rounded px-1 hover:bg-panel2" title="Editar" onClick={() => props.onEdit(m)}>
          ✏️
        </button>
      )}
      {(m.author_id === me.id || me.role === "admin") && (
        <button className="rounded px-1 hover:bg-panel2" title="Eliminar" onClick={() => remove(m)}>
          🗑️
        </button>
      )}
    </div>
  );

  const gestureProps = {
    onPointerDown: down,
    onPointerMove: move,
    onPointerUp: up,
    onPointerCancel: up,
    onContextMenu: (e: React.MouseEvent) => {
      if (window.matchMedia("(pointer: coarse)").matches) e.preventDefault();
    },
    style: { transform: dx ? `translateX(${dx}px)` : undefined, transition: dx ? "none" : "transform .2s" },
  };

  if (style === "terminal") {
    return (
      <div className="group relative px-1 py-0.5 font-mono text-[13px]" {...gestureProps}>
        {actions}
        <span className="opacity-50">[{fmtTime(m.ts)}]</span>{" "}
        <span style={{ color: hashColor(m.author_id) }}>
          &lt;{m.bot ? "🤖" : ""}
          {author?.handle || "user"}&gt;
        </span>{" "}
        <span className="bubble-terminal">{body}</span>
        {m.edited_at && !m.deleted && <span className="opacity-50"> (editado)</span>}
        {ticks}
        {reactions}
      </div>
    );
  }

  if (style === "discord") {
    return (
      <div className={`group relative flex gap-3 rounded px-2 hover:bg-black/10 ${grouped ? "py-0.5" : "mt-3 py-1"}`} {...gestureProps}>
        {actions}
        <div className="w-10 shrink-0">
          {!grouped && (
            <button onClick={() => author && openWall(author.id)}>
              <Avatar user={author} size={40} />
            </button>
          )}
        </div>
        <div className="min-w-0 flex-1">
          {!grouped && (
            <div className="flex items-baseline gap-2">
              <span className="font-semibold" style={{ color: hashColor(m.author_id) }}>
                {name}
              </span>
              {m.bot && <span className="rounded bg-accent px-1 text-[10px] font-bold text-onaccent">🤖 AUTO-CLON</span>}
              <span className="text-[11px] text-mute">
                {fmtDay(m.ts)} {fmtTime(m.ts)}
              </span>
            </div>
          )}
          <div className="bubble-discord">{body}</div>
          {m.edited_at && !m.deleted && <span className="text-[10px] text-mute">(editado)</span>}
          {ticks}
          {reactions}
        </div>
      </div>
    );
  }

  // whatsapp / cápsula
  const showName = !mine && room.kind === "group" && !grouped;
  return (
    <div className={`group flex ${right ? "justify-end" : "justify-start"} ${grouped ? "mt-0.5" : "mt-2"}`}>
      <div className={`relative max-w-[85%] md:max-w-[65%]`} {...gestureProps}>
        {actions}
        <div
          className={`${style === "capsule" ? "bubble-capsule" : "bubble-whatsapp"} ${mine ? "mine bg-mine" : "theirs bg-theirs"} ${!grouped ? "tail" : ""}`}
          style={m.bot ? { outline: "1px dashed var(--sc-accent2)" } : undefined}
        >
          {showName && (
            <button className="mb-0.5 block text-xs font-semibold" style={{ color: hashColor(m.author_id) }} onClick={() => author && openWall(author.id)}>
              {name}
            </button>
          )}
          {body}
          {meta}
          <div className="clear-both" />
        </div>
        {reactions}
      </div>
    </div>
  );
}

function highlightHtml(html: string, needle: string) {
  if (!needle || needle.length < 2) return html;
  const esc = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/&/g, "&amp;").replace(/</g, "&lt;");
  // solo resalta en texto, no dentro de etiquetas
  return html.replace(new RegExp(`(>|^)([^<]*)`, "g"), (_m, a: string, t: string) => a + t.replace(new RegExp(esc, "gi"), (x) => `<b class="mention">${x}</b>`));
}

function ReminderCardView({ m, mine }: { m: Message; mine: boolean }) {
  const c = m.card!;
  const rem = useApp((s) => s.reminders.find((r) => r.id === c.reminder_id));
  const done = rem?.done;
  async function act(path: string, body?: unknown) {
    try {
      await api(`/api/reminders/${c.reminder_id}/${path}`, { body: body ?? {} });
      await loadReminders();
      toast(path === "complete" ? "✓ Completado" : "⏰ Pospuesto");
    } catch (e) {
      toast(errMsg(e));
    }
  }
  return (
    <div className="mb-1 rounded-lg border border-line bg-black/15 p-2">
      <div className="text-xs text-mute">
        ⏰ Recordatorio · aviso {c.alert}/{c.of} · {new Date(c.due_at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}
      </div>
      <div className={`font-semibold ${done ? "line-through opacity-60" : ""}`}>{c.title}</div>
      {c.notes && <div className="text-sm opacity-80">{c.notes}</div>}
      {mine && rem && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          <button className="btn btn-accent px-2 py-1 text-xs" onClick={() => act("complete")}>
            {done ? "↺ Reabrir" : "✓ Completado"}
          </button>
          {!done && (
            <>
              <button className="btn btn-ghost px-2 py-1 text-xs" onClick={() => act("snooze", { minutes: 10 })}>
                ⏰ 10 min
              </button>
              <button className="btn btn-ghost px-2 py-1 text-xs" onClick={() => act("snooze", { minutes: 60 })}>
                ⏰ 1 h
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function ActionSheet({ m, me, onClose, onEdit }: { m: Message; me: User; room: Room; onClose: () => void; onEdit: (m: Message) => void }) {
  return (
    <div className="fixed inset-0 z-40 flex items-end bg-black/50" onClick={onClose}>
      <div className="safe-bottom pop w-full rounded-t-2xl bg-panel p-3" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex justify-around text-2xl">
          {QUICK_EMOJIS.map((e) => (
            <button key={e} onClick={() => (react(m, e), onClose())}>
              {e}
            </button>
          ))}
        </div>
        <div className="grid gap-1">
          <button className="btn btn-ghost justify-start" onClick={() => (setState({ replyTo: m }), onClose())}>
            ↩ Responder
          </button>
          <button className="btn btn-ghost justify-start" onClick={() => (navigator.clipboard?.writeText(stripTags(m.text)), toast("Copiado"), onClose())}>
            ⧉ Copiar texto
          </button>
          {m.author_id === me.id && !m.bot && (
            <button className="btn btn-ghost justify-start" onClick={() => (onEdit(m), onClose())}>
              ✏️ Editar
            </button>
          )}
          {(m.author_id === me.id || me.role === "admin") && (
            <button className="btn btn-ghost justify-start text-red-400" onClick={() => (remove(m), onClose())}>
              🗑️ Eliminar
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function Composer({ room, editing, onDoneEdit, onStartEdit }: { room: Room; editing: Message | null; onDoneEdit: () => void; onStartEdit: (m: Message) => void }) {
  const replyTo = useApp((s) => s.replyTo);
  const users = useApp((s) => s.users);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [emoji, setEmoji] = useState(false);
  const ta = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const lastTyping = useRef(0);
  const draftKey = `sc_draft_${room.id}`;

  useEffect(() => {
    setText(sessionStorage.getItem(draftKey) || "");
  }, [draftKey]);
  useEffect(() => {
    if (editing) {
      setText(stripTags(editing.text));
      ta.current?.focus();
    }
  }, [editing]);
  useEffect(() => {
    if (replyTo) ta.current?.focus();
  }, [replyTo]);
  useEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 160) + "px";
  }, [text]);

  function onChange(v: string) {
    setText(v);
    if (!editing) sessionStorage.setItem(draftKey, v);
    const now = Date.now();
    if (now - lastTyping.current > 2500 && v) {
      lastTyping.current = now;
      socket.send({ type: "typing", room: room.id, active: true });
    }
  }

  async function send(attachments: { url: string; kind: string }[] = []) {
    const t = text.trim();
    if (!t && attachments.length === 0) return;
    setBusy(true);
    try {
      if (editing) {
        upsertMessage(await api<Message>(`/api/rooms/${room.id}/messages/${editing.id}`, { method: "PATCH", body: { text: t } }));
        onDoneEdit();
      } else {
        const m = await api<Message>(`/api/rooms/${room.id}/messages`, {
          body: { text: t, reply_to: getState().replyTo?.id, attachments },
        });
        upsertMessage(m);
        setState({ replyTo: null });
        socket.send({ type: "typing", room: room.id, active: false });
      }
      setText("");
      sessionStorage.removeItem(draftKey);
      lastTyping.current = 0;
    } catch (e) {
      toast(errMsg(e));
    } finally {
      setBusy(false);
      ta.current?.focus();
    }
  }

  async function sendFiles(files: FileList | File[]) {
    const list = Array.from(files).slice(0, 6);
    if (!list.length) return;
    setBusy(true);
    try {
      const atts = [];
      for (const f of list) atts.push(await upload(f, "chat"));
      await send(atts);
    } catch (e) {
      toast(errMsg(e));
      setBusy(false);
    }
  }

  function onKey(e: React.KeyboardEvent) {
    const touch = window.matchMedia("(pointer: coarse)").matches;
    if (e.key === "Enter" && !e.shiftKey && !touch) {
      e.preventDefault();
      send();
    } else if (e.key === "ArrowUp" && !text) {
      // editar el último mensaje propio (estilo Discord)
      const me = getState().me!;
      const last = [...(getState().messages[room.id] || [])].reverse().find((m) => m.author_id === me.id && !m.bot && !m.deleted);
      if (last) {
        e.preventDefault();
        onStartEdit(last);
      }
    }
  }

  const banner = editing ? (
    <Banner label="✏️ Editando mensaje" text={stripTags(editing.text)} onClose={() => (onDoneEdit(), setText(""))} />
  ) : replyTo ? (
    <Banner label={`↩ Respondiendo a ${users[replyTo.author_id]?.display_name || ""}`} text={stripTags(replyTo.text) || "📎 adjunto"} onClose={() => setState({ replyTo: null })} />
  ) : null;

  return (
    <div className="safe-bottom border-t border-line bg-panel">
      {banner}
      {emoji && (
        <div className="flex flex-wrap gap-1 border-b border-line px-3 py-2 text-xl">
          {["😀", "😂", "🥹", "😍", "😎", "🤔", "😴", "😭", "😡", "🤯", "🥳", "👍", "👎", "🙏", "👏", "💪", "🔥", "✨", "💀", "❤️", "💔", "🎮", "🎧", "🎸", "🍕", "🍻", "⚽", "🚀", "✅", "❌"].map((e) => (
            <button key={e} onClick={() => onChange(text + e)} className="rounded p-0.5 hover:bg-panel2">
              {e}
            </button>
          ))}
        </div>
      )}
      <div className="flex items-end gap-2 px-2 py-2">
        <button className="btn btn-ghost h-10 w-10 shrink-0 p-0 text-lg" onClick={() => setEmoji(!emoji)} title="Emojis">
          😊
        </button>
        <button className="btn btn-ghost h-10 w-10 shrink-0 p-0 text-lg" onClick={() => fileRef.current?.click()} title="Adjuntar GIF/imagen" disabled={busy}>
          📎
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/gif,image/png,image/jpeg,image/webp"
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files) sendFiles(e.target.files);
            e.target.value = "";
          }}
        />
        <textarea
          ref={ta}
          rows={1}
          value={text}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKey}
          onPaste={(e) => {
            const files = Array.from(e.clipboardData.files);
            if (files.length) {
              e.preventDefault();
              sendFiles(files);
            }
          }}
          placeholder={room.kind === "self" ? "Escribe una nota…" : "Escribe un mensaje  (**negrita**, _cursiva_, `código`)"}
          className="input max-h-40 min-h-10 resize-none py-2.5 text-[15px] leading-5"
        />
        <button className="btn btn-accent h-10 w-10 shrink-0 rounded-full p-0 text-lg" onClick={() => send()} disabled={busy || !text.trim()} title="Enviar">
          ➤
        </button>
      </div>
    </div>
  );
}

function Banner({ label, text, onClose }: { label: string; text: string; onClose: () => void }) {
  return (
    <div className="flex items-center gap-2 border-b border-line px-3 py-2">
      <div className="min-w-0 flex-1 border-l-4 border-accent pl-2">
        <div className="text-xs font-semibold text-accent">{label}</div>
        <div className="truncate text-xs text-mute">{text}</div>
      </div>
      <button onClick={onClose} className="px-2 text-mute">
        ✕
      </button>
    </div>
  );
}
