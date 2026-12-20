// 👤 Tocar a un usuario → 3 acciones claras: Ver foto de perfil · Ver perfil (tarjeta "Muro 2") · Ver muro.
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { api, mediaUrl } from "../lib/api";
import { errMsg, openDm, openWall, toast, useApp } from "../lib/store";
import { activityLine, presenceColor, presenceLabel, sinceText } from "../lib/presence";
import { linkifyText } from "../lib/linkify";
import { NEUTRAL, isDarkBase, normalizeBg } from "../lib/wall-bg";
import { hashColor, initials } from "../lib/util";
import type { User, Wall, WallItem, WallProfile } from "../lib/types";
import { Avatar } from "./Avatar";
import { Icon } from "./Icon";
import { openProfileEditor } from "./ProfileEditor";
import { WallSongCard } from "./WallSong";
import { BgLayers, Item, type WallData } from "./Wall";

// ---------- estado global mínimo (sin tocar el store principal) ----------
type Layer = { menu: { id: string; x: number; y: number } | null; photo: string | null; profile: string | null };
let layer: Layer = { menu: null, photo: null, profile: null };
const subs = new Set<() => void>();
const set = (p: Partial<Layer>) => {
  layer = { ...layer, ...p };
  subs.forEach((f) => f());
};
const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f));

/** Abre el menú de 3 acciones junto al punto tocado. */
export function openUserMenu(id: string, e?: { clientX: number; clientY: number; stopPropagation?: () => void }) {
  e?.stopPropagation?.();
  // avisa a otros popovers (medallas…) para que se cierren: nunca dos menús encimados
  window.dispatchEvent(new Event("sc-user-menu-open"));
  set({ menu: { id, x: e?.clientX ?? window.innerWidth / 2, y: e?.clientY ?? window.innerHeight / 3 } });
}
export const openPhoto = (id: string) => set({ menu: null, photo: id });
/** Cierra el menú de 3 opciones (p. ej. al abrir las medallas: nunca los dos a la vez). */
export const closeUserMenu = () => layer.menu && set({ menu: null });
export const openProfile = (id: string) => set({ menu: null, profile: id });

export function UserLayer() {
  const l = useSyncExternalStore(subscribe, () => layer);
  return (
    <>
      {l.menu && <UserMenu {...l.menu} />}
      {l.photo && <PhotoLightbox id={l.photo} />}
      {l.profile && <ProfileCard id={l.profile} />}
    </>
  );
}

function UserMenu({ id, x, y }: { id: string; x: number; y: number }) {
  const u = useApp((s) => s.users[id] || (s.me?.id === id ? s.me : undefined));
  const me = useApp((s) => s.me);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({ left: Math.max(8, Math.min(x, window.innerWidth - r.width - 8)), top: Math.max(8, Math.min(y, window.innerHeight - r.height - 8)) });
  }, [x, y]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && set({ menu: null });
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);
  const close = () => set({ menu: null });
  const go = (f: () => void) => () => (close(), f());
  return (
    <div className="fixed inset-0 z-[55]" onClick={close} onContextMenu={(e) => (e.preventDefault(), close())}>
      <div ref={ref} className="sc-menu sc-user-menu pop sc-menu sc-card card absolute w-60 overflow-hidden p-1 shadow-2xl" style={pos} onClick={(e) => e.stopPropagation()} role="menu">
        <div className="flex items-center gap-2 px-2 py-2">
          <Avatar user={u} size={32} dot />
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold">{u?.display_name || "Usuario"}</div>
            <div className="truncate text-[11px] text-mute">@{u?.handle}</div>
          </div>
        </div>
        <div className="my-1 h-px bg-line" />
        {me?.id === id ? (
          <>
            <MenuItem icon="image" label="Ver mi foto de perfil" run={go(() => openPhoto(id))} />
            <MenuItem icon="user" label="Ver mi perfil como los demás" run={go(() => openProfile(id))} />
            <MenuItem icon="wall" label="Ver mi muro" run={go(() => openWall(id))} />
            <div className="my-1 h-px bg-line" />
            <MenuItem icon="edit" label="Editar mi perfil" run={go(openProfileEditor)} />
            <MenuItem icon="sparkles" label="Cambiar estado" run={go(() => window.dispatchEvent(new Event("sc-open-status")))} />
          </>
        ) : (
          <>
            <MenuItem icon="image" label="Ver foto de perfil" run={go(() => openPhoto(id))} />
            <MenuItem icon="user" label="Ver perfil" run={go(() => openProfile(id))} />
            <MenuItem icon="wall" label="Ver muro" run={go(() => openWall(id))} />
          </>
        )}
        {me && me.id !== id && (
          <>
            <div className="my-1 h-px bg-line" />
            <MenuItem icon="chat" label="Enviar mensaje" run={go(() => void openDm(id))} />
          </>
        )}
      </div>
    </div>
  );
}

