import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api, mediaUrl, upload } from "../lib/api";
import { clean, safeCss, stripTags } from "../lib/sanitize";
import { errMsg, openDm, openWall, toast, useApp, wallBack, wallBackTarget } from "../lib/store";
import type { GuestbookEntry, User, Wall, WallItem } from "../lib/types";
import { fmtRelative } from "../lib/util";
import { Avatar } from "./Avatar";
import CodeEditor from "./CodeEditor";
import { downloadText, pickCssFile, wallTemplate } from "../lib/css-templates";
import { safeUrl as safeHttpsUrl, scopeWallCss } from "../lib/css-sanitize";
import { Icon, withIcon } from "./Icon";
import { prepareImage } from "../lib/image-prep";
import { linkifyText } from "../lib/linkify";
import { bgWithOpacity, compactStyle, itemBoxStyle, itemOuterStyle } from "../lib/wall-style";
import type { ItemStyle } from "../lib/types";
import { openProfileEditor } from "./ProfileEditor";
import { WallSongCard } from "./WallSong";
import {
  GRADIENT_PRESETS,
  NEUTRAL,
  PALETTE,
  baseStyle,
  grainStyle,
  imageStyle,
  isDarkBase,
  normalizeBg,
  overlayStyle,
  patternStyle,
  safeColor,
  tintStyle,
  type Fit,
  type GradKind,
  type Pattern,
  type WallBg,
} from "../lib/wall-bg";

const W = 1000;
const GRID = 20;
const FRAMES: [string, string][] = [
  ["none", "Sin marco"],
  ["glass", "Glass suave"],
  ["thin", "Borde fino"],
  ["polaroid", "Polaroid"],
  ["window95", "Retro Win95"],
  ["neon", "Neón"],
  ["tape", "Cinta adhesiva"],
  ["pixel", "Pixel"],
  ["glitter", "Glitter"],
  ["gallery", "Galería (paspartú)"],
  ["gold", "Dorado barroco"],
  ["wood", "Madera"],
  ["holo", "Holográfico"],
  ["rgb", "Gamer RGB"],
  ["film", "Tira de película"],
  ["cyber", "Cyberpunk"],
  ["stamp", "Estampilla"],
  ["sticker", "Sticker"],
  ["crt", "Monitor CRT"],
  ["sketch", "Dibujado a mano"],
  ["aurora", "Aurora"],
];
export const FONTS = ["", "comic", "pixel", "gothic", "typewriter", "script", "impact", "mono"];

export interface WallData {
  wall: Wall;
  owner: User;
  guestbook: GuestbookEntry[];
  top_friends: User[];
}

