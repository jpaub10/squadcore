// 🎨 Personalizar un chat: apodo del contacto, sonido propio, colores, privacidad de avisos…
import { useMemo, useRef, useState } from "react";
import { DEFAULT_GIF_MS, DEFAULT_MS, EASINGS, FLUID, GIF_FITS, TRANSITIONS, reducedMotion, safeGifUrl, sanitizeKeyframes } from "../lib/chat-transition";
import { upload } from "../lib/api";
import { SoundPicker } from "./SoundPicker";
import { errMsg, getState, toast, updatePrefs, useApp } from "../lib/store";
import type { ChatPrefs, ChatTransition, Room } from "../lib/types";
import { Modal } from "./Voice";

const QUICK = ["❤️", "👍", "😂", "🔥", "😮", "😢", "🃏", "♠️"];

export function ChatCustomize({ room, onClose }: { room: Room; onClose: () => void }) {
  const me = useApp((s) => s.me!);
  const users = useApp((s) => s.users);
  const prefs = useApp((s) => s.prefs);
  const cp: ChatPrefs = prefs.chat?.[room.id] || {};
  const other = room.kind === "dm" ? room.members.find((u) => u !== me.id) : undefined;
  const [alias, setAlias] = useState(other ? prefs.alias?.[other] || "" : "");
  const set = (patch: Partial<ChatPrefs>) => {
    const all = { ...(getState().prefs.chat || {}) };
    const next = Object.fromEntries(Object.entries({ ...all[room.id], ...patch }).filter(([, v]) => v !== "" && v !== undefined && v !== false));
    if (Object.keys(next).length) all[room.id] = next;
    else delete all[room.id];
    updatePrefs({ chat: all });
  };
  const saveAlias = (v: string) => {
    setAlias(v);
    if (!other) return;
    const a = { ...(getState().prefs.alias || {}) };
    if (v.trim()) a[other] = v.trim().slice(0, 40);
    else delete a[other];
    updatePrefs({ alias: a });
  };
  return (
    <Modal title="Personalizar este chat" onClose={onClose}>
      <div className="space-y-4 text-sm">
        {other && (
          <label className="block">
            <span className="mb-1 block font-medium">Apodo del contacto</span>
            <span className="flex gap-1.5">
              <input className="sc-input input" placeholder={users[other]?.display_name} value={alias} maxLength={40} onChange={(e) => saveAlias(e.target.value)} />
            </span>
            <span className="mt-0.5 block text-xs text-mute">Solo lo ves tú. Vacío = su nombre real.</span>
          </label>
        )}
        <div>
          <span className="mb-1 block font-medium">Sonido de los mensajes</span>
          <SoundPicker value={cp.sound} onChange={(v) => set({ sound: v })} fallback="receive" />
          <span className="mt-0.5 block text-xs text-mute">Tus sonidos (mp3/ogg/wav) se guardan en este dispositivo.</span>
        </div>
        {room.kind !== "self" && (
          <div>
            <span className="mb-1 block font-medium">Tono de llamada{other ? " de este contacto" : " de este grupo"}</span>
            <SoundPicker value={cp.ring} onChange={(v) => set({ ring: v })} fallback="ring" ring defaultLabel="El general (Ajustes → Sonidos)" />
          </div>
        )}
        <div className="flex flex-wrap gap-4">
          <ColorPick label="Mis burbujas" v={cp.mine} on={(c) => set({ mine: c })} />
          <ColorPick label={other ? "Sus burbujas" : "Burbujas de los demás"} v={cp.theirs} on={(c) => set({ theirs: c })} />
        </div>
        <div>
          <span className="mb-1 block font-medium">Reacción rápida (doble toque)</span>
          <div className="flex flex-wrap gap-1">
            {QUICK.map((e) => (
              <button key={e} className={`rounded-lg px-2 py-1 text-lg ${(cp.quick || "❤️") === e ? "bg-accent/25 ring-1 ring-accent" : "hover:bg-panel2"}`} onClick={() => set({ quick: e === "❤️" ? "" : e })}>
                {e}
              </button>
            ))}
          </div>
        </div>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={!!cp.hidePreview} onChange={(e) => set({ hidePreview: e.target.checked })} /> Ocultar el texto en las notificaciones de este chat
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={!!cp.vibrate} onChange={(e) => set({ vibrate: e.target.checked })} /> Vibración propia (teléfono)
        </label>
        <EnterAnimation roomId={room.id} />
        <p className="text-xs text-mute">El tema completo del chat (fondo, fuentes, CSS) se cambia en Ajustes → Código libre, con «solo para este chat».</p>
      </div>
    </Modal>
  );
}

