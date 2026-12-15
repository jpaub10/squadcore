import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api, mediaUrl, upload } from "../lib/api";
import { clean, safeCss, stripTags } from "../lib/sanitize";
import { errMsg, openDm, openWall, toast, useApp } from "../lib/store";
import type { GuestbookEntry, User, Wall, WallItem } from "../lib/types";
import { fmtRelative } from "../lib/util";
import { Avatar } from "./Avatar";
import CodeEditor from "./CodeEditor";
import { scopeWallCss } from "../lib/css-sanitize";

const W = 1000;
const FRAMES = ["none", "polaroid", "pixel", "neon", "tape", "glitter", "window95"];
const FONTS = ["", "comic", "pixel", "gothic", "typewriter", "script", "impact", "mono"];
const GRADIENTS = [
  "linear-gradient(135deg, #1b1035 0%, #3a0ca3 50%, #f72585 100%)",
  "linear-gradient(180deg, #000000 0%, #0f3b0f 100%)",
  "linear-gradient(135deg, #ff9a9e 0%, #fecfef 50%, #a1c4fd 100%)",
  "linear-gradient(90deg, #00f0ff 0%, #ff2bd6 100%)",
  "linear-gradient(180deg, #0f2027 0%, #203a43 50%, #2c5364 100%)",
  "radial-gradient(circle, #ffe259 0%, #ffa751 100%)",
];

interface WallData {
  wall: Wall;
  owner: User;
  guestbook: GuestbookEntry[];
  top_friends: User[];
}

