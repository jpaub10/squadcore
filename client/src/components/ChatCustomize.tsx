// 🎨 Personalizar un chat: apodo del contacto, sonido propio, colores, privacidad de avisos…
import { useState } from "react";
import { playChatSound, saveCustomSound, SFX_CHOICES } from "../lib/sounds";
import { getState, toast, updatePrefs, useApp } from "../lib/store";
import type { ChatPrefs, Room } from "../lib/types";
import { Icon } from "./Icon";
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
  const isCustom = cp.sound?.startsWith("custom:");
  return (
    <Modal title="Personalizar este chat" onClose={onClose}>
      <div className="space-y-4 text-sm">
        {other && (
          <label className="block">
            <span className="mb-1 block font-medium">Apodo del contacto</span>
            <span className="flex gap-1.5">
              <input className="input" placeholder={users[other]?.display_name} value={alias} maxLength={40} onChange={(e) => saveAlias(e.target.value)} />
            </span>
            <span className="mt-0.5 block text-xs text-mute">Solo lo ves tú. Vacío = su nombre real.</span>
          </label>
        )}
        <div>
          <span className="mb-1 block font-medium">Sonido de los mensajes</span>
          <div className="flex flex-wrap items-center gap-1.5">
            <select className="input w-auto! min-w-0 flex-1" value={isCustom ? "custom" : cp.sound || ""} onChange={(e) => e.target.value !== "custom" && set({ sound: e.target.value })}>
              {SFX_CHOICES.map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
              {isCustom && <option value="custom">Tu sonido</option>}
            </select>
            <button className="btn btn-ghost px-2" title="Probar" onClick={() => void playChatSound(cp.sound, "receive", true)}>
              <Icon name="play" />
            </button>
            <label className="btn btn-ghost cursor-pointer text-xs">
              <Icon name="upload" /> Subir sonido
              <input
                type="file"
                hidden
                accept="audio/*"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  try {
                    const id = await saveCustomSound(f);
                    set({ sound: id });
                    void playChatSound(id, "receive", true);
                  } catch (err) {
                    toast(err instanceof Error ? err.message : String(err));
                  }
                }}
              />
            </label>
          </div>
          <span className="mt-0.5 block text-xs text-mute">Tu sonido (mp3/ogg/wav, máx. 1 MB y 4 s) se guarda en este dispositivo.</span>
        </div>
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
