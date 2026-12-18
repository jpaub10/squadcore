// 📤 Recibir lo que otras apps comparten con SquadCore (Instagram, Reels, galería, navegador…).
// Fuentes:
//  - PWA: manifest share_target (POST) → service worker guarda los archivos en la caché local
//    "sc-share-v1" y abre /share-target?title&text&url&files=N (ver sw.ts). Si el SW no lo atendió,
//    el servidor redirige con solo el texto (server/src/share.rs).
//  - APK (Tauri v2 Android): MainActivity recibe ACTION_SEND / SEND_MULTIPLE y lo deja en
//    window.SCShare (ver src-tauri/android/ScShare.kt); avisa con el evento "sc-share".
// Lo compartido queda pendiente aquí hasta que la app está desbloqueada y el usuario elige el chat.

export interface SharedPayload {
  text: string;
  files: File[];
  /** el servidor recibió el POST sin service worker: los archivos se perdieron */
  lostFiles?: boolean;
}

type AndroidShare = { take?: () => string };
const SHARE_CACHE = "sc-share-v1";

let pending: SharedPayload | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export function pendingShare() {
  return pending;
}
export function onShare(fn: () => void) {
  subs.add(fn);
  return () => void subs.delete(fn);
}
export function clearShare() {
  pending = null;
  emit();
}

function joinText(parts: (string | null | undefined)[]): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of parts) {
    const t = (p || "").trim();
    if (!t || seen.has(t)) continue;
    // Instagram suele mandar el enlace dentro de "text" y también en "url": no duplicarlo
    if (out.some((o) => o.includes(t))) continue;
    seen.add(t);
    out.push(t);
  }
  return out.join("\n").slice(0, 4000);
}

function set(p: SharedPayload) {
  if (!p.text && !p.files.length && !p.lostFiles) return;
  pending = p;
  emit();
}

async function fromWeb() {
  if (location.pathname !== "/share-target") return;
  const q = new URLSearchParams(location.search);
  // limpiar la URL ya (no reabrir el selector al recargar)
  history.replaceState(history.state, "", "/");
  const files: File[] = [];
  const n = Math.min(10, Number(q.get("files") || 0));
  if (n > 0 && "caches" in window) {
    try {
      const cache = await caches.open(SHARE_CACHE);
      const meta = (await (await cache.match("/__share/meta"))?.json().catch(() => [])) as { name: string; type: string }[];
      for (let i = 0; i < n; i++) {
        const r = await cache.match(`/__share/${i}`);
        if (!r) continue;
        const b = await r.blob();
        files.push(new File([b], meta?.[i]?.name || `compartido-${i}`, { type: meta?.[i]?.type || b.type }));
      }
      await caches.delete(SHARE_CACHE);
    } catch {
      /* caché no disponible */
    }
  }
  set({ text: joinText([q.get("title"), q.get("text"), q.get("url")]), files, lostFiles: q.get("nofiles") === "1" || undefined });
}

function b64ToFile(b64: string, name: string, type: string): File {
  const bin = atob(b64);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return new File([u8], name, { type });
}

function fromAndroid() {
  const B = (window as unknown as { SCShare?: AndroidShare }).SCShare;
  if (!B?.take) return;
  try {
    const raw = B.take();
    if (!raw) return;
    const d = JSON.parse(raw) as { text?: string; subject?: string; files?: { name: string; type: string; b64: string }[]; skipped?: number };
    const files = (d.files || []).map((f) => b64ToFile(f.b64, f.name, f.type));
    set({ text: joinText([d.subject, d.text]), files, lostFiles: (d.skipped || 0) > 0 || undefined });
  } catch {
    /* JSON inválido: se ignora */
  }
}

let started = false;
export function initShare() {
  if (started) return;
  started = true;
  void fromWeb();
  fromAndroid();
  // APK ya abierta: Android avisa cuando llega otro "Compartir"
  window.addEventListener("sc-share", fromAndroid);
  // por si el puente nativo se inyecta un poco después de cargar la página
  window.setTimeout(fromAndroid, 1500);
}