function safeUrl(u: string) {
  return /^(https?:\/\/|\/uploads\/)[^\s"'()<>\\]+$/.test(u) ? u : "";
}

function bgStyle(w: Wall): React.CSSProperties {
  const v = w.background.value;
  if (w.background.kind === "gif") {
    const u = safeUrl(v);
    return u ? { backgroundImage: `url("${mediaUrl(u)}")`, backgroundRepeat: "repeat" } : {};
  }
  const c = safeCss(v);
  return w.background.kind === "gradient" ? { backgroundImage: c } : { background: c };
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
  const [data, setData] = useState<WallData | null>(null);
  const [wall, setWall] = useState<Wall | null>(null);
  const [edit, setEdit] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [scale, setScale] = useState(1);
  const outer = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api<WallData>(`/api/walls/${uid}`)
      .then((d) => {
        setData(d);
        setWall(d.wall);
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
    const it: WallItem = {
      id: crypto.randomUUID().slice(0, 12),
      kind,
      x: 80 + Math.random() * 300,
      y,
      w,
      h,
      rot: Math.round(Math.random() * 10 - 5),
      z: maxZ + 1,
      frame: kind === "image" ? "polaroid" : "",
      font: kind === "text" ? "comic" : "",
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
        const a = await upload(f, "walls");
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
      setWall(saved);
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
        <button className="text-xl md:hidden" onClick={() => history.back()} aria-label="Volver">
          ←
        </button>
        <Avatar user={users[owner.id] || owner} size={36} dot />
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold">Muro de {owner.display_name}</div>
          <div className="truncate text-xs text-mute">
            {owner.mood ? `mood: ${owner.mood}` : owner.bio} · 👁 {wall.visits} visitas
          </div>
        </div>
        {!editable && (
          <button className="btn btn-accent" onClick={() => openDm(owner.id)}>
            💬 Mensaje
          </button>
        )}
        {editable && !edit && (
          <button className="btn btn-accent" onClick={() => setEdit(true)}>
            ✏️ Editar collage
          </button>
        )}
        {editable && edit && (
          <>
            <button className="btn btn-accent" disabled={!dirty} onClick={save}>
              💾 Guardar
            </button>
            <button
              className="btn btn-ghost"
              onClick={() => {
                if (dirty && !confirm("¿Descartar cambios?")) return;
                setWall(data.wall);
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
          friends={friends}
          users={users}
          remove={(id) => (setWall({ ...wall, items: wall.items.filter((i) => i.id !== id) }), setSel(null), setDirty(true))}
        />
      )}

      <div
        id={`profile-wall-${owner.id.replace(/[^A-Za-z0-9_-]/g, "")}`}
        className="sc-wall scroll-thin min-h-0 flex-1 overflow-auto"
        // contain + isolation: el CSS del muro (incluso position:fixed) no puede salir de este recuadro
        style={{ contain: "paint", isolation: "isolate", transform: "translateZ(0)" }}
        onPointerDown={(e) => e.target === e.currentTarget && setSel(null)}
      >
        <div ref={outer} className="relative w-full" style={{ height: height * scale }}>
          <div
            className="sc-wall-canvas absolute top-0 left-0 overflow-hidden"
            style={{ width: W, height, transform: `scale(${scale})`, transformOrigin: "0 0", ...bgStyle(wall) }}
            onPointerDown={(e) => e.target === e.currentTarget && setSel(null)}
          >
            {[...wall.items]
              .sort((a, b) => a.z - b.z)
              .map((it) => (
                <Item
                  key={it.id}
                  it={it}
                  scale={scale}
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
          <div className="mx-auto max-w-xl p-4">
            <Guestbook data={data} refresh={async () => setData(await api<WallData>(`/api/walls/${uid}`))} />
          </div>
        )}
      </div>
    </div>
  );
}

function Item(props: {
  it: WallItem;
  scale: number;
  edit: boolean;
  selected: boolean;
  onSelect: () => void;
  patch: (p: Partial<WallItem>) => void;
  data: WallData;
  wall: Wall;
  refresh: () => void;
}) {
  const { it, edit, selected, scale } = props;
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
    if (d.mode === "move") props.patch({ x: Math.round(d.x + dx), y: Math.round(Math.max(0, d.y + dy)) });
    else if (d.mode === "resize") {
      const keep = (it.kind === "image" || it.kind === "gif" || it.kind === "sticker") && !e.shiftKey;
      const w = Math.max(40, d.w + dx);
      props.patch({ w: Math.round(w), h: Math.round(keep ? (w * d.h) / d.w : Math.max(30, d.h + dy)) });
    } else {
      const ang = (Math.atan2(e.clientY - d.cy, e.clientX - d.cx) * 180) / Math.PI + 90;
      props.patch({ rot: Math.round(e.shiftKey ? ang : Math.round(ang / 5) * 5) });
    }
  }
  function end() {
    drag.current = null;
  }

  const font = it.font ? `wall-font-${it.font}` : "";
  const frame = it.frame && it.frame !== "none" ? `frame-${it.frame}` : "";
  const color = safeCss(it.color);
  const bg = safeCss(it.bg);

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
        <div className={`msg-html h-full w-full overflow-hidden p-2 break-words whitespace-pre-wrap ${font}`} style={{ color, background: bg, fontSize: it.size || 18 }} dangerouslySetInnerHTML={clean(it.content)} />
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
            <span>{it.content || "🎵 …"}</span>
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
        <div className="h-full overflow-auto rounded border-2 border-dashed border-[#f0c] bg-[#fff8fc] p-2 text-black" onPointerDown={(e) => !edit && e.stopPropagation()}>
          <Guestbook data={props.data} refresh={props.refresh} compact />
        </div>
      );
      break;
  }

  return (
    <div
      data-item
      data-kind={it.kind}
      className={`sc-wall-item absolute ${edit ? "cursor-move touch-none" : ""}`}
      style={{ left: it.x, top: it.y, width: it.w, height: it.h, transform: `rotate(${it.rot}deg)`, zIndex: it.z, outline: selected ? "2px dashed #0ff" : undefined }}
      onPointerDown={(e) => start("move", e)}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
    >
      {inner}
      {edit && selected && (
        <>
          <span
            className="absolute -right-3 -bottom-3 h-6 w-6 cursor-nwse-resize touch-none rounded-full border-2 border-white bg-cyan-400 shadow"
            onPointerDown={(e) => start("resize", e)}
            onPointerMove={move}
            onPointerUp={end}
            title="Redimensionar (Shift: libre)"
          />
          <span
            className="absolute -top-9 left-1/2 h-6 w-6 -translate-x-1/2 cursor-grab touch-none rounded-full border-2 border-white bg-pink-500 text-center text-xs leading-5 text-white shadow"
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
  friends: string[];
  users: Record<string, User>;
}) {
  const { wall, setWall, selected: s, patch } = props;
  const [tab, setTab] = useState<"add" | "bg" | "friends" | "css">("add");
  const maxZ = Math.max(0, ...wall.items.map((i) => i.z));
  const minZ = Math.min(0, ...wall.items.map((i) => i.z));

  async function bgGif() {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/gif,image/png,image/jpeg,image/webp";
    input.onchange = async () => {
      const f = input.files?.[0];
      if (!f) return;
      try {
        const a = await upload(f, "walls");
        setWall({ ...wall, background: { kind: "gif", value: a.url } });
      } catch (e) {
        toast(errMsg(e));
      }
    };
    input.click();
  }

  return (
    <div className="space-y-2 border-b border-line bg-panel px-3 py-2 text-sm">
      {s ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-bold text-mute uppercase">{s.kind}</span>
          <button className="btn btn-ghost px-2" title="Al frente" onClick={() => patch(s.id, { z: maxZ + 1 })}>
            ⏫
          </button>
          <button className="btn btn-ghost px-2" title="Subir capa" onClick={() => patch(s.id, { z: s.z + 1 })}>
            ⬆
          </button>
          <button className="btn btn-ghost px-2" title="Bajar capa" onClick={() => patch(s.id, { z: s.z - 1 })}>
            ⬇
          </button>
          <button className="btn btn-ghost px-2" title="Al fondo" onClick={() => patch(s.id, { z: minZ - 1 })}>
            ⏬
          </button>
          <label className="flex items-center gap-1 text-xs">
            ⟳
            <input type="number" className="input w-16 px-1 py-1" value={s.rot} onChange={(e) => patch(s.id, { rot: Number(e.target.value) || 0 })} />°
          </label>
          {(s.kind === "image" || s.kind === "gif" || s.kind === "sticker") && (
            <select className="input w-auto py-1" value={s.frame || "none"} onChange={(e) => patch(s.id, { frame: e.target.value })}>
              {FRAMES.map((f) => (
                <option key={f} value={f}>
                  marco: {f}
                </option>
              ))}
            </select>
          )}
          {(s.kind === "text" || s.kind === "marquee" || s.kind === "mood") && (
            <>
              <select className="input w-auto py-1" value={s.font} onChange={(e) => patch(s.id, { font: e.target.value })}>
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
              <button className="btn btn-ghost px-2 text-xs" onClick={() => patch(s.id, { bg: "" })}>
                sin fondo
              </button>
              <input type="number" className="input w-16 px-1 py-1" title="tamaño" value={s.size || 18} onChange={(e) => patch(s.id, { size: Number(e.target.value) || 18 })} />
            </>
          )}
          <button className="btn btn-danger ml-auto px-2" onClick={() => props.remove(s.id)}>
            🗑️
          </button>
          {(s.kind === "text" || s.kind === "marquee" || s.kind === "song" || s.kind === "mood") && (
            <textarea
              className="input mt-1 w-full"
              rows={2}
              placeholder={s.kind === "song" ? "Artista – Canción" : "Escribe… (**negrita**, _cursiva_)"}
              value={stripTags(s.content)}
              onChange={(e) => patch(s.id, { content: e.target.value })}
            />
          )}
        </div>
      ) : (
        <>
          <div className="flex gap-1">
            {(["add", "bg", "friends", "css"] as const).map((t) => (
              <button key={t} className={`btn px-2 py-1 text-xs ${tab === t ? "btn-accent" : "btn-ghost"}`} onClick={() => setTab(t)}>
                {{ add: "➕ Añadir", bg: "🎨 Fondo", friends: "⭐ Top Amigos", css: "⚡ CSS del muro" }[t]}
              </button>
            ))}
            <span className="ml-auto self-center text-xs text-mute">Toca un elemento para moverlo, rotarlo o cambiar su capa</span>
          </div>
          {tab === "add" && (
            <div className="flex flex-wrap gap-1.5">
              <button className="btn btn-ghost" onClick={() => props.addMedia("gif")}>
                🎞️ GIF
              </button>
              <button className="btn btn-ghost" onClick={() => props.addMedia("image")}>
                📷 Foto
              </button>
              <button className="btn btn-ghost" onClick={() => props.addMedia("sticker")}>
                ⭐ Sticker
              </button>
              <button className="btn btn-ghost" onClick={() => props.addItem("text", "escribe algo ✨")}>
                🔤 Texto
              </button>
              <button className="btn btn-ghost" onClick={() => props.addItem("marquee", "★ bienvenidos ★")}>
                〰️ Marquesina
              </button>
              <button className="btn btn-ghost" onClick={() => props.addItem("song", "Artista – Canción")}>
                🎵 Canción
              </button>
              <button className="btn btn-ghost" onClick={() => props.addItem("mood")}>
                😶 Mood
              </button>
              <button className="btn btn-ghost" onClick={() => props.addItem("counter")}>
                🔢 Contador
              </button>
              <button className="btn btn-ghost" onClick={() => props.addItem("topfriends")}>
                👯 Top Amigos
              </button>
              <button className="btn btn-ghost" onClick={() => props.addItem("guestbook")}>
                📖 Guestbook
              </button>
            </div>
          )}
          {tab === "bg" && (
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1 text-xs">
                Color
                <input type="color" value={wall.background.kind === "color" ? wall.background.value || "#000000" : "#000000"} onChange={(e) => setWall({ ...wall, background: { kind: "color", value: e.target.value } })} />
              </label>
              {GRADIENTS.map((g) => (
                <button key={g} className="h-8 w-12 rounded border border-line" style={{ backgroundImage: g }} onClick={() => setWall({ ...wall, background: { kind: "gradient", value: g } })} />
              ))}
              <button className="btn btn-ghost" onClick={bgGif}>
                🎞️ GIF repetido
              </button>
            </div>
          )}
          {tab === "css" && <WallCssEditor wall={wall} setWall={setWall} />}
          {tab === "friends" && (
            <div className="flex flex-wrap gap-2">
              {props.friends.length === 0 && <span className="text-xs text-mute">Agrega amigos primero (👥).</span>}
              {props.friends.map((id) => {
                const on = wall.top_friends.includes(id);
                return (
                  <button
                    key={id}
                    className={`btn ${on ? "btn-accent" : "btn-ghost"}`}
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
    <div className={compact ? "text-sm" : "card p-4"}>
      <div className="mb-2 font-bold" style={compact ? { fontFamily: "Comic Sans MS, cursive", color: "#c0c" } : undefined}>
        📖 Guestbook ({data.guestbook.length})
      </div>
      <form onSubmit={sign} className="mb-2 flex gap-1">
        <input className="min-w-0 flex-1 rounded border border-[#c9c] bg-white px-2 py-1 text-black" placeholder="Firma mi muro ✍️" value={text} onChange={(e) => setText(e.target.value)} maxLength={600} />
        <button className="rounded bg-[#f0c] px-2 font-bold text-white">firmar</button>
      </form>
      <ul className="space-y-1.5">
        {data.guestbook.map((g) => (
          <li key={g.id} className="rounded border border-[#ecd] bg-white/80 p-1.5 text-black">
            <div className="flex items-center gap-1 text-[11px] text-[#808]">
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
      {err ? <p className="text-xs text-red-400">⚠️ {err}</p> : <p className="text-xs text-mute">✓ Encapsulado en tu muro · vista previa en vivo · se guarda con 💾</p>}
    </div>
  );
}
