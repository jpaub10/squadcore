// 🔄 Actualizaciones automáticas.
// - Web/PWA: el service worker descarga la versión nueva en segundo plano (revisa cada 20 min y al
//   volver a la app) y se aplica sola en un momento seguro: app en segundo plano, o 30 s sin tocar
//   nada y sin borrador escrito. Tras recargar, un aviso dice "Actualizado a vX".
// - Escritorio (Tauri): tauri-plugin-updater contra latest.json de GitHub Releases (firmado). Se
//   descarga sola; se instala al arrancar o cuando la ventana está en la bandeja / sin foco.
// - Android: con la casilla "Permitir de esta fuente" activada una vez, se descarga e instala sola
//   (Android 12+ sin confirmar). APKs anteriores a 1.5.0: aviso con un toque.
import { isTauri } from "./api";

const REPO = "jpaub10/squadcore";
const isAndroid = /android/i.test(navigator.userAgent);
let lastInput = Date.now();
for (const ev of ["pointerdown", "keydown", "touchstart"]) window.addEventListener(ev, () => (lastInput = Date.now()), { passive: true });

// ---- aviso en la interfaz (Android / errores) ----
export type UpdateNotice = {
  version: string;
  url?: string;
  kind: "android" | "android-perm" | "android-dl" | "android-ready" | "restart" | "done" | "coming" | "web-ready";
  pct?: number;
  silent?: boolean;
} | null;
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
  if (notice?.kind === "android" || notice?.kind === "android-perm") {
    if (notice.version) localStorage.setItem("sc_upd_dismissed", "v" + notice.version);
    localStorage.setItem("sc_autoupd_asked", "1");
  }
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

// ---------------- ⚡ aviso en caliente ----------------
// El servidor manda su versión en cada saludo del WebSocket. Cuando Render publica una nueva, todos se
// reconectan y se enteran AL MOMENTO (sin cerrar la app ni esperar horas): la web se actualiza con un
// toque y el escritorio / Android buscan el instalador cada 90 s hasta que GitHub lo publique.
let hotStarted = "";
let fastCheck: (() => unknown) | null = null;
let webUpdate: (() => void) | null = null;
let webReg: ServiceWorkerRegistration | null = null;
export function onServerVersion(v: unknown) {
  if (typeof v !== "string" || !/^\d+\.\d+\.\d+$/.test(v) || !newer(v, __APP_VERSION__) || hotStarted === v) return;
  hotStarted = v;
  if (!notice || notice.kind === "done") setNotice({ version: v, kind: "coming" });
  if (!isTauri) {
    webReg?.update().catch(() => {});
    return;
  }
  // escritorio / Android: el instalador tarda unos minutos en compilarse en GitHub
  const started = Date.now();
  const t = window.setInterval(() => {
    if (Date.now() - started > 3 * 3_600_000 || (notice && notice.kind !== "coming")) return window.clearInterval(t);
    void fastCheck?.();
  }, 90_000);
  void fastCheck?.();
}
/** Web: aplicar ya la versión nueva (recarga en un segundo, sin cerrar nada). */
export function applyWebUpdate() {
  if (webUpdate) webUpdate();
  else location.reload();
}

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
        webUpdate = () => void updateSW(true);
        setNotice({ version: hotStarted || "nueva", kind: "web-ready" });
        // si nadie toca el botón, se aplica sola en un momento seguro
        whenSafe(() => updateSW(true));
      },
      onRegisteredSW(_url, reg) {
        if (!reg) return;
        webReg = reg;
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
  fastCheck = () => run(false);
  window.setTimeout(() => run(true), 4_000);
  window.setInterval(() => run(false), 30 * 60_000);
}
let restartNow: (() => Promise<void>) | null = null;
export async function applyRestart() {
  await restartNow?.();
}

