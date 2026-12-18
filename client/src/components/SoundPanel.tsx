// 🃏 Ajustes de sonidos (estilo mesa de póker)
import { useEffect, useState } from "react";
import { deleteCustomSound, listCustomSounds, playSfx, setSoundPrefs, soundPrefs, type Sfx } from "../lib/sounds";
import { refreshSoundLib, SoundPicker } from "./SoundPicker";

const SAMPLES: [Sfx, string][] = [
  ["send", "Enviar"],
  ["receive", "Recibir"],
  ["mention", "Mención"],
  ["notify", "Otro chat"],
  ["react", "Reacción"],
  ["join", "Entra a llamada"],
  ["leave", "Sale de llamada"],
  ["mute", "Silenciar"],
  ["ring", "Te llaman"],
  ["dial", "Llamando"],
  ["rec", "Grabación"],
];

export function SoundPanel() {
  const [p, setP] = useState(soundPrefs());
  const set = (patch: Partial<typeof p>) => {
    setSoundPrefs(patch);
    setP(soundPrefs());
  };
  return (
    <div className="space-y-3 text-sm">
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={p.on} onChange={(e) => set({ on: e.target.checked })} /> Sonidos de la app (fichas, cartas y barajas de póker)
      </label>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={p.chat} disabled={!p.on} onChange={(e) => set({ chat: e.target.checked })} /> Sonar al enviar y recibir en el chat abierto
      </label>
      <div className="flex flex-wrap gap-1.5">
        {(
          [
            ["mesa", "🎰 Mesa de póker", "fichas de arcilla, cartas, barajas"],
            ["retro", "📱 Clásico de celular", "como los póker de los teléfonos de antes"],
          ] as const
        ).map(([k, l, h]) => (
          <button key={k} className={`rounded-lg border px-3 py-1.5 text-left ${(p.pack || "mesa") === k ? "border-accent bg-accent/10" : "border-line hover:bg-panel2"}`} disabled={!p.on} onClick={() => (set({ pack: k }), setTimeout(() => playSfx("ring", true), 50))}>
            <span className="block">{l}</span>
            <span className="block text-[11px] text-mute">{h}</span>
          </button>
        ))}
      </div>
      <label className="flex items-center gap-3">
        Volumen
        <input type="range" min={0} max={100} value={Math.round(p.volume * 100)} disabled={!p.on} onChange={(e) => set({ volume: Number(e.target.value) / 100 })} onPointerUp={() => playSfx("send")} />
        {Math.round(p.volume * 100)}%
      </label>
      <div className="space-y-2 rounded-lg border border-line p-2">
        <div className="font-medium">🔔 Sonidos de notificación</div>
        {(
          [
            ["msg", "Mensajes", "notify", false],
            ["mention", "Cuando te mencionan", "mention", false],
            ["group", "Mensajes en grupos", "notify", false],
            ["ring", "Tono de llamada", "ring", true],
          ] as const
        ).map(([k, label, fb, ring]) => (
          <div key={k}>
            <span className="mb-0.5 block text-xs text-mute">{label}</span>
            <SoundPicker value={p[k]} onChange={(v) => set({ [k]: v })} fallback={fb} ring={ring} defaultLabel={k === "group" ? "Igual que «Mensajes»" : "El del paquete"} />
          </div>
        ))}
        <p className="text-[11px] text-mute">Para un contacto o grupo en especial: abre el chat → «Personalizar chat». Ahí eliges su sonido de mensajes y su tono de llamada.</p>
        <MySounds />
      </div>
      <div className="flex flex-wrap gap-1.5">
        {SAMPLES.map(([s, label]) => (
          <button key={s} className="sc-btn btn btn-ghost px-2 py-1 text-xs" disabled={!p.on} onClick={() => playSfx(s, true)}>
            ▶ {label}
          </button>
        ))}
      </div>
      <p className="text-xs text-mute">En «No molestar» no suenan (salvo los de una llamada en la que estás).</p>
    </div>
  );
}

/** Mis sonidos subidos (en este dispositivo): borrar los que ya no uso. */
function MySounds() {
  const [list, setList] = useState<{ id: string; name: string }[]>([]);
  const load = () => void listCustomSounds().then(setList);
  useEffect(load, []);
  if (!list.length) return null;
  return (
    <details className="text-xs">
      <summary className="cursor-pointer text-mute">Mis sonidos subidos ({list.length})</summary>
      <div className="mt-1 space-y-1">
        {list.map((s) => (
          <div key={s.id} className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate">🎵 {s.name}</span>
            <button
              className="text-red-400 hover:underline"
              onClick={async () => {
                await deleteCustomSound(s.id);
                await refreshSoundLib();
                load();
              }}
            >
              borrar
            </button>
          </div>
        ))}
      </div>
    </details>
  );
}
