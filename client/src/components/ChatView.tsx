import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/api";
import { clean, stripTags } from "../lib/sanitize";
import { deleteSelfChat, editChat, errMsg, getState, loadMessages, loadUsers, loadReminders, sendChat, setState, toast, toggleMute, upsertMessage, useApp } from "../lib/store";
import { attachmentSrc, openMessage } from "../lib/e2ee";
import { playSfx } from "../lib/sounds";
import { ChatCustomize } from "./ChatCustomize";
import { closeUserMenu, openUserMenu } from "./UserCard";
import { kfName, playEnterGif, preloadGif, reducedMotion, safeGifUrl, safeEasing, safeMs, sanitizeKeyframes, transitionFor } from "../lib/chat-transition";
import { RemoteMenu } from "./RemoteDesktop";
import { cancelRelock, isOpenNow, openLockedChat, scheduleRelock, toggleChatLock, useChatLockRev } from "../lib/chatlock";
import { RaffleCardView, RaffleCreate, RaffleResultView } from "./Raffle";
import { BondBadge, BondView } from "./Bonds";
import { LockedBubble, LockSetupModal } from "./Locked";
import { hasLockKey, sealLocked } from "../lib/lockmsg";
import { activityLine, presenceLabel } from "../lib/presence";
import { changedKeys, resyncRoom, roomInfo, trustNewKey } from "../crypto/keyring";
import { fingerprint } from "../crypto/core";
import type { Attachment, BubbleStyle, CallCard, Message, ReminderCard, Room, User } from "../lib/types";
import { joinVoice } from "../lib/voice";
import { CinemaLiveBar, CinemaModal } from "./Cinema";
import { DiscoLiveBar } from "./Disco";
import { joinDisco } from "../lib/disco";
import { fmtDay, fmtRelative, fmtTime, hashColor, QUICK_EMOJIS, displayName, roomIcon, roomTitle } from "../lib/util";
import { selfTag as cloneSelfTag } from "../lib/clone";
import { socket } from "../lib/ws";
import { linkifyText } from "../lib/linkify";
import { Avatar } from "./Avatar";
import { GroupEditor } from "./Connections";
import { Icon, withIcon, type IconName } from "./Icon";
import { CallButtons, CallStage } from "./Voice";

export default function ChatView() {
  const roomId = useApp((s) => s.activeRoom);
  const room = useApp((s) => (roomId ? s.rooms[roomId] : undefined));
  useChatLockRev();
  // 🎞️ deja listos los GIF de entrada para que salgan al instante la primera vez
  const transitions = useApp((s) => s.prefs.chatTransitions);
  useEffect(() => {
    for (const t of Object.values(transitions || {})) {
      const src = t.kind === "gif" ? safeGifUrl(t.gif) : "";
      if (src) preloadGif(src);
    }
  }, [transitions]);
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
  if (!isOpenNow(room.id)) return <LockedChat room={room} />;
  return <Chat key={room.id} room={room} />;
}

/** 🔐 Chat con clave abierto desde una notificación, la búsqueda, etc.: primero la clave. */
function LockedChat({ room }: { room: Room }) {
  const users = useApp((s) => s.users);
  const me = useApp((s) => s.me)!;
  return (
    <div className="chat-bg flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
      <button className="absolute top-3 left-3 text-xl md:hidden" onClick={() => setState({ mobileMain: false })} aria-label="Volver">
        <Icon name="back" />
      </button>
      <div className="flex h-16 w-16 items-center justify-center rounded-full bg-panel2 text-3xl">
        <Icon name="lock" />
      </div>
      <div>
        <div className="text-lg font-semibold">{roomTitle(room, users, me.id)}</div>
        <p className="text-sm text-mute">Este chat está bloqueado con tu clave.</p>
      </div>
      <button className="sc-btn btn btn-primary" onClick={() => void openLockedChat(room.id)}>
        <Icon name="unlock" className="sc-lead" /> Desbloquear
      </button>
    </div>
  );
}