function ColorPick({ label, v, on }: { label: string; v?: string; on: (c: string) => void }) {
  return (
    <label className="flex items-center gap-2">
      <input type="color" className="h-8 w-10 cursor-pointer rounded border-0 bg-transparent p-0" value={v || "#005c4b"} onChange={(e) => on(e.target.value)} />
      {label}
      {v && (
        <button className="text-xs text-mute hover:text-fg" onClick={() => on("")}>
          (quitar)
        </button>
      )}
    </label>
  );
}

/** 🎞️ El GIF que aparece en pantalla al entrar: subir uno o pegar su enlace, duración y tamaño. */
function GifPicker({ t, save }: { t: ChatTransition; save: (p: Partial<ChatTransition>) => void }) {
  const [url, setUrl] = useState(t.gif || "");
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const src = safeGifUrl(t.gif);
  async function pick(f: File | undefined) {
    if (!f) return;
    if (!/^image\/(gif|webp|png|apng)$/.test(f.type)) return toast("Elige un GIF (o WEBP/PNG animado)");
    setBusy(true);
    try {
      const a = await upload(f, "enter");
      setUrl(a.url);
      save({ gif: a.url });
    } catch (e) {
      toast(errMsg(e));
    } finally {
      setBusy(false);
      if (file.current) file.current.value = "";
    }
  }
  function applyUrl() {
    if (!safeGifUrl(url)) return toast("Pega un enlace https:// directo al GIF (que termine en .gif o .webp)");
    save({ gif: url.trim() });
  }
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-md border border-line bg-panel2 text-2xl">
          {src ? <img src={src} alt="" className="h-full w-full object-cover" /> : "🎞️"}
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          <button className="sc-btn btn btn-ghost w-full px-2 py-1 text-xs" disabled={busy} onClick={() => file.current?.click()}>
            {busy ? "Subiendo…" : src ? "Cambiar GIF…" : "Subir un GIF…"}
          </button>
          <input ref={file} type="file" accept="image/gif,image/webp,image/png" hidden onChange={(e) => pick(e.target.files?.[0])} />
          <div className="flex gap-1">
            <input
              className="sc-input input min-w-0 flex-1 py-1 text-xs"
              placeholder="…o pega el enlace https:// del GIF"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && applyUrl()}
            />
            <button className="sc-btn btn btn-ghost px-2 py-1 text-xs" onClick={applyUrl} disabled={!url.trim() || url.trim() === t.gif}>
              Usar
            </button>
          </div>
        </div>
      </div>
      <label className="flex items-center gap-2 text-xs">
        <span className="w-20 shrink-0 text-mute">En pantalla</span>
        <input type="range" className="min-w-0 flex-1" min={500} max={8000} step={100} value={t.gifMs || DEFAULT_GIF_MS} onChange={(e) => save({ gifMs: Number(e.target.value) })} />
        <span className="w-14 text-right tabular-nums">{((t.gifMs || DEFAULT_GIF_MS) / 1000).toFixed(1)} s</span>
      </label>
      <label className="flex items-center gap-2 text-xs">
        <span className="w-20 shrink-0 text-mute">Tamaño</span>
        <select className="sc-input input py-1 text-xs" value={t.gifFit || "cover"} onChange={(e) => save({ gifFit: e.target.value as ChatTransition["gifFit"] })}>
          {GIF_FITS.map(([v, label]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <p className="text-[11px] text-mute">Aparece encima de todo al abrir el chat y se quita solo (o al tocarlo). En Giphy/Tenor usa «Copiar enlace del GIF», no el de la página.</p>
    </div>
  );
}

/** 🎬 Animación al entrar: de este chat o la de todos ("*"). */
function EnterAnimation({ roomId }: { roomId: string }) {
  const all = useApp((s) => s.prefs.chatTransitions) || {};
  const [scope, setScope] = useState<"room" | "all">(all[roomId] || !all["*"] ? "room" : "all");
  const key = scope === "all" ? "*" : roomId;
  const t: ChatTransition = all[key] || (scope === "room" && all["*"] ? { ...all["*"] } : { kind: "none" });
  const inherited = scope === "room" && !all[roomId] && !!all["*"];
  const [draft, setDraft] = useState(t.custom || "from { opacity: 0; transform: rotate(-2deg) scale(.96) }\nto { opacity: 1; transform: none }");
  const err = useMemo(() => {
    if (t.kind !== "custom") return "";
    try {
      sanitizeKeyframes(draft);
      return "";
    } catch (e) {
      return (e as Error).message;
    }
  }, [draft, t.kind]);
  const save = (p: Partial<ChatTransition> | null) => {
    const next = { ...(getState().prefs.chatTransitions || {}) };
    if (p === null) delete next[key];
    else next[key] = { ...t, ...p };
    updatePrefs({ chatTransitions: next });
    // con GIF, mover la duración o el tamaño no lo relanza (solo al elegir uno nuevo o «Probar»)
    if (next[key]?.kind === "gif" && !(p && ("gif" in p || "kind" in p))) return;
    window.setTimeout(() => window.dispatchEvent(new Event("sc-enter-replay")), 30);
  };
  return (
    <div className="sc-enter-picker space-y-2 rounded-lg border border-line p-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">🎬 Animación al entrar</span>
        <div className="ml-auto inline-flex rounded-lg border border-line p-0.5 text-xs">
          {(["room", "all"] as const).map((s) => (
            <button key={s} className={`rounded-md px-2 py-0.5 ${scope === s ? "bg-accent text-onaccent" : "hover:bg-panel2"}`} onClick={() => setScope(s)}>
              {s === "room" ? "Este chat" : "Todos (predeterminada)"}
            </button>
          ))}
        </div>
      </div>
      {inherited && <p className="text-[11px] text-mute">Ahora usa la predeterminada. Elige otra para darle una propia a este chat.</p>}
      <select className="sc-input input py-1" value={t.kind} onChange={(e) => save({ kind: e.target.value as ChatTransition["kind"], ...(e.target.value === "custom" ? { custom: draft } : {}) })}>
        {TRANSITIONS.map(([k, label]) => (
          <option key={k} value={k}>
            {label}
          </option>
        ))}
      </select>
      {t.kind === "gif" && <GifPicker t={t} save={save} />}
      {t.kind !== "none" && t.kind !== "gif" && (
        <>
          <label className="flex items-center gap-2 text-xs">
            <span className="w-20 shrink-0 text-mute">Duración</span>
            <input type="range" className="min-w-0 flex-1" min={150} max={1000} step={10} value={t.ms || DEFAULT_MS} onChange={(e) => save({ ms: Number(e.target.value) })} />
            <span className="w-14 text-right tabular-nums">{t.ms || DEFAULT_MS} ms</span>
          </label>
          <label className="flex items-center gap-2 text-xs">
            <span className="w-20 shrink-0 text-mute">Curva</span>
            <select className="sc-input input py-1 text-xs" value={t.easing || FLUID} onChange={(e) => save({ easing: e.target.value })}>
              {EASINGS.map(([v, label]) => (
                <option key={v} value={v}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </>
      )}
      {t.kind === "custom" && (
        <>
          <textarea className="sc-input input font-mono text-xs" rows={3} value={draft} onChange={(e) => setDraft(e.target.value)} spellCheck={false} />
          {err ? <p className="text-xs text-red-400">{err}</p> : <p className="text-[11px] text-mute">Permitido: opacity, transform, filter, clip-path, color, background-color, box-shadow…</p>}
          <button className="sc-btn btn btn-ghost px-2 py-1 text-xs" disabled={!!err} onClick={() => save({ custom: draft })}>
            Usar estos keyframes
          </button>
        </>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button className="sc-btn btn btn-ghost px-2 py-1 text-xs" onClick={() => window.dispatchEvent(new Event("sc-enter-replay"))} disabled={t.kind === "none"}>
          ▶ Probar
        </button>
        {all[key] && (
          <button className="sc-btn btn btn-ghost px-2 py-1 text-xs" onClick={() => save(null)}>
            {scope === "room" ? "Usar la predeterminada" : "Quitar la predeterminada"}
          </button>
        )}
        {reducedMotion() && t.kind !== "gif" && <span className="text-[11px] text-mute">Tu sistema pide «reducir movimiento»: las animaciones están desactivadas.</span>}
      </div>
    </div>
  );
}
