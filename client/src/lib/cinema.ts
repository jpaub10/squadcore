// 🎬 11. Cine: estado sincronizado por el servidor (WebSocket {"type":"cinema"}) + subida temporal.
import { useSyncExternalStore } from "react";
import { bearer, isTauri, serverUrl } from "./api";
import { socket } from "./ws";

export type CinemaState = {
  room: string;
  leaderUserId: string;
  url: string;
  fileId?: string;
  kind: "file" | "hls" | "video" | "youtube";
  title: string;
  isPlaying: boolean;
  currentTime: number;
  updatedAt: number;
  startedAt: number;
  expiresAt: number;
  seq: number;
};

const states: Record<string, CinemaState | null> = {};
/** reloj del servidor − reloj local (para calcular el segundo exacto de la película) */
let offset = 0;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

socket.on((ev: any) => {
  if (ev?.type !== "cinema" || typeof ev.room !== "string") return;
  if (typeof ev.now === "number") offset = ev.now - Date.now();
  states[ev.room] = ev.state ?? null;
  emit();
});

export const serverNow = () => Date.now() + offset;

/** Segundo en el que debería ir la película ahora mismo. */
export function expectedTime(s: CinemaState): number {
  return s.isPlaying ? s.currentTime + Math.max(0, serverNow() - s.updatedAt) / 1000 : s.currentTime;
}

export function useCinema(room: string): CinemaState | null | undefined {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => void subs.delete(f);
    },
    () => (room in states ? states[room] : undefined),
  );
}

export function cinemaGet(room: string) {
  socket.send({ type: "cinema", room, op: "get" });
}
export function cinemaStart(room: string, src: { url?: string; fileId?: string; title: string }) {
  socket.send({ type: "cinema", room, op: "start", ...src });
}
export function cinemaOp(room: string, op: "play" | "pause" | "seek" | "stop" | "claim" | "lead", extra: { time?: number; to?: string } = {}) {
  socket.send({ type: "cinema", room, op, ...extra });
}

/** URL reproducible (las rutas /uploads/ son del servidor de SquadCore). */
export function mediaUrl(s: CinemaState): string {
  return s.url.startsWith("/") ? serverUrl() + s.url : s.url;
}

/** Sube la película al servidor (temporal, se borra 30 min después de la función). */
export function uploadMovie(room: string, file: File, onProgress: (p: number) => void): { promise: Promise<{ fileId: string; url: string }>; abort: () => void } {
  const xhr = new XMLHttpRequest();
  const promise = new Promise<{ fileId: string; url: string }>((res, rej) => {
    xhr.open("POST", `${serverUrl()}/api/cinema/upload?room=${encodeURIComponent(room)}`);
    const b = bearer();
    if (b) xhr.setRequestHeader("Authorization", `Bearer ${b}`);
    xhr.withCredentials = !isTauri;
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      let data: any = null;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        /* */
      }
      if (xhr.status >= 200 && xhr.status < 300 && data?.fileId) res(data);
      else rej(new Error(data?.error || (xhr.status === 413 ? "El archivo es demasiado grande para el servidor" : `Error ${xhr.status} al subir`)));
    };
    xhr.onerror = () => rej(new Error("Se cortó la conexión durante la subida"));
    xhr.onabort = () => rej(new Error("Subida cancelada"));
    const fd = new FormData();
    fd.append("file", file, file.name);
    xhr.send(fd);
  });
  return { promise, abort: () => xhr.abort() };
}