function Chat({ room }: { room: Room }) {
  const me = useApp((s) => s.me)!;
  const users = useApp((s) => s.users);
  const bubble = useApp((s) => s.ui.bubble);
  useApp((s) => s.keysRev);
  const messages = useApp((s) => s.messages[room.id]);
  const hasMore = useApp((s) => s.hasMore[room.id]);
  const typing = useApp((s) => s.typing[room.id]);
  const [search, setSearch] = useState<string | null>(null);
  const [deep, setDeep] = useState<"idle" | "loading" | "done">("idle");
  const [editing, setEditing] = useState<Message | null>(null);
  const [sheet, setSheet] = useState<Message | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const prevHeight = useRef(0);
  const enter = useChatEnter(room.id);
  // 🔐 al salir de un chat con clave, la próxima vez la vuelve a pedir
  useEffect(() => {
    cancelRelock(room.id);
    return () => scheduleRelock(room.id);
  }, [room.id]);
  // en el móvil, volver a la lista de chats también es «salir»
  const mobileMain = useApp((s) => s.mobileMain);
  useEffect(() => {
    if (!mobileMain && window.matchMedia("(max-width: 767px)").matches) scheduleRelock(room.id);
  }, [mobileMain, room.id]);
  const chatLocked = useApp((s) => (s.prefs.lockedChats || []).includes(room.id));

  const title = roomTitle(room, users, me.id);
  const icon = roomIcon(room, users, me.id);
  const other = icon.user;
  const typers = Object.keys(typing || {}).filter((u) => u !== me.id);

  const audience = useMemo(
    () => (room.kind === "group" ? Object.values(users).filter((u) => u.status === "active").map((u) => u.id) : room.members).filter((u) => u !== me.id),
    [room.kind, room.members, users, me.id],
  );

  // búsqueda en vivo LOCAL: con E2EE el servidor no puede buscar en el contenido
  const shown = useMemo(() => {
    const list = messages || [];
    if (!search || search.trim().length < 2) return list;
    const n = search.trim().toLowerCase();
    return list.filter((m) => !m.deleted && (m.raw ?? stripTags(m.text)).toLowerCase().includes(n));
  }, [messages, search]);

  /** Descarga y descifra todo el historial (en páginas) para buscar en él. */
  async function searchAll() {
    setDeep("loading");
    try {
      for (let i = 0; i < 60 && getState().hasMore[room.id]; i++) {
        const first = getState().messages[room.id]?.[0];
        if (!first) break;
        await loadMessages(room.id, first.ts);
      }
    } finally {
      setDeep("done");
    }
  }

  const connected = useApp((s) => s.connected);
  const isAdmin = useApp((s) => s.role) === "admin";
  const [groupEdit, setGroupEdit] = useState(false);
  const [more, setMore] = useState(false);
  const [resyncing, setResyncing] = useState(false);
  const isMuted = (useApp((s) => s.prefs.muted) || []).includes(room.id);
  const [acked, setAcked] = useState(() => ackedTrouble(room.id));
  useEffect(() => setAcked(ackedTrouble(room.id)), [room.id]);
  const troubled = (messages || []).filter((m) => m.sec === "nokey" || m.sec === "bad");
  // solo cuentan los que no se han dado ya por vistos (✕ o tras sincronizar)
  const keyTrouble = troubled.filter((m) => !acked.has(m.id)).length;
  function ackTrouble() {
    const ids = troubled.map((m) => m.id);
    saveAckedTrouble(room.id, ids);
    setAcked(ackedTrouble(room.id));
  }
  async function resync() {
    setResyncing(true);
    try {
      await loadUsers().catch(() => {});
      const r = await resyncRoom(room.id);
      await loadMessages(room.id);
      // lo que siga sin llave tras sincronizar es historial irrecuperable en este dispositivo: no volver a avisar
      const still = (getState().messages[room.id] || []).filter((m) => m.sec === "nokey" || m.sec === "bad").map((m) => m.id);
      saveAckedTrouble(room.id, still);
      setAcked(ackedTrouble(room.id));
      toast(
        (r.rotated ? "🔑 Llave nueva creada y compartida con los miembros" : r.shared ? `🔑 Llave re-compartida (${r.shared})` : "🔑 Llaves al día") +
          (still.length ? ` · ${still.length} mensaje(s) antiguo(s) no recuperable(s)` : ""),
      );
    } catch (e) {
      toast(errMsg(e));
    } finally {
      setResyncing(false);
    }
  }
  const [keyDismiss, setKeyDismiss] = useState(0);
  const keyAlerts = changedKeys(room.kind === "group" ? audience : room.members.filter((u) => u !== me.id)).filter((uid) => {
    const k = users[uid]?.keys;
    return !(k && isKeyAlertDismissed(uid, fingerprint(k.x, k.ed)));
  });
  void keyDismiss;
  const info = roomInfo(room.id);
  const encrypted = !!(room.e2ee || info?.e2ee);

  // botón "ir abajo" con contador de mensajes nuevos que llegaron mientras leías arriba
  const [atBottom, setAtBottom] = useState(true);
  const [unseen, setUnseen] = useState(0);
  const mountedAt = useRef(Date.now());
  const seenIds = useRef(new Set<string>());
  useEffect(() => {
    let fresh = 0;
    for (const m of shown) {
      if (seenIds.current.has(m.id)) continue;
      seenIds.current.add(m.id);
      if (m.ts > mountedAt.current && m.author_id !== me.id) fresh++;
    }
    if (fresh && !stick.current) setUnseen((u) => u + fresh);
  }, [shown, me.id]);
  function jumpDown() {
    const el = scroller.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    setUnseen(0);
  }
  // al aparecer "escribiendo…" abajo, mantener la vista pegada al final
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [typers.length]);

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
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 300;
    if (bottom !== atBottom) setAtBottom(bottom);
    if (bottom && unseen) setUnseen(0);
    if (el.scrollTop < 40 && hasMore && messages?.length && !search) {
      prevHeight.current = el.scrollHeight;
      loadMessages(room.id, messages[0]!.ts);
    }
  }

  const subtitle = typers.length
    ? `${typers.map((u) => displayName(users[u]) || "alguien").join(", ")} está escribiendo…`
    : room.kind === "dm" && other
      ? other.online
        ? [other.activity ? activityLine(other.activity) : other.presence?.kind && other.presence.kind !== "online" ? presenceLabel(true, other.presence) : "en línea", other.presence?.text]
            .filter(Boolean)
            .join(" · ")
        : `últ. vez ${fmtRelative(other.last_seen)}`
      : room.kind === "self"
        ? "Chat privado Yo a Yo · solo tú lo ves"
        : room.topic;
  const [customize, setCustomize] = useState(false);
  const [remote, setRemote] = useState(false);
  const [raffle, setRaffle] = useState(false);
  const [bond, setBond] = useState(false);
  // 18. abrir las medallas en un solo paso: idempotente y sin doble disparo (toque + click sintetizado)
  const bondAt = useRef(0);
  const openBond = useCallback(() => {
    const now = performance.now();
    if (now - bondAt.current < 400) return;
    bondAt.current = now;
    closeUserMenu();
    setBond(true);
  }, []);
  const [cinema, setCinema] = useState(false);
  // si se abre el menú de un usuario (desde cualquier sitio), las medallas se cierran
  useEffect(() => {
    const close = () => setBond(false);
    window.addEventListener("sc-user-menu-open", close);
    return () => window.removeEventListener("sc-user-menu-open", close);
  }, []);
  const cprefs = useApp((s) => s.prefs.chat?.[room.id]);
  const chatVars = useMemo(() => ({ ...(cprefs?.mine ? { "--sc-mine": cprefs.mine, "--color-mine": cprefs.mine } : {}), ...(cprefs?.theirs ? { "--sc-theirs": cprefs.theirs, "--color-theirs": cprefs.theirs } : {}) }) as React.CSSProperties, [cprefs?.mine, cprefs?.theirs]);
  const headerActions: { icon: IconName; title: string; label: string; run: () => void; disabled?: boolean; spin?: boolean }[] = [
    { icon: "search", title: "Buscar en el chat", label: "Buscar en el chat", run: () => setSearch(search === null ? "" : null) },
    { icon: "palette", title: "Personalizar este chat", label: "Personalizar chat", run: () => setCustomize(true) },
    ...(room.kind !== "self" ? [{ icon: "ticket" as IconName, title: "Crear una rifa", label: "Crear rifa", run: () => setRaffle(true) }] : []),
    ...(room.kind !== "self" ? [{ icon: "cinema" as IconName, title: "🎬 Cine: ver una película juntos", label: "Cine", run: () => setCinema(true) }] : []),
    ...(room.kind !== "self" ? [{ icon: "music" as IconName, title: "🪩 Discoteca: música de YouTube juntos, con cola", label: "Discoteca", run: () => joinDisco(room.id) }] : []),
    ...(room.kind === "dm" && other ? [{ icon: "medal" as IconName, title: "Amistad y medallas", label: "Amistad y medallas", run: openBond }] : []),
    ...(room.kind === "dm" && other ? [{ icon: "monitor" as IconName, title: "Escritorio remoto", label: "Escritorio remoto", run: () => setRemote(true) }] : []),
    ...(room.kind !== "self"
      ? [
          {
            icon: (isMuted ? "bell-off" : "bell") as IconName,
            title: isMuted ? "🔔 Activar notificaciones de este chat" : "🔕 Silenciar este chat",
            label: isMuted ? "Activar notificaciones" : "Silenciar este chat",
            run: () => {
              toggleMute(room.id);
              toast(isMuted ? "🔔 Notificaciones de este chat activadas" : "🔕 Chat silenciado");
            },
          },
        ]
      : []),
    ...(encrypted ? [{ icon: "sync" as IconName, title: "🔄 Re-sincronizar llaves del chat", label: "Re-sincronizar llaves", run: resync, disabled: resyncing, spin: resyncing }] : []),
    ...(room.kind === "group" && (room.private || isAdmin)
      ? [{ icon: "users" as IconName, title: room.private ? "Incluidos del grupo privado" : "Ajustes del grupo", label: room.private ? "Incluidos del grupo" : "Ajustes del grupo", run: () => setGroupEdit(true) }]
      : []),
    {
      icon: (chatLocked ? "unlock" : "lock") as IconName,
      title: chatLocked ? "🔓 Quitar la clave de este chat" : "🔒 Bloquear este chat con clave",
      label: chatLocked ? "Quitar la clave" : "Bloquear con clave",
      run: () => void toggleChatLock(room.id).then(() => toast(getState().prefs.lockedChats?.includes(room.id) ? "🔒 Chat bloqueado: pedirá la clave para abrirse" : "🔓 Chat sin clave")),
    },
    ...(room.kind === "self" ? [{ icon: "trash" as IconName, title: "🗑️ Borrar este chat Yo a Yo", label: "Borrar este chat", run: () => void deleteSelfChat(room) }] : []),
  ];
  const secLabel = encrypted ? "🔒 Cifrado de extremo a extremo" : "🔓 Se cifrará al enviar el primer mensaje";

  return (
    <div ref={enter.ref} className={`flex h-full min-h-0 flex-col ${enter.className}`} style={enter.style}>
      {enter.css && <style>{enter.css}</style>}
      <header className="chat-header flex items-center gap-2 border-b border-line bg-panel px-2 py-2 md:gap-3 md:px-3">
        <button className="text-xl md:hidden" onClick={() => setState({ mobileMain: false })} aria-label="Volver">
          <Icon name="back" />
        </button>
        <button
          className="flex min-w-0 flex-1 items-center gap-3 text-left"
          onClick={(e) => {
            if (!other) return;
            // 18. el clic vino del trigger de medallas (por si algún navegador lo re-dirige al botón padre)
            if ((e.target as HTMLElement).closest?.(".sc-bond-trigger")) return;
            // nombre/avatar → SOLO el menú de 3 opciones (cierra las medallas si estaban abiertas)
            setBond(false);
            openUserMenu(other.id, e);
          }}
        >
          {other ? (
            <span className={`sc-ring ${other.online ? "on" : ""}`}>
              <Avatar user={other} size={40} dot />
            </span>
          ) : (
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-br from-accent/30 to-accent2/30 text-xl shadow-inner">{icon.emoji}</div>
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-2 truncate font-semibold">
              {title}
              {room.kind === "dm" && other && (
                <span
                  role="button"
                  tabIndex={0}
                  className="sc-bond-trigger relative z-[1] inline-flex cursor-pointer rounded px-0.5 hover:bg-panel2"
                  title="Amistad y medallas"
                  // el trigger no deja pasar NINGÚN evento al botón del nombre (menú del usuario)
                  onPointerDown={(e) => e.stopPropagation()}
                  onMouseDown={(e) => {
                    e.stopPropagation();
                    e.preventDefault(); // no mover el foco al botón padre
                  }}
                  onClick={(e) => {
                    // medallas → SOLO la ventana de medallas (no abre el menú del usuario)
                    e.stopPropagation();
                    e.preventDefault();
                    openBond();
                  }}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter" && e.key !== " ") return;
                    e.preventDefault();
                    e.stopPropagation();
                    openBond();
                  }}
                  onKeyUp={(e) => {
                    // Espacio dentro de un <button> dispara su click al soltar: bloquearlo
                    if (e.key === " " || e.key === "Enter") {
                      e.preventDefault();
                      e.stopPropagation();
                    }
                  }}
                >
                  <BondBadge other={other.id} />
                </span>
              )}
              {other?.clone_enabled && !other.online && <span className="rounded bg-accent2/20 px-1.5 text-[10px] text-accent2" title="Mientras está desconectado, su gemelo digital puede responder por él/ella"><Icon name="bot" className="sc-lead" /> Gemelo activo</span>}
            </div>
            <div className={`truncate text-xs ${typers.length ? "text-accent" : other?.online ? "text-accent/90" : "text-mute"}`}>
              {typers.length > 0 && (
                <span className="typing-dots mr-1.5">
                  <i />
                  <i />
                  <i />
                </span>
              )}
              {typeof subtitle === "string" && subtitle === room.topic ? linkifyText(subtitle) : subtitle}
            </div>
            <div className="truncate text-[10px] text-mute" title="Llave de sala AES-256-GCM distribuida con X25519 y firmas Ed25519">
              {secLabel}
              {info?.epoch ? ` · época ${info.epoch}` : ""}
            </div>
          </div>
        </button>
        <CallButtons room={room} />
        <div className="hidden items-center gap-0.5 md:flex">
          {headerActions.map((a) => (
            <button key={a.title} className="pill-btn" onClick={a.run} disabled={a.disabled} title={a.title}>
              <Icon name={a.icon} spin={a.spin} />
            </button>
          ))}
        </div>
        <div className="relative md:hidden">
          <button className={`pill-btn ${more ? "on" : ""}`} onClick={() => setMore(!more)} title="Más opciones" aria-expanded={more}>
            <Icon name="more" />
          </button>
          {more && (
            <>
              <div className="fixed inset-0 z-30" onClick={() => setMore(false)} />
              <div className="pop sc-menu sc-card card absolute top-11 right-0 z-40 w-60 overflow-hidden p-1 shadow-2xl">
                {headerActions.map((a) => (
                  <button
                    key={a.title}
                    className="flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-left text-sm hover:bg-panel2 disabled:opacity-50"
                    disabled={a.disabled}
                    onClick={() => {
                      setMore(false);
                      a.run();
                    }}
                  >
                    <Icon name={a.icon} spin={a.spin} />
                    {a.label}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </header>
      {room.kind !== "self" && !cinema && <CinemaLiveBar room={room} onOpen={() => setCinema(true)} />}
      {room.kind !== "self" && <DiscoLiveBar room={room} />}
      <CallStage room={room} />
      {keyAlerts.length > 0 && (
        <div className="space-y-1 border-b border-line bg-yellow-500/10 px-3 py-2 text-xs">
          {keyAlerts.map((uid) => {
            const u = users[uid];
            return (
              <div key={uid} className="flex flex-wrap items-center gap-2">
                <span>
                  <Icon name="warning" className="sc-lead" /> <b>{u?.display_name}</b> tiene llaves de cifrado nuevas (¿reinstaló o le restablecieron el acceso?). El chat sigue funcionando;
                  compara la huella con él/ella cuando puedas:
                </span>
                {u?.keys && <code className="rounded bg-shade/20 px-1">{fingerprint(u.keys.x, u.keys.ed)}</code>}
                <button className="sc-btn btn btn-ghost px-2 py-0.5 text-xs" onClick={() => trustNewKey(uid).then(() => toast("🔑 Huella confirmada"))}>
                  ✓ Verifiqué la huella
                </button>
                <button
                  className="ml-auto px-1 text-base leading-none opacity-60 hover:opacity-100"
                  title="Cerrar aviso"
                  onClick={() => {
                    if (u?.keys) dismissKeyAlert(uid, fingerprint(u.keys.x, u.keys.ed));
                    setKeyDismiss((n) => n + 1);
                  }}
                >
                  <Icon name="close" />
                </button>
              </div>
            );
          })}
        </div>
      )}
      {!connected && (
        <div className="flex items-center gap-2 border-b border-line bg-red-500/10 px-3 py-1.5 text-xs">
          <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" />
          <span><Icon name="offline" className="sc-lead" /> Sin conexión en tiempo real — reconectando… (los mensajes nuevos aparecerán al reconectar)</span>
          <button className="sc-btn btn btn-ghost ml-auto px-2 py-0.5 text-xs" onClick={() => socket.reconnectNow()}>
            Reconectar
          </button>
        </div>
      )}
      {encrypted && keyTrouble > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line bg-accent/10 px-3 py-1.5 text-xs">
          <span>
            <Icon name="lock" className="sc-lead" /> Cifrado de extremo a extremo · {keyTrouble} mensaje{keyTrouble === 1 ? "" : "s"} sin llave válida en este dispositivo
          </span>
          <button className="sc-btn btn btn-ghost px-2 py-0.5 text-xs" onClick={resync} disabled={resyncing}>
            {resyncing ? "Sincronizando…" : withIcon("🔄 Re-sincronizar llaves del chat")}
          </button>
          <button className="ml-auto px-1 text-base leading-none opacity-60 hover:opacity-100" title="Cerrar aviso" onClick={ackTrouble}>
            <Icon name="close" />
          </button>
        </div>
      )}
      {groupEdit && <GroupEditor room={room} onClose={() => setGroupEdit(false)} />}
      {search !== null && (
        <div className="flex items-center gap-2 border-b border-line bg-panel px-3 py-2">
          <input autoFocus className="sc-input input" placeholder="Buscar mensajes (se busca en tu dispositivo)…" value={search} onChange={(e) => setSearch(e.target.value)} />
          <span className="shrink-0 text-xs text-mute">{search.trim().length >= 2 ? `${shown.length} resultados` : ""}</span>
          {hasMore && deep !== "done" && (
            <button className="sc-btn btn btn-ghost shrink-0 px-2 text-xs" onClick={searchAll} disabled={deep === "loading"} title="Descarga y descifra el historial completo">
              {deep === "loading" ? "Descifrando…" : "Todo el historial"}
            </button>
          )}
          <button className="sc-btn btn btn-ghost px-2" onClick={() => setSearch(null)}>
            <Icon name="close" />
          </button>
        </div>
      )}

      <div className="chat-stage chat-bg flex min-h-0 flex-1 flex-col" style={chatVars}>
      <div className="chat-aurora" aria-hidden />
      <div className="chat-doodles" aria-hidden />
      <div ref={scroller} onScroll={onScroll} className="messages-box scroll-thin min-h-0 flex-1 overflow-y-auto px-2 py-3 md:px-6">
        {hasMore && !search && <div className="py-2 text-center text-xs text-mute">Desliza arriba para cargar más…</div>}
        {!messages && <div className="py-10 text-center text-mute">Cargando…</div>}
        {messages && shown.length === 0 && (
          <div className="py-16 text-center text-mute">{withIcon(search ? "Sin resultados" : room.kind === "self" ? "📝 Tu espacio privado. Escribe lo que quieras." : "Sé el primero en escribir 👋")}</div>
        )}
        {/* un bloque por día: su separador es sticky DENTRO del bloque, así el del día siguiente
            empuja al anterior y nunca hay dos píldoras encimadas (clave estable YYYY-MM-DD) */}
        {byDay(shown).map((day) => (
          <section key={day.key} className="sc-day" data-day={day.key}>
            <div className="sc-day-head pointer-events-none sticky top-0 z-20 my-3 flex justify-center">
              <span className="day-chip pointer-events-auto">{fmtDay(day.ts)}</span>
            </div>
            {day.idx.map((i) => {
          const m = shown[i]!;
          const prev = shown[i - 1];
          const next = shown[i + 1];
          const grouped = joins(prev, m);
          const joinsNext = !!next && joins(m, next);
          return (
            <Fragment key={m.id}>
              <MessageRow
                m={m}
                me={me}
                author={users[m.author_id]}
                users={users}
                room={room}
                audience={audience}
                style={bubble}
                grouped={grouped}
                run={grouped ? (joinsNext ? "run-mid" : "run-end") : joinsNext ? "run-start" : ""}
                fresh={m.ts > mountedAt.current}
                highlight={search && search.length >= 2 ? search : ""}
                rs={m.author_id === me.id && !m.bot ? readState(m, room, audience) : null}
                onEdit={setEditing}
                onSheet={setSheet}
              />
            </Fragment>
          );
            })}
          </section>
        ))}
        {typers.length > 0 && !search && (
          <div className="sc-msg sc-row msg-row other sc-typing sc-new mt-2 flex items-end gap-2" aria-live="polite">
            {room.kind === "group" && <Avatar user={users[typers[0]!]} size={24} />}
            <div className="msg-bubble bubble-whatsapp theirs tail" title={`${typers.map((u) => users[u]?.display_name || "alguien").join(", ")} está escribiendo…`}>
              <span className="typing-dots">
                <i />
                <i />
                <i />
              </span>
            </div>
          </div>
        )}
      </div>
      {!atBottom && (
        <button className="jump-fab" onClick={jumpDown} title="Ir a los mensajes más recientes" aria-label="Ir abajo">
          <Icon name="jump-down" />
          {unseen > 0 && <b>{unseen > 99 ? "99+" : unseen}</b>}
        </button>
      )}
      </div>

      <Composer room={room} editing={editing} onDoneEdit={() => setEditing(null)} onStartEdit={setEditing} />
      {customize && <ChatCustomize room={room} onClose={() => setCustomize(false)} />}
      {remote && other && <RemoteMenu room={room} peer={other.id} onClose={() => setRemote(false)} />}
      {raffle && <RaffleCreate room={room} onClose={() => setRaffle(false)} />}
      {cinema && <CinemaModal room={room} onClose={() => setCinema(false)} />}
      {bond && other && <BondView other={other} onClose={() => setBond(false)} />}
      {sheet && <ActionSheet m={sheet} me={me} onClose={() => setSheet(null)} onEdit={setEditing} room={room} />}
    </div>
  );
}

/** ¿b continúa la tanda de a? (mismo autor, mismo día, < 5 min) */
function joins(a?: Message, b?: Message) {
  return !!a && !!b && a.author_id === b.author_id && a.bot === b.bot && b.ts - a.ts < 5 * 60_000 && !b.reply_to && new Date(a.ts).toDateString() === new Date(b.ts).toDateString();
}

/** Mensaje de solo 1–3 emojis (se muestra grande, sin burbuja). */
const EMOJI_ONLY = /^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|\u200d|\ufe0f|\u20e3|[#*0-9]\ufe0f?\u20e3|\s)+$/u;
function jumboEmoji(m: Message) {
  if (m.deleted || m.attachments.length || m.card || m.reply_to) return false;
  const t = (m.raw ?? stripTags(m.text)).trim();
  if (!t || t.length > 40 || !EMOJI_ONLY.test(t) || /^[\d#*\s]+$/.test(t)) return false;
  const seg = typeof Intl !== "undefined" && "Segmenter" in Intl ? [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(t.replace(/\s/g, ""))].length : t.length;
  return seg >= 1 && seg <= 3;
}

function readState(m: Message, room: Room, audience: string[]): "sent" | "some" | "all" {
  const n = audience.filter((u) => (room.reads[u] || 0) >= m.seq).length;
  if (audience.length && n === audience.length) return "all";
  return n > 0 ? "some" : "sent";
}

async function react(m: Message, emoji: string) {
  try {
    // el servidor devuelve el mensaje cifrado: descifrarlo antes de mostrarlo (si no, se veía el aviso "Actualiza SquadCore")
    const r = await api<Message>(`/api/rooms/${m.room_id}/messages/${m.id}/react`, { body: { emoji } });
    upsertMessage(await openMessage(r, getState().users));
    playSfx("react");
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

/** ⚡ Una fila solo se vuelve a dibujar si cambia algo que muestra (no con cada "escribiendo…",
 *  cambio de estado de un amigo o mensaje nuevo de otra fila). */
const sameUser = (a?: User, b?: User) => a === b || (!!a && !!b && a.display_name === b.display_name && a.avatar_url === b.avatar_url && a.handle === b.handle && a.clone_ghost === b.clone_ghost);
function rowEqual(a: RowProps, b: RowProps) {
  if (a.m !== b.m || a.rs !== b.rs || a.style !== b.style || a.grouped !== b.grouped || a.run !== b.run || a.fresh !== b.fresh || a.highlight !== b.highlight) return false;
  if (a.me.id !== b.me.id || a.me.role !== b.me.role || a.room.id !== b.room.id || a.room.kind !== b.room.kind || !sameUser(a.author, b.author)) return false;
  if (a.users !== b.users) {
    const ids = [...Object.values(a.m.reactions || {}).flat(), a.m.reply_to?.author_id].filter(Boolean) as string[];
    if (ids.some((u) => !sameUser(a.users[u], b.users[u]))) return false;
  }
  return a.audience.length === b.audience.length;
}
type RowProps = Parameters<typeof MessageRowInner>[0];
const MessageRow = memo(MessageRowInner, rowEqual);

function MessageRowInner(props: {
  m: Message;
  rs: ReturnType<typeof readState> | null;
  me: User;
  author?: User;
  users: Record<string, User>;
  room: Room;
  audience: string[];
  style: BubbleStyle;
  grouped: boolean;
  run: string;
  fresh: boolean;
  highlight: string;
  onEdit: (m: Message) => void;
  onSheet: (m: Message) => void;
}) {
  const { m, me, author, users, room, style, grouped } = props;
  const mine = m.author_id === me.id && !m.bot;
  const [dx, setDx] = useState(0);
  const gesture = useRef<{ x: number; y: number; t: number; timer?: number; moved: boolean; buzzed?: boolean; horiz?: boolean } | null>(null);
  const name = displayName(author) || "Usuario";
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
    // deslizar a la DERECHA o a la IZQUIERDA (tuyo o de otro) → responder, como en WhatsApp
    if (g.horiz === undefined && (Math.abs(ddx) > 10 || ddy > 10)) g.horiz = Math.abs(ddx) > ddy * 1.3;
    if (g.horiz && ddy < 40) {
      const v = Math.max(-90, Math.min(90, ddx));
      setDx(v);
      if (Math.abs(v) > 60 && !g.buzzed) {
        g.buzzed = true;
        navigator.vibrate?.(10);
      }
    }
  }
  function up() {
    const g = gesture.current;
    if (g) window.clearTimeout(g.timer);
    if (Math.abs(dx) > 60 && !m.deleted) setState({ replyTo: m });
    setDx(0);
    gesture.current = null;
  }

  const rs = props.rs;
  const quick = useApp((s) => s.prefs.chat?.[room.id]?.quick || "❤️");
  const ticks = rs && (
    <span className={`sc-ticks ml-0.5 text-[13px] ${rs === "all" ? "read" : "opacity-70"}`} title={rs === "all" ? "Leído" : rs === "some" ? "Leído por algunos" : "Enviado"}>
      <Icon name={rs === "sent" ? "check" : "check-all"} />
    </span>
  );

  const html = m.deleted ? "<i>mensaje eliminado</i>" : highlightHtml(m.text, props.highlight);
  const lock =
    m.sec === "e2ee" ? (
      <span className="sc-lock text-accent" title="E2EE Verificado: AES-256-GCM + firma Ed25519 del autor comprobada">
        <Icon name="lock" />
      </span>
    ) : m.sec === "plain" ? (
      <span title="Mensaje anterior al cifrado E2EE (en claro)"><Icon name="unlock" /></span>
    ) : null;

  const body = (
    <>
      {m.reply_to && !(m.bot && room.kind === "dm") && (
        <div className="mb-1 rounded border-l-4 bg-shade/15 px-2 py-1 text-xs" style={{ borderColor: hashColor(m.reply_to.author_id) }}>
          <div className="font-semibold" style={{ color: hashColor(m.reply_to.author_id) }}>
            {users[m.reply_to.author_id]?.display_name || "Usuario"}
          </div>
          <div className="truncate opacity-80">{m.reply_to.excerpt || <Icon name="attach" />}</div>
        </div>
      )}
      {m.attachments.map((a, i) => (
        <AttImg key={i} a={a} roomId={m.room_id} authorId={m.author_id} />
      ))}
      {(m.sec === "nokey" || m.sec === "bad") && ackedTrouble(m.room_id).has(m.id) ? (
        <i className="text-xs opacity-50"><Icon name="lock" className="sc-lead" /> Mensaje antiguo no disponible en este dispositivo</i>
      ) : (
        <>
          {m.sec === "nokey" && <i className="text-sm opacity-70"><Icon name="lock" className="sc-lead" /> Esperando la llave de este chat… (se comparte automáticamente cuando un miembro se conecte)</i>}
          {m.sec === "bad" && <i className="text-sm text-red-400"><Icon name="warning" className="sc-lead" /> Firma o cifrado inválidos: el mensaje fue descartado</i>}
        </>
      )}
      {m.card?.type === "reminder" && <ReminderCardView m={m} mine={m.author_id === me.id} />}
      {m.card?.type === "call" && <CallCardView c={m.card} room={room} meId={me.id} users={users} />}
      {m.card?.type === "raffle" && <RaffleCardView m={m} room={room} />}
      {m.card?.type === "raffle_result" && <RaffleResultView m={m} />}
      {m.lock && <LockedBubble m={m} />}
      {m.text && m.card?.type !== "call" && m.card?.type !== "raffle" && m.card?.type !== "raffle_result" && <span className="msg-html break-words whitespace-pre-wrap" dangerouslySetInnerHTML={clean(html)} />}
    </>
  );

  const meta = (
    <span className="sc-meta ml-2 inline-flex translate-y-0.5 items-center gap-1 float-right text-[10px] whitespace-nowrap opacity-60">
      {m.bot && (!author?.clone_ghost || (m.author_id === me.id && cloneSelfTag())) && (
        <span className="sc-bot-tag opacity-70" title="Respondido por su gemelo digital (Auto-Clon)">
          <Icon name="bot" />
        </span>
      )}
      {m.edited_at && !m.deleted && "editado"}
      {lock}
      <span className="sc-time">{fmtTime(m.ts)}</span>
      {ticks}
    </span>
  );

  const reactions = Object.entries(m.reactions).length > 0 && (
    <div className={`relative z-[2] -mt-1.5 flex flex-wrap gap-1 px-2 ${right ? "justify-end" : ""}`}>
      {Object.entries(m.reactions).map(([e, us]) => (
        <button key={e} onClick={() => react(m, e)} title={us.map((u) => users[u]?.display_name).join(", ")} className={`sc-react ${us.includes(me.id) ? "on" : ""}`}>
          {e} {us.length}
        </button>
      ))}
    </div>
  );

  const actions = !m.deleted && (
    <div className={`msg-actions absolute -top-4 z-20 hidden gap-0.5 rounded-md border border-line bg-panel px-1 py-0.5 shadow-lg group-hover:flex ${right ? "left-0 -translate-x-full" : "right-0 translate-x-1/3"}`}>
      {QUICK_EMOJIS.slice(0, 5).map((e) => (
        <button key={e} className="rounded px-1 hover:bg-panel2" onClick={() => react(m, e)}>
          {e}
        </button>
      ))}
      <button className="rounded px-1 hover:bg-panel2" title="Responder" onClick={() => setState({ replyTo: m })}>
        <Icon name="reply" />
      </button>
      {mine && !m.lock && (
        <button className="rounded px-1 hover:bg-panel2" title="Editar" onClick={() => props.onEdit(m)}>
          <Icon name="edit" />
        </button>
      )}
      {(m.author_id === me.id || me.role === "admin") && (
        <button className="rounded px-1 hover:bg-panel2" title="Eliminar" onClick={() => remove(m)}>
          <Icon name="trash" />
        </button>
      )}
    </div>
  );

  const gestureProps = {
    // doble toque = reacción rápida (la de "Personalizar chat")
    onDoubleClick: (e: React.MouseEvent) => {
      if (m.deleted || (e.target as HTMLElement).closest("button, a, img, video, input")) return;
      window.getSelection()?.removeAllRanges();
      void react(m, quick);
    },
    onPointerDown: down,
    onPointerMove: move,
    onPointerUp: up,
    onPointerCancel: up,
    onContextMenu: (e: React.MouseEvent) => {
      if (window.matchMedia("(pointer: coarse)").matches) e.preventDefault();
    },
    // pan-y: el scroll vertical sigue siendo del navegador y el deslizamiento horizontal es nuestro
    style: { transform: dx ? `translateX(${dx}px)` : undefined, transition: dx ? "none" : "transform .2s", touchAction: "pan-y" as const },
  };

  if (style === "terminal") {
    return (
      <div className={`sc-msg msg-row ${mine ? "me" : "other"} group relative px-1 py-0.5 font-mono text-[13px]`} data-mine={mine} data-author={author?.handle} data-bot={m.bot} {...gestureProps}>
        {actions}
        <span className="sc-time opacity-50">[{fmtTime(m.ts)}]</span>{" "}
        <span style={{ color: hashColor(m.author_id) }}>
          &lt;{m.bot ? "🤖" : ""}
          {author?.handle || "user"}&gt;
        </span>{" "}
        <span className="bubble-terminal">{body}</span>
        {m.edited_at && !m.deleted && <span className="opacity-50"> (editado)</span>}
        {lock}
        {ticks}
        {reactions}
      </div>
    );
  }

  if (style === "discord") {
    return (
      <div className={`sc-msg msg-row ${mine ? "me" : "other"} group relative flex gap-3 rounded px-2 hover:bg-shade/10 ${grouped ? "py-0.5" : "mt-3 py-1"}`} data-mine={mine} data-author={author?.handle} data-bot={m.bot} {...gestureProps}>
        {actions}
        <div className="w-10 shrink-0">
          {!grouped && (
            <button onClick={(e) => author && openUserMenu(author.id, e)}>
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
              {m.bot && (!author?.clone_ghost || (m.author_id === me.id && cloneSelfTag())) && (
                <span className="sc-bot-tag text-[10px] opacity-70" title="Respondido por su gemelo digital (Auto-Clon)">
                  🤖
                </span>
              )}
              <span className="sc-time text-[11px] text-mute">
                {fmtDay(m.ts)} {fmtTime(m.ts)}
              </span>
              {lock}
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
  const jumbo = jumboEmoji(m);
  const avatarCol = !mine && room.kind === "group";
  return (
    <div
      className={`sc-msg sc-row msg-row ${mine ? "me" : "other"} ${props.fresh ? "sc-new" : ""} group flex items-end gap-2 ${right ? "justify-end" : "justify-start"} ${grouped ? "mt-0.5" : "mt-2.5"}`}
      data-mine={mine}
      data-author={author?.handle}
      data-bot={m.bot}
    >
      {avatarCol && (
        <div className="w-6 shrink-0">
          {!props.run || props.run === "run-end" ? (
            <button onClick={(e) => author && openUserMenu(author.id, e)} title={name}>
              <Avatar user={author} size={24} />
            </button>
          ) : null}
        </div>
      )}
      <div className={`relative max-w-[85%] md:max-w-[65%]`} {...gestureProps}>
        {actions}
        <div
          className={`msg-bubble ${style === "capsule" ? "bubble-capsule" : "bubble-whatsapp"} ${mine ? "mine bg-mine" : "theirs bg-theirs"} ${!grouped ? "tail" : ""} ${props.run} ${jumbo ? "jumbo" : ""}`}
        >
          {showName && (
            <button className="mb-0.5 block text-xs font-semibold" style={{ color: hashColor(m.author_id) }} onClick={(e) => author && openUserMenu(author.id, e)}>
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

function fmtDuration(ms: number) {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h} h ${m} min` : `${m} min ${s % 60} s`;
}

/** 📞 Registro de llamada en el chat (como WhatsApp / Discord). */
function CallCardView({ c, room, meId, users }: { c: CallCard; room: Room; meId: string; users: Record<string, User> }) {
  const mineCall = c.by === meId;
  const bad = c.missed && !mineCall;
  const title = c.missed
    ? c.declined
      ? mineCall
        ? "Llamada rechazada"
        : "Rechazaste la llamada"
      : mineCall
        ? "Sin respuesta"
        : "Llamada perdida"
    : c.video
      ? "Videollamada"
      : "Llamada de voz";
  const who = room.kind === "group" && !c.missed ? c.participants.map((u) => (u === meId ? "tú" : users[u]?.display_name?.split(" ")[0] || "…")).join(", ") : "";
  return (
    <div className="sc-call-card flex min-w-52 items-center gap-3 py-0.5">
      <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-lg ${bad ? "bg-red-500/20 text-red-400" : "bg-shade/20"}`}>
        <Icon name={c.missed ? (mineCall ? "call" : "incoming") : c.video ? "video" : "call"} />
      </span>
      <span className="min-w-0 flex-1">
        <span className={`block font-semibold ${bad ? "text-red-400" : ""}`}>{title}</span>
        <span className="block text-xs opacity-70">
          {c.missed ? fmtTime(c.started) : fmtDuration(c.duration_ms)}
          {who && ` · ${who}`}
          {c.recorded && " · 🔴 grabada"}
        </span>
      </span>
      {room.kind !== "self" && (
        <button className="pill-btn shrink-0" title={c.video ? "Volver a videollamar" : "Volver a llamar"} onClick={() => void joinVoice(room.id, { video: c.video })}>
          <Icon name={c.video ? "video" : "call"} />
        </button>
      )}
    </div>
  );
}

function ReminderCardView({ m, mine }: { m: Message; mine: boolean }) {
  const c = m.card as ReminderCard;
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
    <div className="mb-1 rounded-lg border border-line bg-shade/15 p-2">
      <div className="text-xs text-mute">
        <Icon name="alarm" className="sc-lead" /> Recordatorio · aviso {c.alert}/{c.of} · {new Date(c.due_at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}
      </div>
      <div className={`font-semibold ${done ? "line-through opacity-60" : ""}`}>{c.title}</div>
      {c.notes && <div className="text-sm opacity-80">{c.notes}</div>}
      {mine && rem && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          <button className="sc-btn btn btn-accent px-2 py-1 text-xs" onClick={() => act("complete")}>
            {done ? withIcon("↺ Reabrir") : <><Icon name="check" className="sc-lead" /> Completado</>}
          </button>
          {!done && (
            <>
              <button className="sc-btn btn btn-ghost px-2 py-1 text-xs" onClick={() => act("snooze", { minutes: 10 })}>
                <Icon name="alarm" className="sc-lead" /> 10 min
              </button>
              <button className="sc-btn btn btn-ghost px-2 py-1 text-xs" onClick={() => act("snooze", { minutes: 60 })}>
                <Icon name="alarm" className="sc-lead" /> 1 h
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
    <div className="sc-modal fixed inset-0 z-40 flex items-end bg-backdrop/50" onClick={onClose}>
      <div className="safe-bottom pop w-full rounded-t-2xl bg-panel p-3" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex justify-around text-2xl">
          {QUICK_EMOJIS.map((e) => (
            <button key={e} onClick={() => (react(m, e), onClose())}>
              {e}
            </button>
          ))}
        </div>
        <div className="grid gap-1">
          <button className="sc-btn btn btn-ghost justify-start" onClick={() => (setState({ replyTo: m }), onClose())}>
            <Icon name="reply" className="sc-lead" /> Responder
          </button>
          <button className="sc-btn btn btn-ghost justify-start" onClick={() => (navigator.clipboard?.writeText(m.raw ?? stripTags(m.text)), toast("Copiado"), onClose())}>
            ⧉ Copiar texto
          </button>
          {m.author_id === me.id && !m.bot && !m.lock && (
            <button className="sc-btn btn btn-ghost justify-start" onClick={() => (onEdit(m), onClose())}>
              <Icon name="edit" className="sc-lead" /> Editar
            </button>
          )}
          {(m.author_id === me.id || me.role === "admin") && (
            <button className="sc-btn btn btn-ghost justify-start text-red-400" onClick={() => (remove(m), onClose())}>
              <Icon name="trash" className="sc-lead" /> Eliminar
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
  const [locked, setLocked] = useState(false);
  const [lockSetup, setLockSetup] = useState(false);
  const ta = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const lastTyping = useRef(0);
  const draftKey = `sc_draft_${room.id}`;

  useEffect(() => {
    setText(sessionStorage.getItem(draftKey) || "");
  }, [draftKey]);
  useEffect(() => {
    if (editing) {
      setText(editing.raw ?? stripTags(editing.text));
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

  async function send(files: File[] = []) {
    const t = text.trim();
    if (!t && files.length === 0) return;
    setBusy(true);
    try {
      if (editing) {
        await editChat(editing, t);
        onDoneEdit();
      } else {
        // se cifra en este dispositivo (texto, adjuntos y cita) antes de salir
        let body = t;
        if (locked && t) {
          // 🔐 doble capa: con las llaves de clave de cada uno + el E2EE normal del chat
          const { wire, missing } = await sealLocked(t, room.members.filter((u) => u !== getState().me?.id));
          if (missing.length && room.kind === "dm") throw new Error(`${users[missing[0]!]?.display_name || "Esa persona"} aún no creó su clave de mensajes secretos: pídele que la cree en Ajustes → Mensajes con clave.`);
          if (missing.length) toast(`🔐 ${missing.length} persona(s) sin clave no podrán abrirlo`);
          body = wire;
        }
        await sendChat(room.id, body, getState().replyTo, files);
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
    const all = Array.from(files);
    const list = all.filter((f) => f.type.startsWith("image/") || /\.(heic|heif|avif|jpe?g|png|gif|webp|bmp)$/i.test(f.name)).slice(0, 6);
    if (list.length < all.length) toast("Solo se pueden enviar imágenes y GIF");
    if (!list.length) return;
    try {
      await send(list);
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
    <Banner icon="edit" label="Editando mensaje" text={editing.raw ?? stripTags(editing.text)} onClose={() => (onDoneEdit(), setText(""))} />
  ) : replyTo ? (
    <Banner icon="reply" label={`Respondiendo a ${users[replyTo.author_id]?.display_name || ""}`} text={(replyTo.raw ?? stripTags(replyTo.text)) || "📎 adjunto"} onClose={() => setState({ replyTo: null })} />
  ) : null;

  return (
    <div className="composer safe-bottom border-t border-line bg-panel">
      {banner}
      {emoji && (
        <div className="emoji-tray pop border-b border-line">
          {["😀", "😂", "🥹", "😍", "😎", "🤔", "😴", "😭", "😡", "🤯", "🥳", "👍", "👎", "🙏", "👏", "💪", "🔥", "✨", "💀", "❤️", "💔", "🎮", "🎧", "🎸", "🍕", "🍻", "⚽", "🚀", "✅", "❌"].map((e) => (
            <button key={e} onClick={() => onChange(text + e)}>
              {e}
            </button>
          ))}
        </div>
      )}
      <div className="flex items-end gap-2 px-2 py-2 md:px-4">
        <div className="composer-pill">
        <button className={`pill-btn ${emoji ? "on" : ""}`} onClick={() => setEmoji(!emoji)} title="Emojis">
          <Icon name="emoji" />
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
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
          placeholder={locked ? "🔐 Mensaje con clave…" : room.kind === "self" ? "Escribe una nota…" : "Mensaje"}
          title="**negrita**, _cursiva_, `código`"
          className="composer-input"
        />
        {!editing && (
          <button
            className={`pill-btn ${locked ? "bg-accent/25 text-accent" : ""}`}
            onClick={() => (hasLockKey() ? setLocked(!locked) : setLockSetup(true))}
            title={locked ? "Mensaje con clave: activado" : "Enviar como mensaje con clave 🔐"}
            disabled={busy}
          >
            <Icon name={locked ? "lock" : "key"} />
          </button>
        )}
        {lockSetup && <LockSetupModal onClose={() => setLockSetup(false)} onDone={() => (setLockSetup(false), setLocked(true))} />}
        <button className="pill-btn" onClick={() => fileRef.current?.click()} title="Adjuntar GIF/imagen" disabled={busy}>
          <Icon name="attach" />
        </button>
        <button className="pill-btn md:hidden" onClick={() => cameraRef.current?.click()} title="Tomar foto" disabled={busy}>
          <Icon name="camera" />
        </button>
        </div>
        <input
          ref={cameraRef}
          type="file"
          accept="image/*"
          capture="environment"
          hidden
          onChange={(e) => {
            if (e.target.files) sendFiles(e.target.files);
            e.target.value = "";
          }}
        />
        <button className="send-orb" onClick={() => send()} disabled={busy || !text.trim()} title="Enviar">
          <Icon name="send" />
        </button>
      </div>
    </div>
  );
}

function Banner({ icon, label, text, onClose }: { icon: IconName; label: string; text: string; onClose: () => void }) {
  return (
    <div className="flex items-center gap-2 border-b border-line px-3 py-2">
      <div className="min-w-0 flex-1 border-l-4 border-accent pl-2">
        <div className="flex items-center gap-1 text-xs font-semibold text-accent">
          <Icon name={icon} />
          {label}
        </div>
        <div className="truncate text-xs text-mute">{text}</div>
      </div>
      <button onClick={onClose} className="px-2 text-mute">
        <Icon name="close" />
      </button>
    </div>
  );
}

/** Imagen adjunta: las E2EE se descargan cifradas, se descifran aquí y se validan sus magic bytes. */
function AttImg({ a, roomId, authorId }: { a: Attachment; roomId: string; authorId: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [status, setStatus] = useState<string>("");
  const [pct, setPct] = useState<number | null>(null);
  const [tries, setTries] = useState(0);
  const [nat, setNat] = useState<{ w: number; h: number } | null>(null);
  const [view, setView] = useState(false);
  const authorOnline = useApp((s) => !!s.users[authorId]?.online || s.me?.id === authorId);
  useEffect(() => {
    let alive = true;
    setErr(null);
    attachmentSrc(a, roomId, authorOnline, (s, p) => {
      if (!alive) return;
      setStatus(s);
      setPct(p ?? null);
    })
      .then((u) => alive && setSrc(u))
      .catch((e) => alive && setErr(String(e?.message || e)));
    return () => {
      alive = false;
    };
  }, [a, roomId, tries, authorOnline]);
  // archivo solo-P2P sin nadie conectado que lo tenga: reintentar solo
  useEffect(() => {
    if (err !== "no-peers" && err !== "p2p-failed") return;
    const t = window.setTimeout(() => setTries((n) => n + 1), 15_000);
    return () => window.clearTimeout(t);
  }, [err]);
  if (err === "no-peers" || err === "p2p-failed")
    return a.enc?.t ? (
      <button className="msg-image relative mb-1 block overflow-hidden rounded-md bg-shade/20 text-left" style={imgBox(a.width, a.height)} onClick={() => setTries((n) => n + 1)}>
        <img src={a.enc.t} alt="" aria-hidden className="absolute inset-0 h-full w-full scale-110 object-cover blur-md" />
        <span className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-shade/45 p-3 text-center text-[11px] text-onmedia">
          <Icon name="cloud" />
          {err === "p2p-failed" ? "No se pudo conectar directo con quien la tiene" : "Llegará cuando quien la envió esté conectado"}
          <span className="opacity-70">se reintenta sola · toca para reintentar ya</span>
        </span>
      </button>
    ) : (
      <button className="mb-1 flex items-center gap-2 rounded-md bg-shade/15 px-3 py-2 text-left text-xs" onClick={() => setTries((n) => n + 1)}>
        <Icon name="cloud" />
        <span>
          Archivo P2P: llegará cuando un dispositivo que lo tiene esté conectado
          <span className="block opacity-60">toca para reintentar</span>
        </span>
      </button>
    );
  if (err) return <div className="mb-1 text-xs text-red-400"><Icon name="warning" className="sc-lead" /> No se pudo descifrar la imagen</div>;
  const box = imgBox(nat?.w || a.width, nat?.h || a.height);
  if (!src)
    return (
      <div className="msg-image msg-image-loading relative mb-1 overflow-hidden rounded-md bg-shade/20" style={box}>
        {a.enc?.t && <img src={a.enc.t} alt="" aria-hidden className="absolute inset-0 h-full w-full scale-110 object-cover blur-md" />}
        <div className="absolute inset-0 animate-pulse bg-shade/20" />
        <div className="absolute inset-x-0 bottom-0 flex items-center gap-1.5 bg-gradient-to-t from-shade/60 to-transparent px-2 pt-4 pb-1.5 text-[10px] text-onmedia">
          <span className="truncate">
            {status === "buscando" ? "P2P · buscando…" : status === "conectando" ? "P2P · conectando…" : status === "recibiendo" ? `P2P · ${Math.round((pct ?? 0) * 100)}%` : status === "respaldo" ? "📬 buzón cifrado" : ""}
          </span>
        </div>
        {status === "recibiendo" && pct != null && (
          <div className="absolute inset-x-0 bottom-0 h-0.5 bg-hilite/20">
            <div className="h-full bg-[var(--accent,#00a884)] transition-[width] duration-150" style={{ width: `${Math.round(pct * 100)}%` }} />
          </div>
        )}
      </div>
    );
  return (
    <>
      <button type="button" className="msg-image mb-1 block overflow-hidden rounded-md bg-shade/10" style={box} onClick={() => setView(true)} title="Ver imagen">
        <img
          src={src}
          alt=""
          loading="lazy"
          draggable={false}
          className="h-full w-full object-cover"
          onLoad={(e) => !nat && setNat({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
        />
      </button>
      {view && <ImageViewer src={src} onClose={() => setView(false)} />}
    </>
  );
}

/**
 * Caja de la imagen en el chat, 100% CSS (se adapta a teléfono, PC y al girar la pantalla):
 * ancho ≤ min(340px, 72vw) y alto ≤ min(380px, 55vh), respetando la proporción. Las proporciones
 * extremas (panorámicas o muy verticales) se recortan aquí y se ven completas en el visor.
 * Personalizable desde el Custom CSS con --sc-img-max-w / --sc-img-max-h.
 */
function imgBox(w?: number | null, h?: number | null): React.CSSProperties {
  const r = w && h ? Math.min(2.2, Math.max(0.56, w / h)) : 4 / 3;
  const maxW = "var(--sc-img-max-w, min(340px, 72vw))";
  const maxH = "var(--sc-img-max-h, min(380px, 55vh))";
  // ancho no porcentual: así la burbuja se ajusta a la imagen (un % la estiraría a su máximo)
  return { aspectRatio: String(r), width: `min(${maxW}, calc(${maxH} * ${r.toFixed(4)}))`, maxWidth: "100%" };
}

/** Visor a pantalla completa: doble toque/clic = zoom y arrastrar, descargar, cerrar con ✕/Esc/tocar fuera. */
function ImageViewer({ src, onClose }: { src: string; onClose: () => void }) {
  const [zoom, setZoom] = useState(false);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="image-viewer fixed inset-0 z-[80] flex flex-col bg-backdrop/95" onClick={onClose}>
      <div className="safe-top flex items-center justify-end gap-2 p-2" onClick={(e) => e.stopPropagation()}>
        <a href={src} download={`squadcore-${Date.now()}`} className="sc-btn btn btn-ghost text-onmedia" title="Descargar">
          <Icon name="download" />
        </a>
        <button className="sc-btn btn btn-ghost text-onmedia" onClick={() => setZoom(!zoom)} title={zoom ? "Ajustar a la pantalla" : "Tamaño real"}>
          <Icon name={zoom ? "close" : "search"} className={zoom ? "hidden" : ""} />
          {zoom ? "Ajustar" : ""}
        </button>
        <button className="sc-btn btn btn-ghost text-onmedia" onClick={onClose} title="Cerrar">
          <Icon name="close" />
        </button>
      </div>
      <div className={`min-h-0 flex-1 ${zoom ? "overflow-auto" : "flex items-center justify-center overflow-hidden p-2"}`} onClick={(e) => e.target === e.currentTarget && onClose()}>
        <img
          src={src}
          alt=""
          draggable={false}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={() => setZoom(!zoom)}
          className={zoom ? "max-w-none cursor-zoom-out" : "max-h-full max-w-full cursor-zoom-in object-contain"}
        />
      </div>
    </div>
  );
}

// ---- avisos de cifrado ya vistos (por dispositivo) ----
const ACK_KEY = "sc_ack_trouble";
function ackedTrouble(roomId: string): Set<string> {
  try {
    return new Set((JSON.parse(localStorage.getItem(ACK_KEY) || "{}") as Record<string, string[]>)[roomId] || []);
  } catch {
    return new Set();
  }
}
function saveAckedTrouble(roomId: string, ids: string[]) {
  try {
    const all = JSON.parse(localStorage.getItem(ACK_KEY) || "{}") as Record<string, string[]>;
    all[roomId] = [...new Set([...(all[roomId] || []), ...ids])].slice(-500);
    localStorage.setItem(ACK_KEY, JSON.stringify(all));
  } catch {
    /* sin almacenamiento */
  }
}
const KEYALERT_KEY = "sc_keyalert_dismissed";
function isKeyAlertDismissed(uid: string, fp: string) {
  try {
    return (JSON.parse(localStorage.getItem(KEYALERT_KEY) || "{}") as Record<string, string>)[uid] === fp;
  } catch {
    return false;
  }
}
function dismissKeyAlert(uid: string, fp: string) {
  try {
    const all = JSON.parse(localStorage.getItem(KEYALERT_KEY) || "{}") as Record<string, string>;
    all[uid] = fp;
    localStorage.setItem(KEYALERT_KEY, JSON.stringify(all));
  } catch {
    /* sin almacenamiento */
  }
}

/** 🎬 Animación de entrada del chat (al abrirlo; "Probar" la repite con el evento sc-enter-replay). */
function useChatEnter(roomId: string) {
  const t = useApp((s) => transitionFor(s.prefs, roomId));
  const ref = useRef<HTMLDivElement>(null);
  const tRef = useRef(t);
  tRef.current = t;
  // 🎞️ GIF en pantalla: se lanza al abrir el chat (una vez por chat: Chat se monta con key = room.id)
  useEffect(() => {
    if (tRef.current?.kind === "gif") playEnterGif(tRef.current);
  }, []);
  useEffect(() => {
    const replay = () => {
      if (tRef.current?.kind === "gif") return void playEnterGif(tRef.current);
      const el = ref.current;
      if (!el) return;
      el.classList.remove("sc-enter");
      void el.offsetWidth; // reinicia la animación
      el.classList.add("sc-enter");
    };
    window.addEventListener("sc-enter-replay", replay);
    return () => window.removeEventListener("sc-enter-replay", replay);
  }, []);
  return useMemo(() => {
    if (!t || t.kind === "gif" || reducedMotion()) return { ref, className: "", style: undefined, css: "" };
    let css = "";
    let name = "";
    if (t.kind === "custom") {
      try {
        const body = sanitizeKeyframes(t.custom || "");
        name = kfName(body);
        css = `@keyframes ${name} { ${body} }`;
      } catch {
        return { ref, className: "", style: undefined, css: "" };
      }
    }
    const style = { "--sc-enter-ms": `${safeMs(t.ms)}ms`, "--sc-enter-ease": safeEasing(t.easing), ...(name ? { "--sc-enter-name": name } : {}) } as React.CSSProperties;
    return { ref, className: `sc-enter sc-enter-${t.kind}`, style, css };
  }, [t]);
}

/** Agrupa los mensajes por día local → [{ key: "YYYY-MM-DD", ts, idx: índices en la lista }]. */
function byDay(list: Message[]): { key: string; ts: number; idx: number[] }[] {
  const out: { key: string; ts: number; idx: number[] }[] = [];
  list.forEach((m, i) => {
    const d = new Date(m.ts);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const last = out[out.length - 1];
    if (last && last.key === key) last.idx.push(i);
    else out.push({ key, ts: m.ts, idx: [i] });
  });
  return out;
}
