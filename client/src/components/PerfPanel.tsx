// ⚡ Ajustes avanzados de rendimiento (por dispositivo).
import { useEffect, useState } from "react";
import { clearCaches, lowEnd, perfPrefs, setPerfPrefs, storageUsage, type PerfPrefs } from "../lib/perf";
import { toast } from "../lib/store";
import { Icon } from "./Icon";

const MODES: [PerfPrefs["mode"], string, string][] = [
  ["auto", "Automático", "elige según tu equipo"],
  ["quality", "Máxima calidad", "todo activado"],
  ["balanced", "Equilibrado", "sin desenfoques"],
  ["saver", "Ahorro / juego", "lo más liviano"],
];
const mb = (b: number) => (b > 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.round(b / 1e6)} MB`);

export function PerfPanel() {
  const [p, setP] = useState(perfPrefs());
  const [usage, setUsage] = useState<{ used: number; quota: number } | null>(null);
  useEffect(() => void storageUsage().then(setUsage), []);
  const set = (x: Partial<PerfPrefs>) => {
    setPerfPrefs(x);
    setP(perfPrefs());
  };
  const Toggle = ({ k, label, hint }: { k: "anim" | "chatFx" | "blur" | "stats"; label: string; hint: string }) => (
    <label className="flex items-start gap-2">
      <input type="checkbox" className="mt-1" checked={p[k]} onChange={(e) => set({ [k]: e.target.checked })} />
      <span>
        {label}
        <span className="block text-xs text-mute">{hint}</span>
      </span>
    </label>
  );
  return (
    <div className="space-y-4 text-sm">
      <div className="grid grid-cols-2 gap-1.5 md:grid-cols-4">
        {MODES.map(([m, label, hint]) => (
          <button key={m} className={`rounded-lg border p-2 text-left ${p.mode === m ? "border-accent bg-accent/10" : "border-line hover:bg-panel2"}`} onClick={() => set({ mode: m })}>
            <div className="font-medium">{label}</div>
            <div className="text-[11px] text-mute">{m === "auto" ? (lowEnd() ? "→ ahorro (equipo modesto)" : "→ máxima calidad") : hint}</div>
          </button>
        ))}
      </div>
      {p.mode === "custom" && <p className="text-xs text-accent">Modo personalizado</p>}
      <div className="space-y-2">
        <Toggle k="anim" label="Animaciones" hint="Transiciones, burbujas que aparecen, marcos animados. Apagarlas libera CPU mientras juegas." />
        <Toggle k="chatFx" label="Fondo animado del chat" hint="Luces y dibujitos detrás de los mensajes." />
        <Toggle k="blur" label="Efectos de vidrio (desenfoque)" hint="Bonitos pero caros para la GPU en equipos modestos." />
        <label className="flex items-center gap-2">
          Precargar imágenes que llegan
          <select className="sc-input input w-auto! py-1" value={p.prefetch} onChange={(e) => set({ prefetch: e.target.value as PerfPrefs["prefetch"] })}>
            <option value="always">siempre</option>
            <option value="wifi">solo con Wi-Fi</option>
            <option value="never">al abrirlas</option>
          </select>
        </label>
        <label className="flex items-center gap-2">
          Calidad de las fotos que envías
          <select className="sc-input input w-auto! py-1" value={p.imgMax} onChange={(e) => set({ imgMax: Number(e.target.value) })}>
            <option value={2560}>alta (2560 px)</option>
            <option value={1920}>media (1920 px)</option>
            <option value={1280}>liviana (1280 px)</option>
          </select>
        </label>
        <Toggle k="stats" label="Monitor de rendimiento" hint="Muestra FPS, memoria, nodos y ping de la llamada abajo a la izquierda." />
      </div>
      <div className="flex flex-wrap items-center gap-2 rounded-lg bg-panel2/50 p-2">
        <span className="flex-1 text-xs text-mute">{usage ? `Almacenamiento usado en este dispositivo: ${mb(usage.used)} de ${mb(usage.quota)}` : "Almacenamiento: —"}</span>
        <button
          className="sc-btn btn btn-ghost py-1 text-xs"
          onClick={async () => {
            await clearCaches();
            setUsage(await storageUsage());
            toast("🧹 Caché limpia (las imágenes se vuelven a bajar al abrirlas)");
          }}
        >
          <Icon name="trash" /> Limpiar caché
        </button>
      </div>
    </div>
  );
}