function MenuItem({ icon, label, run }: { icon: Parameters<typeof Icon>[0]["name"]; label: string; run: () => void }) {
  return (
    <button role="menuitem" className="sc-menu-item flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-left text-sm hover:bg-panel2" onClick={run}>
      <Icon name={icon} /> {label}
    </button>
  );
}

function PhotoLightbox({ id }: { id: string }) {
  const u = useApp((s) => s.users[id] || (s.me?.id === id ? s.me : undefined));
  const close = () => set({ photo: null });
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);
  return (
    <div className="sc-lightbox fixed inset-0 z-[60] flex flex-col items-center justify-center bg-backdrop/90 p-4" onClick={close}>
      <button className="absolute top-3 right-3 rounded-full bg-hilite/10 p-2 text-onmedia hover:bg-hilite/20" onClick={close} aria-label="Cerrar">
        <Icon name="close" />
      </button>
      {u?.avatar_url ? (
        <img src={mediaUrl(u.avatar_url)} alt={u.display_name} className="max-h-[82vh] max-w-full rounded-2xl object-contain shadow-2xl" onClick={(e) => e.stopPropagation()} />
      ) : (
        <div className="flex h-72 w-72 items-center justify-center rounded-full text-8xl font-bold text-onmedia" style={{ background: hashColor(id) }}>
          {initials(u?.display_name || "?")}
        </div>
      )}
      <div className="mt-3 text-sm text-onmedia/80">{u?.display_name}</div>
    </div>
  );
}

const BANNER_W = 1000;

/** Banner "Muro 2": fondo por capas + mini-lienzo (mismos elementos y ajustes que el muro). */
export function ProfileBanner(props: {
  owner: User;
  profile: WallProfile | null;
  edit?: boolean;
  selected?: string | null;
  onSelect?: (id: string | null) => void;
  patchItem?: (id: string, p: Partial<WallItem>) => void;
  className?: string;
}) {
  const { owner, profile, edit } = props;
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.4);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setScale(el.clientWidth / BANNER_W));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const h = profile?.banner_h || 220;
  const bg = normalizeBg(profile?.banner || undefined);
  const hasBanner = !!profile?.banner || !!profile?.banner_items?.length;
  const dark = isDarkBase(bg);
  const items = profile?.banner_items || [];
  const fakeWall: Wall = { user_id: owner.id, background: bg, items, visits: 0, song: "", top_friends: [], updated_at: 0 };
  const data: WallData = { wall: fakeWall, owner, guestbook: [], top_friends: [] };
  return (
    <div
      ref={box}
      className={`sc-profile-banner relative w-full overflow-hidden rounded-xl ${props.className || ""}`}
      style={{ height: h * scale, ["--wall-ink" as string]: dark ? "#e8e8ea" : "#1b1c1f" }}
    >
      {!hasBanner && !edit ? (
        <div className="absolute inset-0" style={{ background: `linear-gradient(135deg, ${profile?.accent || "var(--sc-accent)"}, var(--sc-accent2))`, opacity: 0.55 }} />
      ) : (
        <div
          className={`sc-wall ${dark ? "wall-dark" : "wall-light"} ${bg.image ? "wall-has-image" : ""} absolute top-0 left-0 overflow-hidden`}
          style={{ width: BANNER_W, height: h, transform: `scale(${scale})`, transformOrigin: "0 0" }}
          onPointerDown={(e) => edit && e.target === e.currentTarget && props.onSelect?.(null)}
        >
          <div className="absolute inset-0" style={{ opacity: profile?.banner_opacity ?? 1 }}>
            <BgLayers bg={profile?.banner ? bg : { ...NEUTRAL }} dark={dark} />
          </div>
          {edit && <div aria-hidden className="wall-guides pointer-events-none absolute inset-0" />}
          {[...items]
            .sort((a, b) => a.z - b.z)
            .map((it) => (
              <Item
                key={it.id}
                it={it}
                scale={scale}
                snap={false}
                edit={!!edit}
                selected={props.selected === it.id}
                onSelect={() => props.onSelect?.(it.id)}
                patch={(p) => props.patchItem?.(it.id, p)}
                data={data}
                wall={fakeWall}
                refresh={() => {}}
              />
            ))}
        </div>
      )}
    </div>
  );
}