export function safeUrl(u: string) {
  return /^(https?:\/\/|\/uploads\/)[^\s"'()<>\\]+$/.test(u) ? u : "";
}

export default function WallView() {
  const uid = useApp((s) => s.wallUser);
  const me = useApp((s) => s.me)!;
  if (!uid) return null;
  return <WallPage key={uid} uid={uid} editable={uid === me.id} />;
}

function WallPage({ uid, editable }: { uid: string; editable: boolean }) {
  const users = useApp((s) => s.users);
  const friends = useApp((s) => s.friends.friends);
  const backRoom = useApp((s) => wallBackTarget(s));
  const [data, setData] = useState<WallData | null>(null);
  const [wall, setWall] = useState<Wall | null>(null);
  const [edit, setEdit] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [scale, setScale] = useState(1);
  const [snap, setSnapState] = useState(localStorage.getItem("sc_wall_snap") !== "0");
  const setSnap = (v: boolean) => (setSnapState(v), localStorage.setItem("sc_wall_snap", v ? "1" : "0"));
  const outer = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api<WallData>(`/api/walls/${uid}`)
      .then((d) => {
        setData(d);
        setWall({ ...d.wall, background: normalizeBg(d.wall.background) });
      })
      .catch((e) => toast(errMsg(e)));
  }, [uid]);

  useLayoutEffect(() => {
    const el = outer.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setScale(Math.min(1, el.clientWidth / W)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [data]);

  const height = useMemo(() => Math.max(820, ...(wall?.items || []).map((i) => i.y + i.h + 120)), [wall]);
  const dark = useMemo(() => (wall ? isDarkBase(wall.background) : true), [wall]);

  if (!data || !wall)
    return (
      <div className="flex flex-1 items-center justify-center text-mute">
        <span className="animate-pulse">Cargando muro…</span>
      </div>
    );

  const owner = data.owner;
  const selected = wall.items.find((i) => i.id === sel) || null;

  function patchItem(id: string, p: Partial<WallItem>) {
    setWall((w) => w && { ...w, items: w.items.map((i) => (i.id === id ? { ...i, ...p } : i)) });
    setDirty(true);
  }
  function addItem(kind: WallItem["kind"], content = "", extra: Partial<WallItem> = {}) {
    const maxZ = Math.max(0, ...wall!.items.map((i) => i.z));
    const sizes: Record<string, [number, number]> = {
      identity: [380, 170],
      text: [320, 90],
      marquee: [500, 44],
      song: [300, 80],
      mood: [260, 60],
      counter: [210, 70],
      topfriends: [300, 220],
      guestbook: [340, 320],
      gif: [240, 200],
      image: [260, 240],
      sticker: [120, 120],
    };
    const [w, h] = sizes[kind] || [200, 200];
    const scroller = outer.current?.parentElement;
    const y = Math.max(40, ((scroller?.scrollTop || 0) + 80) / scale);
    const sn = (v: number) => (snap ? Math.round(v / GRID) * GRID : Math.round(v));
    const it: WallItem = {
      id: crypto.randomUUID().slice(0, 12),
      kind,
      x: sn(80 + Math.random() * 300),
      y: sn(y),
      w,
      h,
      rot: 0,
      z: maxZ + 1,
      frame: kind === "image" ? "polaroid" : kind === "identity" || kind === "guestbook" || kind === "text" ? "thin" : "",
      font: "",
      color: "",
      bg: "",
      content,
      size: kind === "text" ? 22 : 0,
      ...extra,
    };
    setWall({ ...wall!, items: [...wall!.items, it] });
    setSel(it.id);
    setDirty(true);
  }

  async function addMedia(kind: "gif" | "image" | "sticker") {
    const choice = prompt("Pega la URL de un GIF/imagen (https://…) o deja vacío para subir un archivo:");
    if (choice === null) return;
    if (choice.trim()) {
      const u = safeUrl(choice.trim());
      if (!u) return toast("URL no válida");
      return addItem(kind, u);
    }
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/gif,image/png,image/jpeg,image/webp";
    input.onchange = async () => {
      const f = input.files?.[0];
      if (!f) return;
      try {
        toast("Subiendo…");
        const a = await upload(new File([await prepareImage(f, 1600, 8 * 1024 * 1024)], "wall"), "walls");
        const ratio = a.width && a.height ? a.height / a.width : 1;
        addItem(a.kind === "gif" && kind === "image" ? "gif" : kind, a.url, { h: Math.round((kind === "sticker" ? 120 : 260) * ratio) });
      } catch (e) {
        toast(errMsg(e));
      }
    };
    input.click();
  }

  async function save() {
    try {
      const saved = await api<Wall>("/api/walls/me", {
        method: "PUT",
        body: { background: wall!.background, items: wall!.items, song: wall!.song, top_friends: wall!.top_friends, css: wall!.css || "" },
      });
      setWall({ ...saved, background: normalizeBg(saved.background) });
      setDirty(false);
      const d = await api<WallData>(`/api/walls/${uid}`);
      setData(d);
      toast("✨ Muro guardado");
    } catch (e) {
      toast(errMsg(e));
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <WallStyle css={wall.css || ""} ownerId={owner.id} />
      <header className="flex flex-wrap items-center gap-2 border-b border-line bg-panel px-3 py-2">
        <button
          className={`text-xl ${backRoom ? "" : "md:hidden"}`}
          onClick={() => {
            // vuelve al chat desde el que se abrió el muro; si no hay, a la lista (comportamiento de siempre)
            if (!wallBack()) history.back();
          }}
          aria-label={backRoom ? "Volver al chat" : "Volver"}
          title={backRoom ? "Volver al chat" : undefined}
        >
          ←
        </button>
        <Avatar user={users[owner.id] || owner} size={36} dot />
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold">Muro de {owner.display_name}</div>
          <div className="truncate text-xs text-mute">
            {[owner.mood ? `mood: ${owner.mood}` : owner.bio, `👁 ${wall.visits} visitas`].filter(Boolean).join(" · ")}
          </div>
        </div>
        {!editable && (
          <button className="sc-btn btn btn-accent" onClick={() => openDm(owner.id)}>
            <Icon name="chat" className="sc-lead" /> Mensaje
          </button>
        )}
        {editable && !edit && (
          <button className="sc-btn btn btn-ghost" onClick={() => openProfileEditor()} title="Avatar, banner (Muro 2), nombre y bio">
            <Icon name="user" className="sc-lead" /> Editar perfil
          </button>
        )}
        {editable && !edit && (
          <button className="sc-btn btn btn-accent" onClick={() => setEdit(true)}>
            <Icon name="edit" className="sc-lead" /> Editar collage
          </button>
        )}
        {editable && edit && (
          <>
            <button className="sc-btn btn btn-accent" disabled={!dirty} onClick={save}>
              <Icon name="save" className="sc-lead" /> Guardar
            </button>
            <button
              className="sc-btn btn btn-ghost"
              onClick={() => {
                if (dirty && !confirm("¿Descartar cambios?")) return;
                setWall({ ...data.wall, background: normalizeBg(data.wall.background) });
                setDirty(false);
                setEdit(false);
                setSel(null);
              }}
            >
              Salir
            </button>
          </>
        )}
      </header>

      {edit && (
        <Toolbar
          wall={wall}
          setWall={(w) => (setWall(w), setDirty(true))}
          selected={selected}
          patch={patchItem}
          addItem={addItem}
          addMedia={addMedia}
          snap={snap}
          setSnap={setSnap}
          clear={() => {
            if (!confirm("¿Dejar el muro como un lienzo en blanco? (fondo neutro, sin elementos ni CSS; las firmas del guestbook se conservan)")) return;
            setWall({ ...wall, items: [], background: { ...NEUTRAL }, css: "" });
            setSel(null);
            setDirty(true);
          }}
          friends={friends}
          users={users}
          remove={(id) => (setWall({ ...wall, items: wall.items.filter((i) => i.id !== id) }), setSel(null), setDirty(true))}
        />
      )}

      <div className="relative min-h-0 flex-1 overflow-hidden" style={{ ["--wall-ink" as string]: dark ? "#e8e8ea" : "#1b1c1f" }}>
      {/* 🎵 canción del perfil: flota sobre el muro para que cualquiera la escuche */}
      {!edit && wall.profile?.song && (
        <div className="sc-wall-song-float absolute right-3 bottom-3 z-20 w-[min(300px,calc(100%-1.5rem))]">
          <WallSongCard song={wall.profile.song} compact />
        </div>
      )}
      {/* fondo "fijo": las capas quedan quietas detrás mientras el lienzo se desplaza */}
      {wall.background.fit === "fixed" && <BgLayers bg={wall.background} dark={dark} />}
      <div
        id={`profile-wall-${owner.id.replace(/[^A-Za-z0-9_-]/g, "")}`}
        className={`sc-wall scroll-thin absolute inset-0 overflow-auto ${dark ? "wall-dark" : "wall-light"} ${wall.background.image ? "wall-has-image" : ""}`}
        // contain + isolation: el CSS del muro (incluso position:fixed) no puede salir de este recuadro
        style={{ contain: "paint", isolation: "isolate", transform: "translateZ(0)" }}
        onPointerDown={(e) => e.target === e.currentTarget && setSel(null)}
      >
        <div ref={outer} className="relative w-full" style={{ height: height * scale }}>
          <div
            className="sc-wall-canvas wall-canvas absolute top-0 left-0 overflow-hidden"
            style={{ width: W, height, transform: `scale(${scale})`, transformOrigin: "0 0" }}
            onPointerDown={(e) => e.target === e.currentTarget && setSel(null)}
          >
            {wall.background.fit !== "fixed" && <BgLayers bg={wall.background} dark={dark} />}
            {edit && <div aria-hidden className="wall-guides pointer-events-none absolute inset-0" />}
            {[...wall.items]
              .sort((a, b) => a.z - b.z)
              .map((it) => (
                <Item
                  key={it.id}
                  it={it}
                  scale={scale}
                  snap={snap}
                  edit={edit}
                  selected={sel === it.id}
                  onSelect={() => setSel(it.id)}
                  patch={(p) => patchItem(it.id, p)}
                  data={data}
                  wall={wall}
                  refresh={async () => setData(await api<WallData>(`/api/walls/${uid}`))}
                />
              ))}
          </div>
        </div>
        {!wall.items.some((i) => i.kind === "guestbook") && (
          <div className="relative mx-auto max-w-xl p-4">
            <div className="wall-card frame-thin rounded-2xl p-4">
              <Guestbook data={data} refresh={async () => setData(await api<WallData>(`/api/walls/${uid}`))} />
            </div>
          </div>
        )}
      </div>
      </div>
    </div>
  );
}

/** Capas del fondo: base → imagen/GIF (encuadre + filtros) → oscurecer/aclarar → trama → ruido → CRT. */
export function BgLayers({ bg, dark }: { bg: WallBg; dark: boolean }) {
  const img = imageStyle(bg);
  const ov = overlayStyle(bg);
  const tint = tintStyle(bg);
  const pat = patternStyle(bg, dark);
  const grain = grainStyle(bg);
  return (
    <div aria-hidden className="sc-wall-bg pointer-events-none absolute inset-0 overflow-hidden">
      <div className="absolute inset-0" style={baseStyle(bg)} />
      {img && <div className="sc-wall-bg-image absolute" style={img} />}
      {ov && <div className="absolute inset-0" style={ov} />}
      {tint && <div className="sc-wall-bg-tint absolute inset-0" style={tint} />}
      {pat && <div className="absolute inset-0" style={pat} />}
      {grain && <div className="absolute inset-0" style={grain} />}
      {bg.crt && <div className="wall-crt absolute inset-0" />}
    </div>
  );
}

export function Item(props: {
  it: WallItem;
  scale: number;
  snap: boolean;
  edit: boolean;
  selected: boolean;
  onSelect: () => void;
  patch: (p: Partial<WallItem>) => void;
  data: WallData;
  wall: Wall;
  refresh: () => void;
}) {
  const { it, edit, selected, scale, snap } = props;
  const sn = (v: number) => (snap ? Math.round(v / GRID) * GRID : Math.round(v));
  const drag = useRef<{ mode: "move" | "resize" | "rotate"; sx: number; sy: number; x: number; y: number; w: number; h: number; cx: number; cy: number } | null>(null);

  function start(mode: "move" | "resize" | "rotate", e: React.PointerEvent) {
    if (!edit) return;
    e.stopPropagation();
    e.preventDefault();
    props.onSelect();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const box = (e.currentTarget as HTMLElement).closest("[data-item]")!.getBoundingClientRect();
    drag.current = { mode, sx: e.clientX, sy: e.clientY, x: it.x, y: it.y, w: it.w, h: it.h, cx: box.left + box.width / 2, cy: box.top + box.height / 2 };
  }
  function move(e: React.PointerEvent) {
    const d = drag.current;
    if (!d) return;
    const dx = (e.clientX - d.sx) / scale;
    const dy = (e.clientY - d.sy) / scale;
    if (d.mode === "move") props.patch({ x: sn(d.x + dx), y: sn(Math.max(0, d.y + dy)) });
    else if (d.mode === "resize") {
      const keep = (it.kind === "image" || it.kind === "gif" || it.kind === "sticker") && !e.shiftKey;
      const w = Math.max(40, sn(d.w + dx));
      props.patch({ w, h: keep ? Math.round((w * d.h) / d.w) : Math.max(40, sn(d.h + dy)) });
    } else {
      let ang = (Math.atan2(e.clientY - d.cy, e.clientX - d.cx) * 180) / Math.PI + 90;
      if (ang > 180) ang -= 360;
      const r = e.shiftKey ? ang : Math.round(ang / 5) * 5;
      props.patch({ rot: Math.round(Math.max(-45, Math.min(45, r))) });
    }
  }
  function end() {
    drag.current = null;
  }

  const font = it.font ? `wall-font-${it.font}` : "";
  const frame = it.frame && it.frame !== "none" ? `frame-${it.frame}` : "";
  const color = safeCss(it.color);
  const bg = bgWithOpacity(safeCss(it.bg), it.style);

  let inner: React.ReactNode;
  switch (it.kind) {
    case "gif":
    case "image":
    case "sticker":
      inner = (
        <div className={`relative h-full w-full ${frame}`}>
          <img src={mediaUrl(safeUrl(it.content))} alt="" draggable={false} className="h-full w-full object-cover select-none" style={it.frame === "polaroid" || it.frame === "window95" ? { height: "100%" } : undefined} />
        </div>
      );
      break;
    case "text":
      inner = (
        <div className={`msg-html h-full w-full overflow-hidden p-3 break-words whitespace-pre-wrap ${font}`} style={{ color: color || "var(--wall-ink)", background: bg, fontSize: it.size || 18 }} dangerouslySetInnerHTML={clean(it.content)} />
      );
      break;
    case "marquee":
      inner = (
        <div className={`marquee flex h-full items-center ${font}`} style={{ color: color || "#ff0", background: bg || "#000a", fontSize: it.size || 20 }}>
          <span dangerouslySetInnerHTML={clean(it.content || "★ bienvenidos a mi página ★")} />
        </div>
      );
      break;
    case "song":
      inner = (
        <div className="flex h-full flex-col justify-center rounded border-2 border-[#3c3] bg-[#111] px-3 font-mono text-[#3f3] shadow-[0_0_12px_#3c38]" style={{ color }}>
          <div className="text-[10px] opacity-70">▶ NOW PLAYING</div>
          <div className="marquee text-sm">
            <span>{withIcon(it.content || "🎵 …")}</span>
          </div>
        </div>
      );
      break;
    case "mood":
      inner = (
        <div className={`flex h-full items-center rounded-lg border border-white/30 px-3 ${font}`} style={{ background: bg || "#fff3", color: color || "#fff" }}>
          <b>mood:</b>&nbsp;{it.content || props.data.owner.mood || "😶"}
        </div>
      );
      break;
    case "counter":
      inner = (
        <div className="flex h-full flex-col items-center justify-center rounded border-2 border-[#999] bg-[#222] p-1">
          <div className="flex gap-0.5">
            {String(props.wall.visits).padStart(6, "0").split("").map((d, i) => (
              <span key={i} className="bg-black px-1.5 py-0.5 font-mono text-xl font-bold text-[#0f0]">
                {d}
              </span>
            ))}
          </div>
          <div className="mt-0.5 font-mono text-[10px] text-[#ccc]">VISITANTES</div>
        </div>
      );
      break;
    case "topfriends":
      inner = (
        <div className="h-full overflow-hidden rounded border-2 border-[#6699cc] bg-white text-black">
          <div className="bg-[#6699cc] px-2 py-0.5 text-sm font-bold text-white">{props.data.owner.display_name}'s Top Friends</div>
          <div className="grid grid-cols-4 gap-1 p-1.5">
            {props.data.top_friends.map((u) => (
              <button key={u.id} className="flex flex-col items-center text-[10px] text-[#036] hover:underline" onClick={() => !edit && openWall(u.id)}>
                <Avatar user={u} size={44} />
                <span className="w-full truncate">{u.display_name}</span>
              </button>
            ))}
            {props.data.top_friends.length === 0 && <span className="col-span-4 p-2 text-xs text-gray-500">Aún sin Top Amigos</span>}
          </div>
        </div>
      );
      break;
    case "guestbook":
      inner = (
        <div className="wall-card h-full overflow-auto p-3" onPointerDown={(e) => !edit && e.stopPropagation()}>
          <Guestbook data={props.data} refresh={props.refresh} compact />
        </div>
      );
      break;
    case "identity": {
      const o = props.data.owner;
      inner = (
        <div className="wall-card flex h-full items-center gap-4 p-4">
          <Avatar user={o} size={Math.min(84, Math.max(44, it.h - 60))} />
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="truncate text-xl font-semibold tracking-tight">{o.display_name}</div>
            <div className="truncate text-xs opacity-60">
              @{o.handle} · {o.friend_code}
            </div>
            {o.mood && <div className="truncate text-sm opacity-80">{o.mood}</div>}
            {o.bio && <div className="line-clamp-2 text-xs opacity-70">{linkifyText(o.bio)}</div>}
            <div className="pt-1 text-[11px] opacity-50">👁 {props.wall.visits} visitas</div>
          </div>
        </div>
      );
      break;
    }
  }

  const media = it.kind === "image" || it.kind === "gif" || it.kind === "sticker";
  if (!media && frame) inner = <div className={`relative h-full w-full ${frame}`}>{inner}</div>;
  // 🎛️ ajustes finos (solo si el elemento los tiene: los muros antiguos no cambian su DOM)
  if (it.style) inner = <div className="sc-wall-item-box relative h-full w-full" style={itemBoxStyle(it.style)}>{inner}</div>;

  return (
    <div
      data-item
      data-kind={it.kind}
      className={`sc-wall-item wall-widget absolute ${edit ? "cursor-move touch-none" : ""}`}
      style={{ ...itemOuterStyle(it.style), left: it.x, top: it.y, width: it.w, height: it.h, transform: `rotate(${it.rot}deg)`, zIndex: it.z, outline: selected ? "2px dashed var(--sc-accent)" : undefined, outlineOffset: 4 }}
      onPointerDown={(e) => start("move", e)}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
    >
      {inner}
      {edit && selected && (
        <>
          <span
            className="absolute -right-3 -bottom-3 h-6 w-6 cursor-nwse-resize touch-none rounded-full border-2 border-hilite bg-cyan-400 shadow"
            onPointerDown={(e) => start("resize", e)}
            onPointerMove={move}
            onPointerUp={end}
            title="Redimensionar (Shift: libre)"
          />
          <span
            className="absolute -top-9 left-1/2 h-6 w-6 -translate-x-1/2 cursor-grab touch-none rounded-full border-2 border-hilite bg-pink-500 text-center text-xs leading-5 text-onmedia shadow"
            onPointerDown={(e) => start("rotate", e)}
            onPointerMove={move}
            onPointerUp={end}
            title="Rotar (Shift: libre)"
          >
            ⟳
          </span>
        </>
      )}
    </div>
  );
}

function Toolbar(props: {
  wall: Wall;
  setWall: (w: Wall) => void;
  selected: WallItem | null;
  patch: (id: string, p: Partial<WallItem>) => void;
  addItem: (k: WallItem["kind"], content?: string) => void;
  addMedia: (k: "gif" | "image" | "sticker") => void;
  remove: (id: string) => void;
  snap: boolean;
  setSnap: (v: boolean) => void;
  clear: () => void;
  friends: string[];
  users: Record<string, User>;
}) {
  const { wall, setWall, selected: s, patch } = props;
  const [tab, setTab] = useState<"add" | "bg" | "friends" | "css">("add");
  const maxZ = Math.max(0, ...wall.items.map((i) => i.z));
  const minZ = Math.min(0, ...wall.items.map((i) => i.z));

  return (
    <div className="scroll-thin max-h-[48vh] space-y-2 overflow-y-auto border-b border-line bg-panel px-3 py-2 text-sm">
      {s ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-bold text-mute uppercase">{s.kind}</span>
          <button className="sc-btn btn btn-ghost px-2" title="Al frente" onClick={() => patch(s.id, { z: maxZ + 1 })}>
            ⏫
          </button>
          <button className="sc-btn btn btn-ghost px-2" title="Subir capa" onClick={() => patch(s.id, { z: s.z + 1 })}>
            ⬆
          </button>
          <button className="sc-btn btn btn-ghost px-2" title="Bajar capa" onClick={() => patch(s.id, { z: s.z - 1 })}>
            ⬇
          </button>
          <button className="sc-btn btn btn-ghost px-2" title="Al fondo" onClick={() => patch(s.id, { z: minZ - 1 })}>
            ⏬
          </button>
          <label className="flex items-center gap-1 text-xs">
            ⟳
            <input
              type="range"
              min={-45}
              max={45}
              value={s.rot}
              onChange={(e) => patch(s.id, { rot: Number(e.target.value) })}
              onDoubleClick={() => patch(s.id, { rot: 0 })}
              title="Doble clic: 0°"
            />
            <span className="w-8 tabular-nums">{s.rot}°</span>
          </label>
          <select className="sc-input input w-auto py-1" value={s.frame || "none"} onChange={(e) => patch(s.id, { frame: e.target.value })}>
            {FRAMES.map(([f, label]) => (
              <option key={f} value={f}>
                Marco: {label}
              </option>
            ))}
          </select>
          {(s.kind === "text" || s.kind === "marquee" || s.kind === "mood") && (
            <>
              <select className="sc-input input w-auto py-1" value={s.font} onChange={(e) => patch(s.id, { font: e.target.value })}>
                {FONTS.map((f) => (
                  <option key={f} value={f}>
                    fuente: {f || "normal"}
                  </option>
                ))}
              </select>
              <label className="flex items-center gap-1 text-xs">
                color <input type="color" value={s.color || "#ffffff"} onChange={(e) => patch(s.id, { color: e.target.value })} />
              </label>
              <label className="flex items-center gap-1 text-xs">
                fondo <input type="color" value={s.bg || "#000000"} onChange={(e) => patch(s.id, { bg: e.target.value })} />
              </label>
              <button className="sc-btn btn btn-ghost px-2 text-xs" onClick={() => patch(s.id, { bg: "" })}>
                sin fondo
              </button>
              <input type="number" className="sc-input input w-16 px-1 py-1" title="tamaño" value={s.size || 18} onChange={(e) => patch(s.id, { size: Number(e.target.value) || 18 })} />
            </>
          )}
          <button className="sc-btn btn btn-danger ml-auto px-2" onClick={() => props.remove(s.id)}>
            <Icon name="trash" />
          </button>
          {(s.kind === "text" || s.kind === "marquee" || s.kind === "song" || s.kind === "mood") && (
            <textarea
              className="sc-input input mt-1 w-full"
              rows={2}
              placeholder={s.kind === "song" ? "Artista – Canción" : "Escribe… (**negrita**, _cursiva_)"}
              value={stripTags(s.content)}
              onChange={(e) => patch(s.id, { content: e.target.value })}
            />
          )}
          <ItemStyleControls it={s} patch={(p) => patch(s.id, p)} applyAll={(st) => setWall({ ...wall, items: wall.items.map((i) => ({ ...i, style: st })) })} />
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-1">
            {(["add", "bg", "friends", "css"] as const).map((t) => (
              <button key={t} className={`sc-btn btn px-2 py-1 text-xs ${tab === t ? "btn-accent" : "btn-ghost"}`} onClick={() => setTab(t)}>
                {{ add: "➕ Añadir", bg: "🎨 Fondo del Muro", friends: "⭐ Top Amigos", css: "⚡ CSS del muro" }[t]}
              </button>
            ))}
            <label className="ml-auto flex cursor-pointer items-center gap-1.5 text-xs">
              <input type="checkbox" checked={props.snap} onChange={(e) => props.setSnap(e.target.checked)} /> Ajustar a cuadrícula
            </label>
            <button className="sc-btn btn btn-ghost px-2 py-1 text-xs" onClick={props.clear}>
              🧹 Limpiar Muro
            </button>
          </div>
          <p className="text-[11px] text-mute">Toca un elemento para moverlo, redimensionarlo (esquina), rotarlo (⟳) o cambiar su capa y marco.</p>
          {tab === "add" && (
            <div className="flex flex-wrap gap-1.5">
              <button className="sc-btn btn btn-ghost" onClick={() => props.addItem("identity")}>
                🪪 Identidad
              </button>
              <button className="sc-btn btn btn-ghost" onClick={() => props.addMedia("gif")}>
                🎞️ GIF
              </button>
              <button className="sc-btn btn btn-ghost" onClick={() => props.addMedia("image")}>
                <Icon name="camera" className="sc-lead" /> Foto
              </button>
              <button className="sc-btn btn btn-ghost" onClick={() => props.addMedia("sticker")}>
                <Icon name="star" className="sc-lead" /> Sticker
              </button>
              <button className="sc-btn btn btn-ghost" onClick={() => props.addItem("text", "escribe algo ✨")}>
                🔤 Texto
              </button>
              <button className="sc-btn btn btn-ghost" onClick={() => props.addItem("marquee", "★ bienvenidos ★")}>
                〰️ Marquesina
              </button>
              <button className="sc-btn btn btn-ghost" onClick={() => props.addItem("song", "Artista – Canción")}>
                <Icon name="music" className="sc-lead" /> Canción
              </button>
              <button className="sc-btn btn btn-ghost" onClick={() => props.addItem("mood")}>
                😶 Mood
              </button>
              <button className="sc-btn btn btn-ghost" onClick={() => props.addItem("counter")}>
                🔢 Contador
              </button>
              <button className="sc-btn btn btn-ghost" onClick={() => props.addItem("topfriends")}>
                👯 Top Amigos
              </button>
              <button className="sc-btn btn btn-ghost" onClick={() => props.addItem("guestbook")}>
                <Icon name="book" className="sc-lead" /> Guestbook
              </button>
            </div>
          )}
          {tab === "bg" && <BackgroundPanel bg={wall.background} set={(bg) => setWall({ ...wall, background: bg })} />}
          {tab === "css" && <WallCssEditor wall={wall} setWall={setWall} />}
          {tab === "friends" && (
            <div className="flex flex-wrap gap-2">
              {props.friends.length === 0 && <span className="text-xs text-mute">Agrega amigos primero (👥).</span>}
              {props.friends.map((id) => {
                const on = wall.top_friends.includes(id);
                return (
                  <button
                    key={id}
                    className={`sc-btn btn ${on ? "btn-accent" : "btn-ghost"}`}
                    onClick={() =>
                      setWall({ ...wall, top_friends: on ? wall.top_friends.filter((x) => x !== id) : [...wall.top_friends, id].slice(0, 8) })
                    }
                  >
                    {on ? "⭐" : "☆"} {props.users[id]?.display_name}
                  </button>
                );
              })}
              <span className="self-center text-xs text-mute">(máx. 8 · se actualiza al guardar)</span>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Guestbook({ data, refresh, compact }: { data: WallData; refresh: () => void; compact?: boolean }) {
  const me = useApp((s) => s.me)!;
  const users = useApp((s) => s.users);
  const [text, setText] = useState("");
  const owner = data.owner.id;

  async function sign(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim()) return;
    try {
      await api(`/api/walls/${owner}/guestbook`, { body: { text } });
      setText("");
      refresh();
    } catch (er) {
      toast(errMsg(er));
    }
  }
  async function del(id: string) {
    await api(`/api/walls/${owner}/guestbook/${id}`, { method: "DELETE" }).catch((e) => toast(errMsg(e)));
    refresh();
  }

  return (
    <div className={compact ? "text-sm" : ""}>
      <div className="mb-2 flex items-center gap-2 font-semibold tracking-tight">
        <span>✍️ Firmas</span>
        <span className="rounded-full bg-[var(--wall-line)] px-2 text-[11px] font-normal opacity-70">{data.guestbook.length}</span>
      </div>
      <form onSubmit={sign} className="mb-3 flex gap-1.5">
        <input className="wall-input min-w-0 flex-1" placeholder="Deja tu firma…" value={text} onChange={(e) => setText(e.target.value)} maxLength={600} />
        <button className="sc-btn btn btn-accent px-3 py-1 text-xs">Firmar</button>
      </form>
      <ul className="space-y-2">
        {data.guestbook.length === 0 && <li className="text-xs opacity-50">Aún no hay firmas. ¡Sé el primero!</li>}
        {data.guestbook.map((g) => (
          <li key={g.id} className="rounded-lg border border-[var(--wall-line)] p-2">
            <div className="flex items-center gap-1 text-[11px] opacity-70">
              <b className="cursor-pointer hover:underline" onClick={() => openWall(g.author_id)}>
                {users[g.author_id]?.display_name || "alguien"}
              </b>
              <span className="opacity-60">· {fmtRelative(g.ts)}</span>
              {(g.author_id === me.id || owner === me.id || me.role === "admin") && (
                <button className="ml-auto opacity-50 hover:opacity-100" onClick={() => del(g.id)}>
                  ✕
                </button>
              )}
            </div>
            <div className="msg-html break-words" dangerouslySetInnerHTML={clean(g.text)} />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Inyecta el CSS del muro ENCAPSULADO en #profile-wall-<id> (saneado + selectores con prefijo). */
function WallStyle({ css, ownerId }: { css: string; ownerId: string }) {
  const scoped = useMemo(() => {
    try {
      return scopeWallCss(css, ownerId);
    } catch {
      return "";
    }
  }, [css, ownerId]);
  if (!scoped) return null;
  return <style>{scoped}</style>;
}

function WallCssEditor({ wall, setWall }: { wall: Wall; setWall: (w: Wall) => void }) {
  const [draft, setDraft] = useState(wall.css || "");
  const err = useMemo(() => {
    try {
      scopeWallCss(draft, "x");
      return "";
    } catch (e) {
      return (e as Error).message;
    }
  }, [draft]);
  useEffect(() => {
    if (err) return;
    const t = window.setTimeout(() => draft !== (wall.css || "") && setWall({ ...wall, css: draft }), 300);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, err]);
  return (
    <div className="space-y-1.5">
      <CodeEditor
        lang="css"
        value={draft}
        onChange={setDraft}
        height={180}
        placeholder={`/* Solo afecta a TU muro (quien lo visite lo verá así) */
@keyframes flota { 50% { transform: translateY(-8px) rotate(2deg) } }
[data-kind="sticker"] { animation: flota 3s ease-in-out infinite; }
.sc-wall-canvas { filter: saturate(1.4); cursor: url("https://res.cloudinary.com/…/cursor.png"), auto; }`}
      />
      {err ? <p className="text-xs text-red-400"><Icon name="warning" className="sc-lead" /> {err}</p> : <p className="text-xs text-mute">✓ Encapsulado en tu muro · vista previa en vivo · se guarda con 💾</p>}
      <div className="flex flex-wrap gap-1.5">
        <button type="button" className="sc-btn btn btn-ghost px-2 text-xs" onClick={() => downloadText("squadcore-wall-template.css", wallTemplate())}>
          <Icon name="download" className="sc-lead" /> Plantilla CSS del Muro
        </button>
        <button
          type="button"
          className="sc-btn btn btn-ghost px-2 text-xs"
          onClick={async () => {
            try {
              const text = await pickCssFile();
              if (text === null) return;
              scopeWallCss(text, "x"); // valida y sanea (lanza si no es seguro)
              setDraft(text);
              toast("📤 CSS del muro importado (vista previa) · pulsa 💾 para guardarlo");
            } catch (e) {
              toast(`❌ ${errMsg(e)}`);
            }
          }}
        >
          <Icon name="upload" className="sc-lead" /> Importar .css
        </button>
        {draft.trim() && (
          <button type="button" className="sc-btn btn btn-ghost px-2 text-xs" onClick={() => downloadText("mi-muro.css", draft)}>
            <Icon name="save" className="sc-lead" /> Descargar
          </button>
        )}
        <button type="button" className="sc-btn btn btn-ghost px-2 text-xs" onClick={() => confirm("¿Quitar el CSS de tu muro?") && setDraft("")}>
          <Icon name="sync" className="sc-lead" /> Restaurar por defecto
        </button>
      </div>
    </div>
  );
}

// ---------------- 🎨 Fondo del Muro ----------------

export function Seg<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="inline-flex flex-wrap rounded-lg border border-line p-0.5">
      {options.map(([v, label]) => (
        <button key={v} type="button" className={`rounded-md px-2 py-1 text-xs ${value === v ? "bg-accent text-onaccent" : "hover:bg-panel2"}`} onClick={() => onChange(v)}>
          {label}
        </button>
      ))}
    </div>
  );
}

export function Slider({ label, value, min, max, step = 1, unit = "", onChange }: { label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (v: number) => void }) {
  return (
    <label className="flex items-center gap-2 text-xs">
      <span className="w-24 shrink-0 text-mute">{label}</span>
      <input type="range" className="min-w-0 flex-1" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <span className="w-12 text-right tabular-nums">
        {value}
        {unit}
      </span>
    </label>
  );
}

export function ColorField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const hex = /^#[0-9a-f]{6}$/i.test(value) ? value : "#121316";
  return (
    <span className="inline-flex items-center gap-1">
      <input type="color" className="h-7 w-9 cursor-pointer rounded border border-line bg-transparent" value={hex} onChange={(e) => onChange(e.target.value)} />
      <input
        className="sc-input input w-28 px-1.5 py-1 font-mono text-xs"
        value={draft}
        placeholder="#hex / hsl()"
        onChange={(e) => {
          setDraft(e.target.value);
          if (safeColor(e.target.value)) onChange(e.target.value.trim());
        }}
      />
    </span>
  );
}

export function BackgroundPanel({ bg, set }: { bg: WallBg; set: (b: WallBg) => void }) {
  const patch = (p: Partial<WallBg>) => set({ ...bg, ...p });
  const grad = bg.gradient || GRADIENT_PRESETS[0]!.g;
  const setGrad = (g: Partial<typeof grad>) => patch({ kind: "gradient", gradient: { ...grad, ...g } });
  const [url, setUrl] = useState("");
  const overlay = bg.overlay || 0;

  async function uploadImage() {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/gif,image/png,image/jpeg,image/webp";
    input.onchange = async () => {
      const f = input.files?.[0];
      if (!f) return;
      try {
        toast("Subiendo fondo…");
        const a = await upload(new File([await prepareImage(f, 1600, 8 * 1024 * 1024)], "wall"), "walls");
        patch({ image: a.url, fit: a.kind === "gif" && bg.fit === "cover" ? "cover" : bg.fit || "cover" });
        toast("🖼️ Fondo listo (recuerda 💾 Guardar)");
      } catch (e) {
        toast(errMsg(e));
      }
    };
    input.click();
  }

  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <section className="space-y-2 rounded-xl border border-line p-3">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-semibold tracking-wide text-mute uppercase">1 · Base</h4>
          <button className="text-xs text-mute hover:text-fg" onClick={() => set({ ...NEUTRAL })}>
            <Icon name="undo" className="sc-lead" /> Lienzo neutro
          </button>
        </div>
        <Seg<WallBg["kind"]>
          value={bg.kind}
          onChange={(k) => patch(k === "gradient" ? { kind: k, gradient: grad } : { kind: k, color: bg.color || "#1c1d21" })}
          options={[
            ["neutral", "Neutro"],
            ["color", "Color"],
            ["gradient", "Degradado"],
          ]}
        />
        {bg.kind === "color" && (
          <div className="space-y-2">
            <ColorField value={bg.color || "#1c1d21"} onChange={(c) => patch({ color: c })} />
            {PALETTE.map((p) => (
              <div key={p.name} className="flex items-center gap-1">
                <span className="w-16 text-[10px] text-mute">{p.name}</span>
                {p.colors.map((c) => (
                  <button key={c} title={c} className={`h-5 w-5 rounded border ${bg.color === c ? "border-accent ring-2 ring-accent" : "border-line"}`} style={{ background: c }} onClick={() => patch({ color: c })} />
                ))}
              </div>
            ))}
          </div>
        )}
        {bg.kind === "gradient" && (
          <div className="space-y-2">
            <div className="flex flex-wrap gap-1.5">
              {GRADIENT_PRESETS.map((p) => (
                <button key={p.name} className="flex flex-col items-center gap-0.5 text-[10px] text-mute" onClick={() => patch({ kind: "gradient", gradient: p.g })}>
                  <span className="h-8 w-14 rounded-md border border-line" style={baseStyle({ ...NEUTRAL, kind: "gradient", gradient: p.g })} />
                  {p.name}
                </button>
              ))}
            </div>
            <Seg<GradKind>
              value={grad.kind}
              onChange={(k) => setGrad({ kind: k })}
              options={[
                ["linear", "Lineal"],
                ["radial", "Radial"],
                ["mesh", "Mesh"],
              ]}
            />
            <div className="flex flex-wrap items-center gap-2">
              {grad.stops.map((c, i) => (
                <span key={i} className="inline-flex items-center gap-0.5">
                  <ColorField value={c} onChange={(v) => setGrad({ stops: grad.stops.map((x, j) => (j === i ? v : x)) })} />
                  {grad.stops.length > 2 && (
                    <button className="text-xs text-mute" title="Quitar parada" onClick={() => setGrad({ stops: grad.stops.filter((_, j) => j !== i) })}>
                      ✕
                    </button>
                  )}
                </span>
              ))}
              {grad.stops.length < 3 && (
                <button className="sc-btn btn btn-ghost px-2 py-1 text-xs" onClick={() => setGrad({ stops: [...grad.stops, "#2a2b30"] })}>
                  + parada
                </button>
              )}
            </div>
            {grad.kind !== "radial" && <Slider label="Ángulo" value={grad.angle} min={0} max={360} unit="°" onChange={(v) => setGrad({ angle: v })} />}
          </div>
        )}
        {bg.kind === "neutral" && <p className="text-xs text-mute">Superficie sobria que sigue tu tema (oscuro o claro). La cuadrícula guía solo se ve mientras editas.</p>}
      </section>

      <section className="space-y-2 rounded-xl border border-line p-3">
        <h4 className="text-xs font-semibold tracking-wide text-mute uppercase">2 · Imagen o GIF</h4>
        <div className="flex flex-wrap items-center gap-1.5">
          <button className="sc-btn btn btn-ghost px-2 py-1 text-xs" onClick={uploadImage}>
            <Icon name="upload" className="sc-lead" /> Subir JPG/PNG/WebP/GIF
          </button>
          <input className="sc-input input min-w-0 flex-1 px-2 py-1 text-xs" placeholder="o pega una URL https://…" value={url} onChange={(e) => setUrl(e.target.value)} />
          <button
            className="sc-btn btn btn-ghost px-2 py-1 text-xs"
            onClick={() => {
              const u = safeHttpsUrl(url);
              if (!u || !u.startsWith("https://")) return toast("Solo URLs https://");
              patch({ image: u });
              setUrl("");
            }}
          >
            Usar
          </button>
          {bg.image && (
            <button className="sc-btn btn btn-ghost px-2 py-1 text-xs" onClick={() => patch({ image: "" })}>
              Quitar
            </button>
          )}
        </div>
        {bg.image ? (
          <>
            <Seg<Fit>
              value={bg.fit || "cover"}
              onChange={(f) => patch({ fit: f })}
              options={[
                ["cover", "Cubrir"],
                ["contain", "Ajustar completa"],
                ["tile", "Mosaico"],
                ["fixed", "Fijo"],
              ]}
            />
            {bg.fit === "tile" && <Slider label="Tamaño mosaico" value={bg.tile || 160} min={32} max={400} unit="px" onChange={(v) => patch({ tile: v })} />}
          </>
        ) : (
          <p className="text-xs text-mute">Sin imagen: se ve solo la base. Los GIF animados también funcionan como fondo.</p>
        )}
      </section>

      <section className="space-y-2 rounded-xl border border-line p-3">
        <h4 className="text-xs font-semibold tracking-wide text-mute uppercase">3 · Atmósfera</h4>
        <div className="flex items-center gap-2">
          <Seg<"dark" | "light">
            value={overlay < 0 ? "light" : "dark"}
            onChange={(m) => patch({ overlay: m === "light" ? -Math.abs(overlay) : Math.abs(overlay) })}
            options={[
              ["dark", "Oscurecer"],
              ["light", "Aclarar"],
            ]}
          />
        </div>
        <Slider label="Intensidad" value={Math.round(Math.abs(overlay) * 100)} min={0} max={85} unit="%" onChange={(v) => patch({ overlay: (overlay < 0 ? -v : v) / 100 })} />
        <Slider label="Desenfoque" value={bg.blur || 0} min={0} max={20} unit="px" onChange={(v) => patch({ blur: v })} />
        <Slider label="Saturación" value={bg.saturate || 100} min={50} max={180} unit="%" onChange={(v) => patch({ saturate: v })} />
        <Slider label="Tono" value={bg.hue || 0} min={-180} max={180} unit="°" onChange={(v) => patch({ hue: v })} />
        {bg.image && <Slider label="Opacidad imagen" value={Math.round((bg.image_opacity ?? 1) * 100)} min={0} max={100} unit="%" onChange={(v) => patch({ image_opacity: v / 100 })} />}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="w-24 shrink-0 text-mute">Tinte de color</span>
          <ColorField value={bg.tint || "#7c3aed"} onChange={(c) => patch({ tint: c, tint_opacity: bg.tint_opacity || 0.25 })} />
          {bg.tint && (
            <button className="text-mute hover:text-fg" onClick={() => patch({ tint: "", tint_opacity: 0 })}>
              quitar
            </button>
          )}
        </div>
        {bg.tint && <Slider label="Opacidad tinte" value={Math.round((bg.tint_opacity || 0) * 100)} min={0} max={100} unit="%" onChange={(v) => patch({ tint_opacity: v / 100 })} />}
        <Slider label="Ruido analógico" value={Math.round((bg.grain || 0) * 100)} min={0} max={50} unit="%" onChange={(v) => patch({ grain: v / 100 })} />
        <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" checked={!!bg.crt} onChange={(e) => patch({ crt: e.target.checked })} /> Efecto CRT (scanlines + viñeta)
        </label>
      </section>

      <section className="space-y-2 rounded-xl border border-line p-3">
        <h4 className="text-xs font-semibold tracking-wide text-mute uppercase">4 · Trama superpuesta</h4>
        <select className="sc-input input w-auto py-1 text-xs" value={bg.pattern || "none"} onChange={(e) => patch({ pattern: e.target.value as Pattern, pattern_opacity: bg.pattern_opacity || 0.3 })}>
          <option value="none">Ninguna</option>
          <option value="dots">Puntos</option>
          <option value="grid">Cuadrícula técnica</option>
          <option value="diagonal">Líneas diagonales</option>
          <option value="noise">Ruido analógico</option>
          <option value="scanlines">Scanlines</option>
        </select>
        {bg.pattern && bg.pattern !== "none" && (
          <Slider label="Opacidad" value={Math.round((bg.pattern_opacity || 0) * 100)} min={0} max={100} unit="%" onChange={(v) => patch({ pattern_opacity: v / 100 })} />
        )}
        <p className="text-[11px] text-mute">Los cambios se ven en vivo en el muro. Pulsa 💾 Guardar para publicarlos.</p>
      </section>
    </div>
  );
}

// ---------------- 🎛️ Ajustes finos de cada elemento ----------------

/** Color + opacidad + desenfoque + tono + borde + sombra para CUALQUIER elemento del muro o del banner. */
export function ItemStyleControls({ it, patch, applyAll }: { it: WallItem; patch: (p: Partial<WallItem>) => void; applyAll?: (s: ItemStyle | null) => void }) {
  const [open, setOpen] = useState(false);
  const st: ItemStyle = it.style || {};
  const set = (p: Partial<ItemStyle>) => patch({ style: compactStyle({ ...st, ...p }) });
  const hex = (c: string | undefined, d: string) => (c && /^#[0-9a-f]{6}$/i.test(c) ? c : d);
  return (
    <div className="sc-item-style w-full rounded-lg border border-line p-2">
      <button type="button" className="flex w-full items-center gap-1 text-xs font-semibold text-mute" onClick={() => setOpen(!open)}>
        🎛️ Ajustes finos (color, opacidad, desenfoque, tono, borde, sombra) <span className="ml-auto">{open ? "▴" : "▾"}</span>
      </button>
      {open && (
        <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
          <label className="flex items-center gap-2 text-xs">
            <span className="w-24 shrink-0 text-mute">Color texto</span>
            <input type="color" value={hex(it.color, "#ffffff")} onChange={(e) => patch({ color: e.target.value })} />
            {it.color && <button className="text-mute" onClick={() => patch({ color: "" })}>✕</button>}
          </label>
          <label className="flex items-center gap-2 text-xs">
            <span className="w-24 shrink-0 text-mute">Color fondo</span>
            <input type="color" value={hex(it.bg, "#000000")} onChange={(e) => patch({ bg: e.target.value })} />
            {it.bg && <button className="text-mute" onClick={() => patch({ bg: "" })}>✕</button>}
          </label>
          <Slider label="Opacidad" value={Math.round((st.opacity ?? 1) * 100)} min={0} max={100} unit="%" onChange={(v) => set({ opacity: v >= 100 ? undefined : v / 100 })} />
          <Slider label="Opacidad fondo" value={Math.round((st.bg_opacity ?? 1) * 100)} min={0} max={100} unit="%" onChange={(v) => set({ bg_opacity: v >= 100 ? undefined : v / 100 })} />
          <Slider label="Desenfoque" value={st.blur || 0} min={0} max={20} unit="px" onChange={(v) => set({ blur: v || undefined })} />
          <Slider label="Vidrio (fondo)" value={st.backdrop || 0} min={0} max={30} unit="px" onChange={(v) => set({ backdrop: v || undefined })} />
          <Slider label="Tono" value={st.hue || 0} min={-180} max={180} unit="°" onChange={(v) => set({ hue: v || undefined })} />
          <Slider label="Saturación" value={st.saturate ?? 100} min={0} max={300} unit="%" onChange={(v) => set({ saturate: v === 100 ? undefined : v })} />
          <Slider label="Brillo" value={st.brightness ?? 100} min={20} max={200} unit="%" onChange={(v) => set({ brightness: v === 100 ? undefined : v })} />
          <Slider label="Esquinas" value={st.radius ?? 0} min={0} max={120} unit="px" onChange={(v) => set({ radius: v || undefined })} />
          <label className="flex items-center gap-2 text-xs">
            <span className="w-24 shrink-0 text-mute">Borde</span>
            <input type="color" value={hex(st.border_color, "#ffffff")} onChange={(e) => set({ border_color: e.target.value, border_width: st.border_width || 2 })} />
            <input type="range" className="min-w-0 flex-1" min={0} max={20} value={st.border_width || 0} onChange={(e) => set({ border_width: Number(e.target.value) || undefined })} />
            <span className="w-8 tabular-nums">{st.border_width || 0}px</span>
          </label>
          <label className="flex items-center gap-2 text-xs">
            <span className="w-24 shrink-0 text-mute">Sombra</span>
            <input type="color" value={hex(st.shadow_color, "#000000")} onChange={(e) => set({ shadow_color: e.target.value, shadow_blur: st.shadow_blur || 16 })} />
            <input type="range" className="min-w-0 flex-1" min={0} max={80} value={st.shadow_blur || 0} onChange={(e) => set({ shadow_blur: Number(e.target.value) || undefined })} />
            <span className="w-8 tabular-nums">{st.shadow_blur || 0}px</span>
          </label>
          <label className="flex items-center gap-2 text-xs">
            <span className="w-24 shrink-0 text-mute">Brillo de texto</span>
            <input type="color" value={hex(st.text_shadow, "#000000")} onChange={(e) => set({ text_shadow: e.target.value })} />
            {st.text_shadow && <button className="text-mute" onClick={() => set({ text_shadow: undefined })}>✕</button>}
          </label>
          <div className="flex items-center gap-1.5 sm:col-span-2">
            <button type="button" className="sc-btn btn btn-ghost px-2 py-1 text-xs" onClick={() => patch({ style: null })}>
              <Icon name="undo" className="sc-lead" /> Quitar ajustes
            </button>
            {applyAll && (
              <button type="button" className="sc-btn btn btn-ghost px-2 py-1 text-xs" onClick={() => confirm("¿Copiar estos ajustes finos a TODOS los elementos?") && applyAll(it.style || null)}>
                Copiar a todos
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
