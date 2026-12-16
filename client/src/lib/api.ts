// Cliente HTTP: en web/PWA usa la cookie HttpOnly (mismo origen); en Tauri usa Bearer + URL de servidor configurable.
export const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

const SERVER_KEY = "sc_server";
const TOKEN_KEY = "sc_token";

/** URL pública incrustada en el build de las apps nativas (GitHub Actions → secrets.APP_URL). */
export const defaultServer: string = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");

/** Web/PWA: rutas relativas (mismo dominio, sin CORS). Tauri: URL guardada o la del build. */
export function serverUrl(): string {
  if (!isTauri) return "";
  return (localStorage.getItem(SERVER_KEY) || defaultServer).replace(/\/$/, "");
}
export function setServerUrl(u: string) {
  localStorage.setItem(SERVER_KEY, u.trim().replace(/\/$/, ""));
}
export function bearer(): string | null {
  return isTauri ? localStorage.getItem(TOKEN_KEY) : null;
}
export function setBearer(t: string | null) {
  if (!isTauri) return; // en web el token vive solo en la cookie HttpOnly
  if (t) localStorage.setItem(TOKEN_KEY, t);
  else localStorage.removeItem(TOKEN_KEY);
  // Android: el servicio que recibe llamadas con la app cerrada usa el mismo token
  const B = (window as any).SCCall;
  if (t && B?.listen && localStorage.getItem("sc_bg_listen") !== "0") B.listen(serverUrl(), t);
}

export function mediaUrl(u: string | null | undefined): string {
  if (!u) return "";
  return u.startsWith("/uploads/") || u.startsWith("/media/") ? serverUrl() + u : u;
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

let onUnauthorized: (() => void) | null = null;
let onStaleKeys: (() => void) | null = null;
/** El servidor rechazó una firma: este dispositivo usa llaves E2EE que ya no son las publicadas. */
export function setStaleKeysHandler(fn: () => void) {
  onStaleKeys = fn;
}
export const STALE_KEYS_MSG = "🔑 Tus llaves de cifrado cambiaron en otro dispositivo. Escribe tu contraseña para sincronizarlas; el mensaje NO se envió.";
export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; form?: FormData } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  const b = bearer();
  if (b) headers.Authorization = `Bearer ${b}`;
  let body: BodyInit | undefined;
  if (opts.form) body = opts.form;
  else if (opts.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.body);
  }
  let res: Response;
  try {
    res = await fetch(serverUrl() + path, {
    method: opts.method || (body ? "POST" : "GET"),
    headers,
    body,
    credentials: isTauri ? "omit" : "include",
    });
  } catch {
    // sin red / servidor inalcanzable: nunca dar por enviado algo que no llegó
    throw new ApiError(0, navigator.onLine === false ? "📴 Sin conexión: no se envió. Revisa tu internet." : `📡 No se pudo contactar con el servidor (${serverUrl() || location.host}). No se envió.`);
  }
  if (res.status === 429) throw new ApiError(429, "Demasiados intentos, espera un momento");
  const data = res.headers.get("content-type")?.includes("json") ? await res.json() : null;
  if (!res.ok) {
    if (res.status === 401 && onUnauthorized && !path.startsWith("/api/auth/login")) onUnauthorized();
    if (data?.error === "__stale_keys__") {
      onStaleKeys?.();
      throw new ApiError(res.status, STALE_KEYS_MSG);
    }
    throw new ApiError(res.status, data?.error || `Error ${res.status}`);
  }
  return data as T;
}

export async function upload(file: File, purpose = "chat") {
  const fd = new FormData();
  fd.append("file", file);
  return api<{ url: string; kind: "gif" | "image"; width?: number; height?: number }>(
    `/api/upload?purpose=${encodeURIComponent(purpose)}`,
    { method: "POST", form: fd },
  );
}

export function wsUrl(): string {
  const override = isTauri && !localStorage.getItem(SERVER_KEY) ? import.meta.env.VITE_WS_URL : "";
  const base = override || serverUrl() || window.location.origin;
  const u = new URL("/ws", base);
  u.protocol = u.protocol === "https:" || u.protocol === "wss:" ? "wss:" : "ws:";
  const b = bearer();
  if (b) u.searchParams.set("token", b);
  return u.toString();
}