export function fmtHours(ms: number) {
  const m = Math.round(ms / 60000);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return h >= 100 ? `${h} h` : `${h} h ${m % 60} min`;
}

function ProfileCard({ id }: { id: string }) {
  const meId = useApp((s) => s.me?.id);
  const raw = useApp((s) => s.users[id] || (s.me?.id === id ? s.me : undefined));
  const self = meId === id;
  // 👁 tu propio perfil se ve como lo ven los demás: en «invisible» apareces desconectado y sin actividad
  const live = self && raw?.presence?.kind === "invisible" ? { ...raw, online: false, activity: undefined, presence: undefined } : raw;
  const [data, setData] = useState<{ owner: User; profile: WallProfile; visits: number } | null>(null);
  const close = () => set({ profile: null });
  useEffect(() => {
    api<{ owner: User; profile: WallProfile; visits: number }>(`/api/walls/${id}/profile`)
      .then(setData)
      .catch((e) => {
        toast(errMsg(e));
        close();
      });
    const k = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [id]);
  const u = live || data?.owner;
  const accent = data?.profile.accent || "var(--sc-accent)";
  const games = [...(data?.profile.games || [])].sort((a, b) => b.ms - a.ms).slice(0, 8);
  const playing = u?.online && u.activity?.kind === "game" ? u.activity : null;
  return (
    <div className="sc-modal fixed inset-0 z-[56] flex items-center justify-center bg-backdrop/50 p-3" onClick={close}>
      <div className="sc-profile-card pop sc-card card scroll-thin max-h-[92vh] w-full max-w-lg overflow-y-auto shadow-2xl" onClick={(e) => e.stopPropagation()} style={{ ["--sc-profile-accent" as string]: accent }}>
        {!u ? (
          <div className="p-6 text-center text-sm text-mute">Cargando…</div>
        ) : (
          <>
            {self && (
              <div className="sc-profile-preview flex items-center gap-2 border-b border-line bg-panel2 px-3 py-2 text-xs">
                <span className="flex-1">👁 Vista previa: así ven tu perfil los demás</span>
                <button className="sc-btn btn btn-ghost px-2 py-0.5 text-xs" onClick={() => (close(), openProfileEditor())}>
                  <Icon name="edit" className="sc-lead" /> Editar
                </button>
              </div>
            )}
            <div className="relative">
              <ProfileBanner owner={u} profile={data?.profile || null} className="rounded-b-none" />
              <button className="absolute top-2 right-2 rounded-full bg-shade/40 p-1.5 text-onmedia hover:bg-shade/60" onClick={close} aria-label="Cerrar">
                <Icon name="close" />
              </button>
            </div>
            <div className="px-4 pb-4">
              <div className="-mt-10 flex items-end gap-3">
                <button className="rounded-full p-1" style={{ background: "var(--sc-panel)" }} onClick={() => openPhoto(u.id)} title="Ver foto de perfil">
                  <Avatar user={u} size={84} dot />
                </button>
                <div className="flex flex-wrap gap-1 pb-1">
                  {u.role === "admin" && <span className="sc-badge rounded-full px-2 py-0.5 text-[11px] font-semibold" style={{ background: "color-mix(in oklab, var(--sc-profile-accent) 25%, transparent)", color: "var(--sc-fg)" }}>👑 Admin</span>}
                  <span className="sc-badge rounded-full border border-line px-2 py-0.5 font-mono text-[11px]">{u.friend_code}</span>
                </div>
              </div>
              <div className="mt-2 text-xl font-semibold tracking-tight">{u.display_name}</div>
              <div className="text-xs text-mute">@{u.handle}</div>
              <div className="mt-1 flex items-center gap-1.5 text-xs">
                <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: presenceColor(!!u.online, u.presence) }} />
                {u.online ? presenceLabel(true, u.presence) || "En línea" : "Desconectado"}
                {u.presence?.text && <span className="text-mute">· {u.presence.text}</span>}
              </div>
              {u.online && u.activity && (
                <div className="mt-2 rounded-lg border border-line p-2 text-sm" style={{ borderColor: "color-mix(in oklab, var(--sc-profile-accent) 40%, var(--sc-line))" }}>
                  {activityLine(u.activity)}
                </div>
              )}
              {u.mood && <div className="mt-2 text-sm">✨ {u.mood}</div>}
              {u.bio && <div className="mt-2 text-sm break-words whitespace-pre-wrap text-mute">{linkifyText(u.bio)}</div>}
              {data?.profile.song && (
                <div className="mt-3">
                  <WallSongCard song={data.profile.song} />
                </div>
              )}
              {games.length > 0 && (
                <div className="mt-3">
                  <div className="mb-1 text-xs font-semibold tracking-wide text-mute uppercase">🎮 Horas jugadas</div>
                  <div className="space-y-1">
                    {games.map((g) => (
                      <div key={g.name} className="flex items-center gap-2 rounded-lg bg-panel2/60 px-2 py-1.5 text-sm">
                        <GameIcon icon={g.icon} />
                        <span className="min-w-0 flex-1 truncate">{g.name}</span>
                        {playing && playing.name.toLowerCase() === g.name.toLowerCase() && <span className="text-[11px] text-accent">jugando · hace {sinceText(playing.since)}</span>}
                        <span className="text-xs tabular-nums text-mute">{fmtHours(g.ms)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <div className="mt-4 flex flex-wrap gap-2">
                <button className="sc-btn btn btn-accent" onClick={() => (close(), openWall(u.id))}>
                  <Icon name="wall" className="sc-lead" /> Ver muro
                </button>
                <button className="sc-btn btn btn-ghost" onClick={() => openPhoto(u.id)}>
                  <Icon name="image" className="sc-lead" /> Ver foto
                </button>
                {!self && (
                  <button className="sc-btn btn btn-ghost" onClick={() => (close(), void openDm(u.id))}>
                    <Icon name="chat" className="sc-lead" /> Mensaje
                  </button>
                )}
                {data && <span className="ml-auto self-center text-xs text-mute">👁 {data.visits} visitas al muro</span>}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export function GameIcon({ icon }: { icon?: string }) {
  if (icon && /^(https:\/\/|\/uploads\/|\/media\/)/.test(icon)) return <img src={mediaUrl(icon)} alt="" className="h-6 w-6 shrink-0 rounded object-cover" />;
  return <span className="w-6 shrink-0 text-center">{icon || "🎮"}</span>;
}
