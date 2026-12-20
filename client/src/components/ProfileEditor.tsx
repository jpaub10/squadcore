// 🪪 Editar perfil: avatar con recorte circular, nombre/mood/bio y el banner "Muro 2"
// (fondo por capas + mini-lienzo de stickers/textos/GIF encima, con los mismos ajustes finos del muro).
import { useEffect, useState, useSyncExternalStore } from "react";
import { api, upload } from "../lib/api";
import { errMsg, setState, toast, useApp } from "../lib/store";
import { prepareImage } from "../lib/image-prep";
import { stripTags } from "../lib/sanitize";
import { NEUTRAL, normalizeBg, type WallBg } from "../lib/wall-bg";
import type { User, WallItem, WallProfile, WallSong } from "../lib/types";
import { WallSongCard } from "./WallSong";
import { Avatar } from "./Avatar";
import { AvatarCropper } from "./Cropper";
import { Icon } from "./Icon";
import { BackgroundPanel, ColorField, FONTS, ItemStyleControls, Slider, safeUrl } from "./Wall";
import { ProfileBanner } from "./UserCard";

// ---------- apertura global (desde el muro, los ajustes o la paleta) ----------
let open = false;
const subs = new Set<() => void>();
export function openProfileEditor() {
  open = true;
  subs.forEach((f) => f());
}
function closeEditor() {
  open = false;
  subs.forEach((f) => f());
}
const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f));

export function ProfileEditorLayer() {
  const isOpen = useSyncExternalStore(subscribe, () => open);
  return isOpen ? <ProfileEditor onClose={closeEditor} /> : null;
}

/** Sube un avatar: imágenes fijas pasan por el recorte circular; los GIF se suben tal cual (para no perder la animación). */
export async function uploadAvatar(blob: Blob, type: string) {
  const a = await upload(new File([blob], "avatar", { type: type || blob.type }), "avatars");
  const u = await api<User>("/api/me", { method: "PATCH", body: { avatar_url: a.url } });
  setState({ me: u });
  return u;
}

