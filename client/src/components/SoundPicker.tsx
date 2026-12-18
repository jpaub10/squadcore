// 🔔 Elegir un sonido: los del paquete, tonos extra, "ninguno" o uno propio (subido a este dispositivo).
import { useEffect, useState } from "react";
import { listCustomSounds, loopChoice, playChatSound, saveCustomSound, SFX_CHOICES, type Sfx } from "../lib/sounds";
import { toast } from "../lib/store";
import { Icon } from "./Icon";

let lib: { id: string; name: string }[] = [];
const libSubs = new Set<() => void>();
export async function refreshSoundLib() {
  lib = await listCustomSounds().catch(() => []);
  libSubs.forEach((f) => f());
}

export function SoundPicker({ value, onChange, fallback, ring = false, defaultLabel = "Predeterminado" }: { value?: string; onChange: (v: string) => void; fallback: Sfx; ring?: boolean; defaultLabel?: string }) {
  const [, force] = useState(0);
  const [stopper, setStopper] = useState<(() => void) | null>(null);
  useEffect(() => {
    const f = () => force((n) => n + 1);
    libSubs.add(f);
    if (!lib.length) void refreshSoundLib();
    return () => void libSubs.delete(f);
  }, []);
  useEffect(() => () => stopper?.(), [stopper]);
  const test = () => {
    if (stopper) {
      stopper();
      setStopper(null);
      return;
    }
    if (ring) {
      const stop = loopChoice(value, fallback, 2000, true);
      setStopper(() => stop);
      setTimeout(() => (stop(), setStopper(null)), 6000);
    } else void playChatSound(value, fallback, true);
  };
  const known = SFX_CHOICES.some(([k]) => k === (value || "")) || lib.some((s) => s.id === value);
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <select className="sc-input input w-auto! min-w-0 flex-1" value={value || ""} onChange={(e) => onChange(e.target.value)}>
        {SFX_CHOICES.map(([k, l]) => (
          <option key={k} value={k}>
            {k === "" ? defaultLabel : l}
          </option>
        ))}
        {lib.length > 0 && (
          <optgroup label="Mis sonidos">
            {lib.map((s) => (
              <option key={s.id} value={s.id}>
                🎵 {s.name.replace(/\.[a-z0-9]+$/i, "").slice(0, 40)}
              </option>
            ))}
          </optgroup>
        )}
        {!known && value && <option value={value}>🎵 Sonido de otro dispositivo</option>}
      </select>
      <button className="sc-btn btn btn-ghost px-2" title={stopper ? "Parar" : "Probar"} onClick={test}>
        <Icon name={stopper ? "stop" : "play"} />
      </button>
      <label className="sc-btn btn btn-ghost cursor-pointer px-2 text-xs" title={ring ? "Subir tono (mp3/ogg/wav, máx. 2 MB)" : "Subir sonido (mp3/ogg/wav, máx. 1 MB)"}>
        <Icon name="upload" />
        <input
          type="file"
          hidden
          accept="audio/*"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (!f) return;
            try {
              const id = await saveCustomSound(f, ring ? 2 : 1);
              await refreshSoundLib();
              onChange(id);
              if (!ring) void playChatSound(id, fallback, true);
            } catch (err) {
              toast(err instanceof Error ? err.message : String(err));
            }
          }}
        />
      </label>
    </div>
  );
}
