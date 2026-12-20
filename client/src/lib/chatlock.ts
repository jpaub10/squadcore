// 🔐 Chats con clave (como «Bloquear chat» de WhatsApp): para que quien tenga tu móvil o PC en la mano
// no pueda abrir ni leer ciertos chats. Una sola clave (PIN o contraseña) para todos tus chats bloqueados,
// sincronizada con tus dispositivos en prefs (solo se guarda su hash PBKDF2, nunca la clave).
// Los mensajes ya van cifrados de extremo a extremo: esto es privacidad en el dispositivo.
import { useSyncExternalStore } from "react";
import { api } from "./api";
import { authKey } from "../crypto/identity";
import { getState, updatePrefs } from "./store";

const ITER = 200_000;
const te = new TextEncoder();
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function derive(pin: string, salt: Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey("raw", te.encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations: ITER }, key, 256);
  return b64(new Uint8Array(bits));
}

export const hasPin = () => !!getState().prefs.chatLock?.hash;
export const lockedChats = () => getState().prefs.lockedChats || [];
export const isLockedChat = (roomId: string) => lockedChats().includes(roomId);

export async function setPin(pin: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  updatePrefs({ chatLock: { v: 1, salt: b64(salt), hash: await derive(pin, salt) } });
}

export async function checkPin(pin: string): Promise<boolean> {
  const c = getState().prefs.chatLock;
  if (!c?.hash) return false;
  return (await derive(pin, unb64(c.salt))) === c.hash;
}

// ---- desbloqueo de la sesión: se olvida al minimizar la app más de 1 min, o al «Bloquear ahora» ----
let unlocked = new Set<string>();
let rev = 0;
const subs = new Set<() => void>();
const emit = () => {
  rev++;
  subs.forEach((f) => f());
};
export const isOpenNow = (roomId: string) => !isLockedChat(roomId) || unlocked.has(roomId);
export function unlockChat(roomId: string) {
  unlocked.add(roomId);
  emit();
}
export function lockAllNow() {
  unlocked = new Set();
  emit();
}
/** Re-renderiza cuando cambia qué chats están abiertos en esta sesión. */
export function useChatLockRev() {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => rev,
  );
}

let hiddenAt = 0;
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) hiddenAt = Date.now();
    else if (hiddenAt && Date.now() - hiddenAt > 60_000 && unlocked.size) lockAllNow();
  });
}

/** Activa / quita la clave de un chat. Quitarla exige la clave (lo hace quien llama, con askPin). */
export function setChatLocked(roomId: string, on: boolean) {
  const cur = lockedChats().filter((x) => x !== roomId);
  updatePrefs({ lockedChats: on ? [...cur, roomId] : cur });
  // el chat que estás viendo sigue abierto hasta que salgas de él
  if (on && getState().activeRoom === roomId && getState().view === "chat") unlocked.add(roomId);
  else unlocked.delete(roomId);
  emit();
}

/** Al salir de un chat bloqueado vuelve a pedir la clave la próxima vez. */
export function relockChat(roomId: string) {
  if (unlocked.delete(roomId)) emit();
}
// salir del chat → re-bloquear un instante después (si vuelve a montarse enseguida, p. ej. StrictMode, se cancela)
const pending = new Map<string, number>();
export function scheduleRelock(roomId: string) {
  window.clearTimeout(pending.get(roomId));
  pending.set(roomId, window.setTimeout(() => (pending.delete(roomId), relockChat(roomId)), 50));
}
export function cancelRelock(roomId: string) {
  window.clearTimeout(pending.get(roomId));
  pending.delete(roomId);
}

/** «Olvidé mi clave»: con la contraseña de la cuenta se quita la clave y se desbloquean todos los chats. */
export async function resetPinWithPassword(password: string) {
  const me = getState().me;
  if (!me) throw new Error("Sin sesión");
  await api("/api/auth/verify", { body: { auth: await authKey(password, me.handle) } });
  updatePrefs({ chatLock: undefined, lockedChats: [] });
  lockAllNow();
}

// ---- diálogo de clave (uno a la vez, montado en App por <ChatLockLayer/>) ----
export type PinAsk = { mode: "unlock" | "create" | "confirm"; title: string; resolve: (ok: boolean) => void };
let ask: PinAsk | null = null;
const askSubs = new Set<() => void>();
export function usePinAsk() {
  return useSyncExternalStore(
    (f) => (askSubs.add(f), () => void askSubs.delete(f)),
    () => ask,
  );
}
export function closePinAsk(ok: boolean) {
  const a = ask;
  ask = null;
  askSubs.forEach((f) => f());
  a?.resolve(ok);
}
/** Pide la clave (o que se cree una si aún no hay). Resuelve true si es correcta / se creó. */
export function askPin(title: string, mode: "unlock" | "confirm" = "unlock"): Promise<boolean> {
  if (ask) closePinAsk(false);
  return new Promise((resolve) => {
    ask = { mode: hasPin() ? mode : "create", title, resolve };
    askSubs.forEach((f) => f());
  });
}

/** Abre un chat bloqueado pidiendo la clave. true si quedó abierto. */
export async function openLockedChat(roomId: string): Promise<boolean> {
  if (isOpenNow(roomId)) return true;
  const name = getState().rooms[roomId]?.name;
  if (!(await askPin(name ? `Abrir «${name}»` : "Abrir chat bloqueado"))) return false;
  unlockChat(roomId);
  return true;
}

/** Bloquear / desbloquear desde los menús. */
export async function toggleChatLock(roomId: string): Promise<void> {
  if (isLockedChat(roomId)) {
    if (!isOpenNow(roomId) || hasPin()) {
      if (!(await askPin("Quitar la clave de este chat", "confirm"))) return;
    }
    setChatLocked(roomId, false);
  } else {
    if (!hasPin() && !(await askPin("Crea la clave para tus chats bloqueados"))) return;
    setChatLocked(roomId, true);
  }
}