// ---------------- Android ----------------
// ---------------- Android ----------------
// Con el APK ≥ 1.5.0 la app trae un puente nativo (window.SCAndroid, ver ScUpdater.kt):
//  1) el usuario activa UNA vez la casilla "Permitir de esta fuente" (la app abre esa pantalla);
//  2) cada versión nueva se descarga sola en segundo plano y se verifica;
//  3) Android 12+: se instala sola al dejar la app en segundo plano (sin confirmar); al terminar
//     llega la notificación "SquadCore se actualizó". Android < 12: un toque en el diálogo de Android.
// Sin el puente (APK antiguo) → aviso con enlace al APK, como antes.
type ScAndroid = {
  silent(): boolean;
  canInstall(): boolean;
  openInstallSettings(): void;
  download(url: string): boolean;
  install(): boolean;
  ready(): string;
};
const bridge = (): ScAndroid | undefined => (window as any).SCAndroid;

/** Abre la pantalla de Android con la casilla "Permitir de esta fuente". */
export function enableAutoInstall() {
  localStorage.setItem("sc_autoupd_asked", "1");
  bridge()?.openInstallSettings();
}
/** Instala ya la versión descargada (la app se cierra y vuelve actualizada). */
export function installNow() {
  bridge()?.install();
}
/** ¿Este APK puede auto-actualizarse y ya tiene la casilla activada? */
export function autoUpdateState(): "on" | "off" | "unsupported" {
  const A = bridge();
  if (!A) return "unsupported";
  return A.canInstall() ? "on" : "off";
}

async function initAndroid() {
  const A = bridge();
  let pending: { version: string; url: string } | null = null;
  let readyVer = "";
  let installing = false;
  let lastCheck = 0;

  const onReady = (v: string) => {
    readyVer = v;
    setNotice({ kind: "android-ready", version: v, silent: !!A?.silent() });
  };

  const check = async () => {
    lastCheck = Date.now();
    try {
      const { getVersion } = await import("@tauri-apps/api/app");
      const current = await getVersion();
      const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { accept: "application/vnd.github+json" } });
      if (!r.ok) return;
      const rel = await r.json();
      const latest = String(rel.tag_name || "");
      const apk = (rel.assets || []).find((a: any) => /\.apk$/i.test(a.name));
      if (!latest || !apk || !newer(latest, current)) return;
      const version = latest.replace(/^v/, "");
      if (!A) {
        if (localStorage.getItem("sc_upd_dismissed") !== latest) setNotice({ version, url: apk.browser_download_url, kind: "android" });
        return;
      }
      pending = { version, url: apk.browser_download_url };
      if (!A.canInstall()) {
        if (localStorage.getItem("sc_upd_dismissed") !== latest) setNotice({ version, kind: "android-perm" });
        return;
      }
      const have = A.ready();
      if (have && !newer(version, have)) return onReady(have);
      if (A.download(pending.url)) setNotice({ kind: "android-dl", version, pct: 0 });
    } catch {
      /* sin conexión */
    }
  };

  if (A) {
    window.addEventListener("sc-android", (e: Event) => {
      const d = (e as CustomEvent).detail || {};
      if (d.type === "progress" && pending) {
        if (!notice || notice.kind === "android-dl") setNotice({ kind: "android-dl", version: pending.version, pct: Number(d.pct) || 0 });
      } else if (d.type === "ready") onReady(String(d.version || pending?.version || ""));
      else if (d.type === "error" && pending) {
        installing = false;
        // plan B: descargar a mano desde GitHub
        setNotice({ version: pending.version, url: pending.url, kind: "android" });
      }
    });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") {
        // Android 12+: instalar al salir de la app (nadie pierde lo que estaba escribiendo)
        if (readyVer && !installing && A.silent() && A.canInstall()) {
          installing = true;
          A.install();
        }
      } else if (notice?.kind === "android-perm" && A.canInstall()) {
        // volvió de Ajustes con la casilla activada
        setNotice(null);
        void check();
      }
    });
    // pedir la casilla una vez aunque todavía no haya versión nueva
    window.setTimeout(() => {
      if (!A.canInstall() && !localStorage.getItem("sc_autoupd_asked") && !notice) setNotice({ version: "", kind: "android-perm" });
    }, 12_000);
  }
  fastCheck = check;
  window.setTimeout(check, 6_000);
  window.setInterval(check, 30 * 60_000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && Date.now() - lastCheck > 30 * 60_000) void check();
  });
}

export async function openUpdate(url: string) {
  try {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(url);
  } catch {
    window.open(url, "_blank");
  }
}
