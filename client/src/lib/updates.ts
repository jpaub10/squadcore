// 🔄 Actualizaciones automáticas.
// - Web/PWA: el service worker descarga la versión nueva en segundo plano (revisa cada 20 min y al
//   volver a la app) y se aplica sola en un momento seguro: app en segundo plano, o 30 s sin tocar
//   nada y sin borrador escrito. Tras recargar, un aviso dice "Actualizado a vX".
// - Escritorio (Tauri): tauri-plugin-updater contra latest.json de GitHub Releases (firmado). Se
//   descarga sola; se instala al arrancar o cuando la ventana está en la bandeja / sin foco.
// - Android: no se puede instalar un APK sin que el usuario lo confirme → aviso con un toque.
import { isTauri } from "./api";

const REPO = "jpaub10/squadcore";
const isAndroid = /android/i.test(navigator.userAgent);
let lastInput = Date.now();
for (const ev of ["pointerdown", "keydown", "touchstart"]) window.addEventListener(ev, () => (lastInput = Date.now()), { passive: true });

// ---- aviso en la interfaz (Android / errores) ----
export type UpdateNotice = { version: string; url?: string; kind: "android" | "restart" | "done" } | null;
let notice: UpdateNotice = null;
const listeners = new Set<(n: UpdateNotice) => void>();
export function onUpdateNotice(fn: (n: UpdateNotice) => void) {
  listeners.add(fn);
  fn(notice);
  return () => listeners.delete(fn);
}
function setNotice(n: UpdateNotice) {
  notice = n;
  listeners.forEach((f) => f(n));
}
export function dismissNotice() {
  if (notice?.kind === "android") localStorage.setItem("sc_upd_dismissed", notice.version);
  setNotice(null);
}

/** ¿Es seguro recargar/reiniciar ya? (sin borrador, sin interacción reciente o en segundo plano) */
function safeNow() {
  if (document.visibilityState === "hidden") return true;
  const drafts = [...document.querySelectorAll<HTMLTextAreaElement | HTMLInputElement>("textarea, input[type=text], input:not([type])")].some((el) => el.value.trim() && el === document.activeElement);
  const typing = [...document.querySelectorAll<HTMLTextAreaElement>(".composer textarea")].some((t) => t.value.trim());
  return !drafts && !typing && Date.now() - lastInput > 30_000;
}
function whenSafe(run: () => void) {
  if (safeNow()) return run();
  const t = window.setInterval(() => {
    if (safeNow()) {
      window.clearInterval(t);
      run();
    }
  }, 5_000);
}

const newer = (a: string, b: string) => {
  const pa = a.replace(/^v/, "").split(".").map(Number);
  const pb = b.replace(/^v/, "").split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
};

export function initUpdates() {
  // "Actualizado a vX" tras aplicar una versión nueva
  const prev = localStorage.getItem("sc_ver");
  if (prev && prev !== __APP_VERSION__ && newer(__APP_VERSION__, prev)) window.setTimeout(() => setNotice({ version: __APP_VERSION__, kind: "done" }), 1500);
  localStorage.setItem("sc_ver", __APP_VERSION__);

  if (!isTauri) return initWeb();
  if (isAndroid) return initAndroid();
  initDesktop();
}

// ---------------- web ----------------
function initWeb() {
  if (!("serviceWorker" in navigator)) return;
  import("virtual:pwa-register").then(({ registerSW }) => {
    const updateSW = registerSW({
      immediate: true,
      onNeedRefresh() {
        whenSafe(() => updateSW(true));
      },
      onRegisteredSW(_url, reg) {
        if (!reg) return;
        window.setInterval(() => reg.update().catch(() => {}), 20 * 60_000);
        document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && reg.update().catch(() => {}));
      },
    });
  });
}

// ---------------- escritorio ----------------
async function initDesktop() {
  const { check } = await import("@tauri-apps/plugin-updater");
  const { relaunch } = await import("@tauri-apps/plugin-process");
  let busy = false;
  const run = async (startup: boolean) => {
    if (busy) return;
    busy = true;
    try {
      const upd = await check();
      if (!upd) return;
      await upd.download();
      const apply = async () => {
        await upd.install(); // Windows: el instalador pasivo cierra y vuelve a abrir la app
        await relaunch();
      };
      if (startup && Date.now() - lastInput > 5_000) return await apply();
      // ventana en la bandeja o sin foco y sin actividad → instalar; si no, al próximo arranque
      const t = window.setInterval(() => {
        if ((document.visibilityState === "hidden" || !document.hasFocus()) && Date.now() - lastInput > 120_000) {
          window.clearInterval(t);
          apply().catch(() => {});
        }
      }, 30_000);
      setNotice({ version: upd.version, kind: "restart" });
      restartNow = apply;
    } catch {
      /* sin conexión o sin latest.json: se reintenta más tarde */
    } finally {
      busy = false;
    }
  };
  window.setTimeout(() => run(true), 4_000);
  window.setInterval(() => run(false), 6 * 3_600_000);
}
let restartNow: (() => Promise<void>) | null = null;
export async function applyRestart() {
  await restartNow?.();
}

// ---------------- Android ----------------
async function initAndroid() {
  const check = async () => {
    try {
      const { getVersion } = await import("@tauri-apps/api/app");
      const current = await getVersion();
      const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { accept: "application/vnd.github+json" } });
      if (!r.ok) return;
      const rel = await r.json();
      const latest = String(rel.tag_name || "");
      const apk = (rel.assets || []).find((a: any) => /\.apk$/i.test(a.name));
      if (!latest || !apk || !newer(latest, current)) return;
      if (localStorage.getItem("sc_upd_dismissed") === latest) return;
      setNotice({ version: latest.replace(/^v/, ""), url: apk.browser_download_url, kind: "android" });
    } catch {
      /* sin conexión */
    }
  };
  window.setTimeout(check, 6_000);
  window.setInterval(check, 6 * 3_600_000);
}

export async function openUpdate(url: string) {
  try {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(url);
  } catch {
    window.open(url, "_blank");
  }
}
