// 🎬 Reproductores del Cine con una misma interfaz: <video> (archivo, link directo, HLS) y YouTube (iframe).
// La sincronización de Cinema.tsx solo habla con esta interfaz.

export interface Player {
  /** ya sabe la duración / puede saltar */
  ready(): boolean;
  /** cargando (sin datos suficientes para seguir) */
  buffering(): boolean;
  time(): number;
  duration(): number;
  paused(): boolean;
  /** rechaza si el navegador exige un toque para reproducir con sonido */
  play(): Promise<void>;
  pause(): void;
  seek(t: number): void;
  volume(v: number): void;
}

export function videoPlayer(v: HTMLVideoElement): Player {
  return {
    ready: () => v.readyState >= 1,
    buffering: () => v.readyState < 3 || v.seeking,
    time: () => v.currentTime,
    duration: () => (Number.isFinite(v.duration) ? v.duration : 0),
    paused: () => v.paused,
    play: () => v.play(),
    pause: () => v.pause(),
    seek: (t) => {
      v.currentTime = t;
    },
    volume: (x) => {
      v.volume = Math.max(0, Math.min(1, x));
    },
  };
}

/** Explica un error de <video> y dice si vale la pena reintentar (solo los cortes de red). */
export function explainMediaError(code: number | undefined, kind: string, url: string): { retry: boolean; msg: string } {
  const ext = (url.split("?")[0]!.split(".").pop() || "").toLowerCase();
  if (code === 2) return { retry: true, msg: "Se cortó la conexión con el video" };
  if (kind === "file" && (ext === "mkv" || ext === "mov" || ext === "avi"))
    return { retry: false, msg: `Este navegador no puede reproducir este .${ext} (suele ser video H.265/HEVC o audio AC3/DTS). Conviértelo a MP4 (H.264 + AAC) y vuelve a subirlo.` };
  if (code === 3) return { retry: false, msg: "El video está dañado o usa un formato que este dispositivo no sabe decodificar. Prueba con un MP4 (H.264 + AAC)." };
  if (kind === "file") return { retry: false, msg: "El archivo ya no está en el servidor (se reinició o caducó) o su formato no es compatible. El líder puede terminar la función y subirlo otra vez." };
  return {
    retry: false,
    msg: "Ese link no es un video directo, o el sitio no deja reproducirlo fuera de su página (Drive, Mega, Netflix, páginas de pelis…). Usa un link que termine en .mp4, .webm o .m3u8, uno de YouTube, o sube el archivo.",
  };
}

/**
 * Comprueba ANTES de empezar que el navegador puede abrir el video (link directo o archivo local):
 * así no se sube 1 GB para nada ni se arranca una función que se quedaría «reconectando».
 * "unknown" = no respondió a tiempo (se deja empezar igual).
 */
export function probeVideo(src: string, timeoutMs = 12000): Promise<"ok" | "unknown" | { error: number }> {
  return new Promise((res) => {
    const v = document.createElement("video");
    v.preload = "metadata";
    v.muted = true;
    let done = false;
    const end = (r: "ok" | "unknown" | { error: number }) => {
      if (done) return;
      done = true;
      window.clearTimeout(t);
      v.removeAttribute("src");
      v.load();
      res(r);
    };
    const t = window.setTimeout(() => end("unknown"), timeoutMs);
    v.onloadedmetadata = () => end(v.videoWidth > 0 || v.duration > 0 ? "ok" : { error: 4 });
    v.onerror = () => end({ error: v.error?.code || 4 });
    v.src = src;
  });
}

// ───────────── YouTube ─────────────

export function youtubeId(url: string): string | null {
  const m = /[?&]v=([\w-]{11})/.exec(url) || /youtu\.be\/([\w-]{11})/.exec(url) || /youtube(?:-nocookie)?\.com\/(?:shorts|embed|live|v)\/([\w-]{11})/.exec(url);
  return m ? m[1]! : null;
}
export const isYoutubeUrl = (u: string) => /^https?:\/\/([\w-]+\.)?(youtube\.com|youtu\.be|youtube-nocookie\.com)\//i.test(u.trim()) && !!youtubeId(u);

export function youtubeEmbedUrl(id: string) {
  // cc_load_policy=0 + subtítulos apagados por defecto (en el Cine cada uno los activa si quiere)
  const p = new URLSearchParams({ enablejsapi: "1", playsinline: "1", controls: "0", rel: "0", modestbranding: "1", disablekb: "1", iv_load_policy: "3", cc_load_policy: "0", origin: location.origin });
  return `https://www.youtube-nocookie.com/embed/${id}?${p}`;
}

