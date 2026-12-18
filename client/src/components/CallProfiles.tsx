// 🎚️ Perfiles de llamada + ajustes avanzados de audio y video (para los quisquillosos).
import { useEffect, useRef, useState } from "react";
import { BUILTIN_PROFILES, PROFILE_KEYS, saveSettings, type CallProfile, type VoiceSettings } from "../lib/voice";
import { Icon } from "./Icon";

const KEY = "sc_call_profiles";
const loadCustom = (): CallProfile[] => {
  try {
    return JSON.parse(localStorage.getItem(KEY) || "[]");
  } catch {
    return [];
  }
};
const pick = (s: VoiceSettings) => Object.fromEntries(PROFILE_KEYS.map((k) => [k, s[k]])) as Partial<VoiceSettings>;

export function CallProfiles({ s }: { s: VoiceSettings }) {
  const [custom, setCustom] = useState<CallProfile[]>(loadCustom);
  const [adv, setAdv] = useState(false);
  const all = [...BUILTIN_PROFILES, ...custom];
  const save = (l: CallProfile[]) => {
    localStorage.setItem(KEY, JSON.stringify(l));
    setCustom(l);
  };
  const apply = (p: CallProfile) => saveSettings({ ...p.s, profile: p.name });
  const set = (patch: Partial<VoiceSettings>) => saveSettings({ ...patch, profile: "" });
  const cur = all.find((p) => p.name === s.profile);
  const dirty = !cur || PROFILE_KEYS.some((k) => k in cur.s && (cur.s as any)[k] !== s[k]);

  return (
    <div className="space-y-2 rounded-lg border border-line p-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="font-medium">Perfil</span>
        <select className="sc-input input w-auto! min-w-0 flex-1 py-1" value={cur && !dirty ? cur.name : ""} onChange={(e) => e.target.value && apply(all.find((p) => p.name === e.target.value)!)}>
          {(!cur || dirty) && <option value="">Personalizado (sin guardar)</option>}
          {all.map((p) => (
            <option key={p.name} value={p.name}>
              {p.builtin ? "" : "★ "}
              {p.name}
            </option>
          ))}
        </select>
        <button
          className="sc-btn btn btn-ghost py-1 text-xs"
          title="Guardar los ajustes actuales como perfil"
          onClick={() => {
            const name = prompt("Nombre del perfil", cur && !cur.builtin ? cur.name : "Mi perfil")?.trim().slice(0, 40);
            if (!name) return;
            if (BUILTIN_PROFILES.some((b) => b.name === name)) return alert("Ese nombre es de un perfil incluido; elige otro.");
            save([...custom.filter((c) => c.name !== name), { name, s: pick(s) }]);
            saveSettings({ profile: name });
          }}
        >
          <Icon name="save" /> Guardar
        </button>
        {cur && !cur.builtin && (
          <button className="sc-btn btn btn-ghost py-1 text-xs text-red-400" onClick={() => confirm(`¿Borrar el perfil "${cur.name}"?`) && save(custom.filter((c) => c.name !== cur.name))}>
            <Icon name="trash" />
          </button>
        )}
      </div>
      <button className="flex w-full items-center gap-1 text-left text-xs text-accent" onClick={() => setAdv(!adv)}>
        <Icon name={adv ? "up" : "down"} /> Ajustes avanzados de audio y video
      </button>
      {adv && (
        <div className="space-y-3 pt-1">
          <MicMeter gateDb={s.gateDb} />
          <Group title="🎙️ Micrófono">
            <Range label="Ganancia" min={0} max={3} step={0.05} v={s.micGain} fmt={(x) => `${Math.round(x * 100)}%`} on={(x) => set({ micGain: x })} />
            <Range label="Puerta de ruido" min={-100} max={-20} step={1} v={s.gateDb} fmt={(x) => (x <= -100 ? "apagada" : `${x} dB`)} on={(x) => set({ gateDb: x })} />
            <Chk label="Filtro de graves (quita zumbidos y golpes al escritorio)" v={s.highpass} on={(x) => set({ highpass: x })} />
            <Chk label="Compresor (voz pareja, sin picos)" v={s.compressor} on={(x) => set({ compressor: x })} />
            <Range label="Sensibilidad del aro «hablando»" min={0.004} max={0.08} step={0.002} v={s.vadLevel} fmt={(x) => (x < 0.012 ? "muy alta" : x < 0.025 ? "normal" : x < 0.05 ? "baja" : "muy baja")} on={(x) => set({ vadLevel: x })} />
          </Group>
          <Group title="📡 Transmisión de voz (Opus)">
            <Sel label="Calidad" v={s.voiceKbps} opts={[[24, "24 kbps (datos)"], [32, "32 kbps"], [48, "48 kbps"], [64, "64 kbps (normal)"], [96, "96 kbps"], [128, "128 kbps (estudio)"]]} on={(x) => set({ voiceKbps: Number(x) })} />
            <Chk label="Corrección de pérdidas (FEC): menos cortes con mala red" v={s.fec} on={(x) => set({ fec: x })} />
            <Chk label="No enviar silencio (DTX): ahorra datos" v={s.dtx} on={(x) => set({ dtx: x })} />
          </Group>
          <Group title="🔊 Salida">
            <Range label="Volumen general" min={0} max={1} step={0.05} v={s.outVolume} fmt={(x) => `${Math.round(x * 100)}%`} on={(x) => saveSettings({ outVolume: x })} />
          </Group>
          <Group title="📷 Cámara">
            <Sel label="Resolución" v={s.camHeight} opts={[[360, "360p"], [480, "480p"], [720, "720p HD"], [1080, "1080p Full HD"]]} on={(x) => set({ camHeight: Number(x) })} />
            <Sel label="Cuadros por segundo" v={s.camFps} opts={[[15, "15 fps"], [24, "24 fps"], [30, "30 fps"], [60, "60 fps"]]} on={(x) => set({ camFps: Number(x) })} />
            <Sel label="Bitrate" v={s.camKbps} opts={[[0, "automático"], [300, "300 kbps"], [600, "600 kbps"], [1200, "1.2 Mbps"], [2500, "2.5 Mbps"], [4000, "4 Mbps"]]} on={(x) => set({ camKbps: Number(x) })} />
            <Sel label="Códec preferido" v={s.codec} opts={[["auto", "automático (H.264 por hardware)"], ["h264", "H.264"], ["vp8", "VP8"], ["vp9", "VP9"], ["av1", "AV1"]]} on={(x) => set({ codec: x as VoiceSettings["codec"] })} />
            <Sel label="Si la red empeora" v={s.degradation} opts={[["balanced", "equilibrar"], ["maintain-framerate", "mantener fluidez"], ["maintain-resolution", "mantener nitidez"]]} on={(x) => set({ degradation: x as VoiceSettings["degradation"] })} />
            <Chk label="Verme en espejo" v={s.mirror} on={(x) => saveSettings({ mirror: x })} />
          </Group>
        </div>
      )}
    </div>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <div className="text-xs font-semibold text-mute">{title}</div>
      {children}
    </div>
  );
}
function Range({ label, min, max, step, v, fmt, on }: { label: string; min: number; max: number; step: number; v: number; fmt: (x: number) => string; on: (x: number) => void }) {
  return (
    <label className="flex items-center gap-2 text-xs">
      <span className="w-36 shrink-0">{label}</span>
      <input type="range" className="min-w-0 flex-1" min={min} max={max} step={step} value={v} onChange={(e) => on(Number(e.target.value))} />
      <span className="w-16 shrink-0 text-right tabular-nums">{fmt(v)}</span>
    </label>
  );
}
function Chk({ label, v, on }: { label: string; v: boolean; on: (x: boolean) => void }) {
  return (
    <label className="flex items-center gap-2 text-xs">
      <input type="checkbox" checked={v} onChange={(e) => on(e.target.checked)} /> {label}
    </label>
  );
}
function Sel({ label, v, opts, on }: { label: string; v: string | number; opts: [string | number, string][]; on: (x: string) => void }) {
  return (
    <label className="flex items-center gap-2 text-xs">
      <span className="w-36 shrink-0">{label}</span>
      <select className="sc-input input w-auto! min-w-0 flex-1 py-1 text-xs" value={v} onChange={(e) => on(e.target.value)}>
        {opts.map(([k, l]) => (
          <option key={k} value={k}>
            {l}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Prueba de micrófono: nivel en vivo con la marca de la puerta de ruido. */
function MicMeter({ gateDb }: { gateDb: number }) {
  const [on, setOn] = useState(false);
  const [db, setDb] = useState(-100);
  const stop = useRef<() => void>(() => {});
  useEffect(() => {
    if (!on) return;
    let raf = 0;
    let stream: MediaStream | null = null;
    let ac: AudioContext | null = null;
    void navigator.mediaDevices
      .getUserMedia({ audio: true })
      .then((s) => {
        stream = s;
        ac = new AudioContext();
        const an = ac.createAnalyser();
        an.fftSize = 1024;
        ac.createMediaStreamSource(s).connect(an);
        const buf = new Float32Array(an.fftSize);
        const loop = () => {
          an.getFloatTimeDomainData(buf);
          let sum = 0;
          for (const v of buf) sum += v * v;
          setDb(Math.max(-100, 20 * Math.log10(Math.sqrt(sum / buf.length) + 1e-9)));
          raf = requestAnimationFrame(loop);
        };
        loop();
      })
      .catch(() => setOn(false));
    stop.current = () => {
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((t) => t.stop());
      void ac?.close();
    };
    return () => stop.current();
  }, [on]);
  const pct = (x: number) => `${Math.min(100, Math.max(0, ((x + 100) / 100) * 100))}%`;
  return (
    <div className="flex items-center gap-2 text-xs">
      <button className="sc-btn btn btn-ghost py-1 text-xs" onClick={() => setOn(!on)}>
        <Icon name={on ? "stop" : "mic"} /> {on ? "Detener" : "Probar micro"}
      </button>
      <div className="relative h-3 flex-1 overflow-hidden rounded-full bg-panel2">
        <div className={`h-full transition-[width] duration-75 ${db > gateDb ? "bg-green-500" : "bg-yellow-500/60"}`} style={{ width: on ? pct(db) : "0%" }} />
        {gateDb > -100 && <div className="absolute top-0 h-full w-0.5 bg-red-400" style={{ left: pct(gateDb) }} title="Puerta de ruido" />}
      </div>
      <span className="w-14 text-right tabular-nums">{on ? `${Math.round(db)} dB` : ""}</span>
    </div>
  );
}