/** 🎵 Canción del perfil: pegar un link de YouTube (con ?t=90 empieza en ese segundo). */
function SongField({ song, onSaved }: { song: WallSong | null; onSaved: (s: WallSong | null) => void }) {
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  async function save(value: string) {
    setBusy(true);
    try {
      const r = await api<{ profile: WallProfile }>("/api/walls/me/profile", { method: "PUT", body: { song: value } });
      onSaved(r.profile.song || null);
      setLink("");
      toast(value ? "🎵 Canción del perfil guardada" : "Canción quitada");
    } catch (e) {
      toast(errMsg(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-2 rounded-lg border border-line p-3">
      <div className="font-medium">🎵 Canción de tu perfil y muro</div>
      <p className="text-xs text-mute">Quien vea tu perfil o tu muro podrá escucharla con un toque. Pega el link de YouTube (si lleva ?t=90, empieza en ese segundo).</p>
      {song && <WallSongCard song={song} compact />}
      <div className="flex gap-2">
        <input className="sc-input input min-w-0 flex-1" placeholder="https://youtu.be/…" value={link} onChange={(e) => setLink(e.target.value)} onKeyDown={(e) => e.key === "Enter" && link.trim() && save(link.trim())} />
        <button className="sc-btn btn btn-accent" disabled={busy || !link.trim()} onClick={() => save(link.trim())}>
          {song ? "Cambiar" : "Poner"}
        </button>
        {song && (
          <button className="sc-btn btn btn-ghost" disabled={busy} onClick={() => save("")}>
            Quitar
          </button>
        )}
      </div>
    </div>
  );
}

function ProfileEditor({ onClose }: { onClose: () => void }) {
  const me = useApp((s) => s.me)!;
  const [tab, setTab] = useState<"avatar" | "banner">("avatar");
  const [form, setForm] = useState({ display_name: me.display_name, bio: me.bio, mood: me.mood });
  const [crop, setCrop] = useState<File | null>(null);
  const [profile, setProfile] = useState<WallProfile | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ profile: WallProfile }>(`/api/walls/${me.id}/profile`)
      .then((r) => setProfile({ ...r.profile, banner: r.profile.banner ? normalizeBg(r.profile.banner) : null }))
      .catch((e) => toast(errMsg(e)));
  }, [me.id]);

  const items = profile?.banner_items || [];
  const selected = items.find((i) => i.id === sel) || null;
  const setP = (p: Partial<WallProfile>) => {
    setProfile((prev) => ({ ...(prev || {}), ...p }));
    setDirty(true);
  };
  const patchItem = (id: string, p: Partial<WallItem>) => setP({ banner_items: items.map((i) => (i.id === id ? { ...i, ...p } : i)) });

  async function saveData() {
    try {
      const u = await api<User>("/api/me", { method: "PATCH", body: form });
      setState({ me: u });
      toast("Perfil guardado");
    } catch (e) {
      toast(errMsg(e));
    }
  }

  function pickAvatar() {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/gif,image/png,image/jpeg,image/webp";
    input.onchange = async () => {
      const f = input.files?.[0];
      if (!f) return;
      if (f.type === "image/gif") {
        // GIF animado: sin recorte (el lienzo perdería la animación); se centra en un círculo al mostrarse
        try {
          toast("Subiendo GIF…");
          await uploadAvatar(await prepareImage(f, 512, 4 * 1024 * 1024), f.type);
          toast("✨ Foto de perfil actualizada");
        } catch (e) {
          toast(errMsg(e));
        }
      } else setCrop(f);
    };
    input.click();
  }

  function addItem(kind: WallItem["kind"], content = "", extra: Partial<WallItem> = {}) {
    const h = profile?.banner_h || 220;
    const it: WallItem = {
      id: crypto.randomUUID().slice(0, 12),
      kind,
      x: 600 + Math.round(Math.random() * 200),
      y: Math.round(h / 4),
      w: kind === "text" ? 300 : kind === "marquee" ? 400 : 110,
      h: kind === "text" ? 70 : kind === "marquee" ? 40 : 110,
      rot: 0,
      z: Math.max(0, ...items.map((i) => i.z)) + 1,
      frame: "",
      font: "",
      color: "",
      bg: "",
      content,
      size: kind === "text" ? 26 : 0,
      ...extra,
    };
    setP({ banner_items: [...items, it] });
    setSel(it.id);
  }

  function addMedia(kind: "gif" | "sticker" | "image") {
    const choice = prompt("Pega la URL de un GIF/imagen (https://…) o deja vacío para subir un archivo:");
    if (choice === null) return;
    if (choice.trim()) {
      const u = safeUrl(choice.trim());
      return u ? addItem(kind, u) : toast("URL no válida");
    }
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/gif,image/png,image/jpeg,image/webp";
    input.onchange = async () => {
      const f = input.files?.[0];
      if (!f) return;
      try {
        toast("Subiendo…");
        const a = await upload(new File([await prepareImage(f, 1200, 8 * 1024 * 1024)], "banner"), "walls");
        const ratio = a.width && a.height ? a.height / a.width : 1;
        addItem(a.kind === "gif" && kind === "image" ? "gif" : kind, a.url, { h: Math.round(110 * ratio) });
      } catch (e) {
        toast(errMsg(e));
      }
    };
    input.click();
  }

  async function saveBanner() {
    if (!profile) return;
    setBusy(true);
    try {
      const r = await api<{ profile: WallProfile }>("/api/walls/me/profile", {
        method: "PUT",
        body: {
          banner: profile.banner || NEUTRAL,
          banner_items: items,
          banner_h: profile.banner_h || 220,
          banner_opacity: profile.banner_opacity ?? 1,
          accent: profile.accent || "",
        },
      });
      setProfile({ ...r.profile, banner: r.profile.banner ? normalizeBg(r.profile.banner) : null });
      setDirty(false);
      toast("✨ Banner guardado");
    } catch (e) {
      toast(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  const close = () => {
    if (dirty && !confirm("Hay cambios del banner sin guardar. ¿Salir igualmente?")) return;
    onClose();
  };

  return (
    <div className="sc-modal sc-profile-editor fixed inset-0 z-50 flex items-center justify-center bg-backdrop/50 p-2 md:p-4" onClick={close}>
      <div className="pop sc-card card scroll-thin flex max-h-[94vh] w-full max-w-3xl flex-col overflow-y-auto p-4 text-fg shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center gap-2">
          <h3 className="flex-1 font-semibold">Editar perfil</h3>
          {(["avatar", "banner"] as const).map((t) => (
            <button key={t} className={`sc-btn btn px-2 py-1 text-xs ${tab === t ? "btn-accent" : "btn-ghost"}`} onClick={() => setTab(t)}>
              {t === "avatar" ? "👤 Foto y datos" : "🖼️ Banner (Muro 2)"}
            </button>
          ))}
          <button className="sc-btn btn btn-ghost px-2" onClick={close} aria-label="Cerrar">
            <Icon name="close" />
          </button>
        </div>

        {tab === "avatar" && (
          <div className="space-y-4 text-sm">
            <div className="flex items-center gap-4">
              <button onClick={pickAvatar} title="Cambiar foto" className="relative">
                <Avatar user={me} size={96} />
                <span className="absolute right-0 bottom-0 flex h-8 w-8 items-center justify-center rounded-full bg-accent text-onaccent shadow">
                  <Icon name="camera" />
                </span>
              </button>
              <div className="text-xs text-mute">
                <div className="text-sm text-fg">@{me.handle}</div>
                <div className="font-mono">{me.friend_code}</div>
                <div className="mt-1">Al elegir una foto podrás arrastrarla y hacer zoom dentro del círculo. Los GIF animados se suben sin recortar.</div>
              </div>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <input className="sc-input input" placeholder="Nombre" maxLength={40} value={form.display_name} onChange={(e) => setForm({ ...form, display_name: e.target.value })} />
              <input className="sc-input input" placeholder="Mood actual ✨" maxLength={80} value={form.mood} onChange={(e) => setForm({ ...form, mood: e.target.value })} />
              <textarea className="sc-input input sm:col-span-2" rows={3} placeholder="Bio" value={form.bio} onChange={(e) => setForm({ ...form, bio: e.target.value })} />
            </div>
            <button className="sc-btn btn btn-accent" onClick={saveData}>
              <Icon name="save" className="sc-lead" /> Guardar datos
            </button>
            <SongField song={profile?.song || null} onSaved={(song) => setProfile((p) => ({ ...(p || {}), song }))} />
          </div>
        )}

        {tab === "banner" &&
          (!profile ? (
            <p className="text-sm text-mute">Cargando…</p>
          ) : (
            <div className="space-y-3 text-sm">
              <ProfileBanner
                owner={me}
                profile={profile}
                edit
                selected={sel}
                onSelect={setSel}
                patchItem={patchItem}
              />
              <div className="flex flex-wrap items-center gap-1.5">
                <button className="sc-btn btn btn-ghost px-2 py-1 text-xs" onClick={() => addItem("text", "mi banner ✨")}>
                  🔤 Texto
                </button>
                <button className="sc-btn btn btn-ghost px-2 py-1 text-xs" onClick={() => addMedia("sticker")}>
                  <Icon name="star" className="sc-lead" /> Sticker
                </button>
                <button className="sc-btn btn btn-ghost px-2 py-1 text-xs" onClick={() => addMedia("gif")}>
                  🎞️ GIF
                </button>
                <button className="sc-btn btn btn-ghost px-2 py-1 text-xs" onClick={() => addItem("marquee", "★ bienvenid@s ★")}>
                  〰️ Marquesina
                </button>
                <span className="ml-auto flex items-center gap-1 text-xs text-mute">
                  Acento <ColorField value={profile.accent || ""} onChange={(c) => setP({ accent: c })} />
                </span>
              </div>
              {selected && (
                <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-line p-2">
                  <span className="text-xs font-bold text-mute uppercase">{selected.kind}</span>
                  {(selected.kind === "text" || selected.kind === "marquee") && (
                    <>
                      <select className="sc-input input w-auto py-1 text-xs" value={selected.font} onChange={(e) => patchItem(selected.id, { font: e.target.value })}>
                        {FONTS.map((f) => (
                          <option key={f} value={f}>
                            fuente: {f || "normal"}
                          </option>
                        ))}
                      </select>
                      <input type="number" className="sc-input input w-16 px-1 py-1 text-xs" title="tamaño" value={selected.size || 22} onChange={(e) => patchItem(selected.id, { size: Number(e.target.value) || 22 })} />
                      <input className="sc-input input min-w-0 flex-1 py-1 text-xs" value={stripTags(selected.content)} onChange={(e) => patchItem(selected.id, { content: e.target.value })} />
                    </>
                  )}
                  <button className="sc-btn btn btn-danger ml-auto px-2" onClick={() => (setP({ banner_items: items.filter((i) => i.id !== selected.id) }), setSel(null))}>
                    <Icon name="trash" />
                  </button>
                  <ItemStyleControls it={selected} patch={(p) => patchItem(selected.id, p)} />
                </div>
              )}
              <div className="grid gap-2 sm:grid-cols-2">
                <Slider label="Alto del banner" value={profile.banner_h || 220} min={120} max={360} unit="px" onChange={(v) => setP({ banner_h: v })} />
                <Slider label="Opacidad banner" value={Math.round((profile.banner_opacity ?? 1) * 100)} min={0} max={100} unit="%" onChange={(v) => setP({ banner_opacity: v / 100 })} />
              </div>
              <BackgroundPanel bg={profile.banner || { ...NEUTRAL }} set={(b: WallBg) => setP({ banner: b })} />
              <div className="flex justify-end gap-2">
                <button className="sc-btn btn btn-accent" disabled={!dirty || busy} onClick={saveBanner}>
                  <Icon name="save" className="sc-lead" /> {busy ? "Guardando…" : "Guardar banner"}
                </button>
              </div>
            </div>
          ))}
      </div>
      {crop && (
        <AvatarCropper
          file={crop}
          onCancel={() => setCrop(null)}
          onDone={async (b) => {
            setCrop(null);
            try {
              toast("Subiendo foto…");
              await uploadAvatar(b, "image/webp");
              toast("✨ Foto de perfil actualizada");
            } catch (e) {
              toast(errMsg(e));
            }
          }}
        />
      )}
    </div>
  );
}