const YT_ERRORS: Record<number, string> = {
  2: "El link de YouTube no es válido.",
  5: "Este video de YouTube no se puede reproducir en este dispositivo.",
  100: "Ese video de YouTube no existe o es privado.",
  101: "El dueño de este video no permite verlo fuera de YouTube. Prueba con otro.",
  150: "El dueño de este video no permite verlo fuera de YouTube. Prueba con otro.",
  153: "YouTube rechazó el reproductor (falta la página de origen). Prueba de nuevo o con otro video.",
};

/**
 * Controla el reproductor de YouTube por postMessage (sin cargar scripts de YouTube en la app):
 * se suscribe a sus eventos ("listening") y le manda comandos (playVideo, seekTo…).
 */
export type YtPlayer = Player & {
  destroy(): void;
  /** cambia de video sin recargar el reproductor */
  load(id: string, start: number): void;
  ended(): boolean;
  /** subtítulos de YouTube on/off */
  captions(on: boolean): void;
};
export function youtubePlayer(iframe: HTMLIFrameElement, onError: (msg: string) => void): YtPlayer {
  let isReady = false;
  let cur = 0;
  let at = performance.now();
  let dur = 0;
  let state = -1; // -1 sin empezar · 0 terminó · 1 reproduciendo · 2 pausa · 3 cargando · 5 listo
  let vol = 1;
  const post = (msg: object) => iframe.contentWindow?.postMessage(JSON.stringify({ ...msg, id: 1, channel: "widget" }), "*");
  const cmd = (func: string, args: unknown[] = []) => post({ event: "command", func, args });
  const onMsg = (e: MessageEvent) => {
    if (e.source !== iframe.contentWindow || !/^https:\/\/(www\.)?youtube(-nocookie)?\.com$/.test(e.origin)) return;
    let d: any;
    try {
      d = typeof e.data === "string" ? JSON.parse(e.data) : e.data;
    } catch {
      return;
    }
    if (d?.event === "onReady" || d?.event === "initialDelivery") {
      if (!isReady) {
        isReady = true;
        cmd("setVolume", [Math.round(vol * 100)]);
      }
    }
    const info = d?.info;
    if (d?.event === "onError") onError(YT_ERRORS[Number(info)] || `YouTube no pudo reproducir el video (error ${info}).`);
    if (d?.event === "onStateChange" && typeof info === "number") state = info;
    if ((d?.event === "infoDelivery" || d?.event === "initialDelivery") && info && typeof info === "object") {
      if (typeof info.currentTime === "number") {
        cur = info.currentTime;
        at = performance.now();
      }
      if (typeof info.duration === "number" && info.duration > 0) dur = info.duration;
      if (typeof info.playerState === "number") state = info.playerState;
    }
  };
  window.addEventListener("message", onMsg);
  // hasta que conteste, insistir con el saludo (el iframe puede tardar en cargar)
  const hello = window.setInterval(() => (isReady ? window.clearInterval(hello) : post({ event: "listening" })), 300);
  iframe.addEventListener("load", () => post({ event: "listening" }));
  const now = () => (state === 1 ? cur + (performance.now() - at) / 1000 : cur);
  return {
    // la duración puede llegar después (al cargar el video): para empezar basta con que responda
    ready: () => isReady,
    buffering: () => state === 3 || state === -1,
    time: now,
    duration: () => dur,
    paused: () => state !== 1 && state !== 3,
    play: () =>
      new Promise<void>((res, rej) => {
        cmd("playVideo");
        const t0 = performance.now();
        const check = window.setInterval(() => {
          if (state === 1 || state === 3) {
            window.clearInterval(check);
            res();
          } else if (performance.now() - t0 > 2500) {
            window.clearInterval(check);
            rej(new Error("autoplay"));
          }
        }, 150);
      }),
    pause: () => {
      cmd("pauseVideo");
      state = 2;
    },
    seek: (t) => {
      cmd("seekTo", [t, true]);
      cur = t;
      at = performance.now();
    },
    volume: (x) => {
      vol = Math.max(0, Math.min(1, x));
      if (isReady) cmd("setVolume", [Math.round(vol * 100)]);
    },
    load: (id, start) => {
      cmd("loadVideoById", [{ videoId: id, startSeconds: Math.max(0, start) }]);
      cur = start;
      dur = 0;
      at = performance.now();
      state = 3;
    },
    ended: () => state === 0,
    captions: (on) => {
      if (on) cmd("loadModule", ["captions"]);
      else cmd("unloadModule", ["captions"]);
    },
    destroy: () => {
      window.clearInterval(hello);
      window.removeEventListener("message", onMsg);
    },
  };
}
