// ⚡ Opciones de rendimiento (por dispositivo).
//   auto      → detecta equipos modestos / "ahorro de datos" y elige solo
//   quality   → todo activado
//   balanced  → sin desenfoques caros
//   saver     → sin animaciones, sin fondo animado, sin desenfoques, imágenes más livianas
// Cada opción también se puede ajustar a mano.
export interface PerfPrefs {
  mode: "auto" | "quality" | "balanced" | "saver" | "custom";
  anim: boolean;
  chatFx: boolean;
  blur: boolean;
  prefetch: "always" | "wifi" | "never";
  imgMax: number;
  stats: boolean;
}
const KEY = "sc_perf";
const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean; type?: string; effectiveType?: string } };

export function lowEnd(): boolean {
  return (nav.hardwareConcurrency || 8) <= 4 || (nav.deviceMemory || 8) <= 3 || !!nav.connection?.saveData;
}

const PRESETS: Record<"quality" | "balanced" | "saver", Omit<PerfPrefs, "mode" | "stats">> = {
  quality: { anim: true, chatFx: true, blur: true, prefetch: "always", imgMax: 2560 },
  balanced: { anim: true, chatFx: true, blur: false, prefetch: "always", imgMax: 1920 },
  saver: { anim: false, chatFx: false, blur: false, prefetch: "wifi", imgMax: 1280 },
};

export function perfPrefs(): PerfPrefs {
  let saved: Partial<PerfPrefs> = {};
  try {
    saved = JSON.parse(localStorage.getItem(KEY) || "{}");
  } catch {
    /* */
  }
  const mode = saved.mode || "auto";
  if (mode === "custom") return { ...PRESETS.quality, stats: false, ...saved, mode };
  const preset = mode === "auto" ? (lowEnd() ? "saver" : "quality") : mode;
  return { ...PRESETS[preset], mode, stats: !!saved.stats };
}

export function setPerfPrefs(p: Partial<PerfPrefs>) {
  const cur = perfPrefs();
  // tocar una opción suelta = modo personalizado
  const next = { ...cur, ...p, mode: p.mode ?? (Object.keys(p).some((k) => k !== "stats") ? "custom" : cur.mode) };
  localStorage.setItem(KEY, JSON.stringify(next.mode === "custom" ? next : { mode: next.mode, stats: next.stats }));
  applyPerf();
}

export function applyPerf() {
  const p = perfPrefs();
  const h = document.documentElement.classList;
  h.toggle("sc-lite", !p.anim);
  h.toggle("sc-nofx", !p.chatFx);
  h.toggle("sc-noblur", !p.blur);
  toggleStats(p.stats);
}

/** ¿Precargar ya las imágenes que llegan? (con "solo wifi", no en datos móviles) */
export function shouldPrefetch(): boolean {
  const p = perfPrefs().prefetch;
  if (p === "never") return false;
  if (p === "wifi") return nav.connection?.type ? nav.connection.type === "wifi" || nav.connection.type === "ethernet" : !nav.connection?.saveData;
  return true;
}

// ---------------- monitor (FPS / memoria / almacenamiento) ----------------
let statsEl: HTMLDivElement | null = null;
let raf = 0;
function toggleStats(on: boolean) {
  if (!on) {
    cancelAnimationFrame(raf);
    statsEl?.remove();
    statsEl = null;
    return;
  }
  if (statsEl) return;
  statsEl = document.createElement("div");
  statsEl.className = "sc-perf-hud";
  document.body.appendChild(statsEl);
  let frames = 0;
  let last = performance.now();
  let worst = 0;
  let prev = last;
  const loop = (t: number) => {
    frames++;
    worst = Math.max(worst, t - prev);
    prev = t;
    if (t - last >= 1000) {
      const mem = (performance as any).memory?.usedJSHeapSize;
      const v = (globalThis as any).__scVoice?.state?.();
      const rtt = v ? Object.values(v.peers || {}).map((p: any) => p.quality?.rtt || 0) : [];
      statsEl!.textContent = `${Math.round((frames * 1000) / (t - last))} fps · peor ${Math.round(worst)} ms${mem ? ` · ${Math.round(mem / 1048576)} MB` : ""} · ${document.getElementsByTagName("*").length} nodos${rtt.length ? ` · ping ${Math.max(...rtt)} ms` : ""}`;
      frames = 0;
      worst = 0;
      last = t;
    }
    raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);
}

export async function storageUsage(): Promise<{ used: number; quota: number } | null> {
  const e = await navigator.storage?.estimate?.().catch(() => null);
  return e ? { used: e.usage || 0, quota: e.quota || 0 } : null;
}

/** Borra cachés regenerables (imágenes P2P ya vistas, caché del service worker). No toca mensajes ni llaves. */
export async function clearCaches(): Promise<void> {
  if ("caches" in window) for (const k of await caches.keys()) if (!/precache/.test(k)) await caches.delete(k);
  await new Promise<void>((res) => {
    const r = indexedDB.open("sc-p2p", 1);
    r.onsuccess = () => {
      try {
        const tx = r.result.transaction("files", "readwrite");
        tx.objectStore("files").clear();
        tx.oncomplete = () => res();
        tx.onerror = () => res();
      } catch {
        res();
      }
    };
    r.onerror = () => res();
  });
}
