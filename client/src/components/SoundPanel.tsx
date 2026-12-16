// 🃏 Ajustes de sonidos (estilo mesa de póker)
import { useState } from "react";
import { playSfx, setSoundPrefs, soundPrefs, type Sfx } from "../lib/sounds";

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
      <div className="flex flex-wrap gap-1.5">
        {SAMPLES.map(([s, label]) => (
          <button key={s} className="btn btn-ghost px-2 py-1 text-xs" disabled={!p.on} onClick={() => playSfx(s, true)}>
            ▶ {label}
          </button>
        ))}
      </div>
      <p className="text-xs text-mute">En «No molestar» no suenan (salvo los de una llamada en la que estás).</p>
    </div>
  );
}
