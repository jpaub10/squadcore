// ⌨️ Atajos de llamada.
// - Dentro de la ventana: pulsar para hablar con cualquier tecla o con los botones laterales del ratón.
// - Escritorio (Tauri): atajos GLOBALES que funcionan con el juego en primer plano:
//     Ctrl+Shift+M silenciar · Ctrl+Shift+D ensordecer · pulsar para hablar con una tecla especial
//     (F1–F24, Insert, Pause…). Una letra suelta no se registra como global: bloquearía esa tecla
//     en todo el sistema (no podrías escribirla en el chat del juego).
import { isTauri } from "./api";
import { setPtt, toggleDeaf, toggleMute, voiceState } from "./voice";

const isDesktop = isTauri && !/android|iphone|ipad/i.test(navigator.userAgent);
let windowOn = false;
let globals: string[] = [];

/** ¿La tecla elegida se puede registrar como atajo global sin estorbar? */
export function globalSafe(code: string): boolean {
  return /^(F([1-9]|1[0-9]|2[0-4])|Insert|Pause|ScrollLock|Home|End|PageUp|PageDown|Numpad\w+|NumLock)$/.test(code);
}

export function keyLabel(code: string): string {
  if (code === "Mouse3") return "Botón lateral 1 del ratón";
  if (code === "Mouse4") return "Botón lateral 2 del ratón";
  return code.replace(/^Key/, "").replace(/^Digit/, "").replace(/^Numpad/, "Num ");
}

const typingIn = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
};

function onKey(e: KeyboardEvent) {
  const s = voiceState();
  if (!s.current || s.settings.mode !== "ptt" || e.code !== s.settings.pttKey || e.repeat) return;
  // una tecla de letra solo actúa fuera de los cuadros de texto
  if (/^(Key|Digit|Space)/.test(e.code) && typingIn(e.target)) return;
  setPtt(e.type === "keydown");
}
function onMouse(e: PointerEvent | MouseEvent) {
  const s = voiceState();
  if (!s.current || s.settings.mode !== "ptt") return;
  const code = e.button === 3 ? "Mouse3" : e.button === 4 ? "Mouse4" : "";
  if (!code || code !== s.settings.pttKey) return;
  e.preventDefault(); // que "atrás/adelante" del ratón no navegue
  setPtt(e.type === "pointerdown" || e.type === "mousedown");
}
const onBlurRelease = () => setPtt(false);

export async function enableVoiceKeys() {
  if (!windowOn) {
    windowOn = true;
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onKey, true);
    window.addEventListener("pointerdown", onMouse, true);
    window.addEventListener("pointerup", onMouse, true);
    window.addEventListener("blur", onBlurRelease);
  }
  if (isDesktop) await registerGlobals();
}

export async function disableVoiceKeys() {
  if (windowOn) {
    windowOn = false;
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("keyup", onKey, true);
    window.removeEventListener("pointerdown", onMouse, true);
    window.removeEventListener("pointerup", onMouse, true);
    window.removeEventListener("blur", onBlurRelease);
  }
  await unregisterGlobals();
}

async function unregisterGlobals() {
  if (!isDesktop || !globals.length) return;
  try {
    const { unregister } = await import("@tauri-apps/plugin-global-shortcut");
    await unregister(globals);
  } catch {
    /* ya liberados */
  }
  globals = [];
}

async function registerGlobals() {
  await unregisterGlobals();
  const s = voiceState().settings;
  if (!s.globalKeys) return;
  try {
    const { register } = await import("@tauri-apps/plugin-global-shortcut");
    const reg = async (acc: string, fn: (pressed: boolean) => void) => {
      try {
        await register(acc, (ev) => fn(ev.state === "Pressed"));
        globals.push(acc);
      } catch {
        /* otra app ya usa ese atajo */
      }
    };
    await reg("CommandOrControl+Shift+M", (p) => p && toggleMute());
    await reg("CommandOrControl+Shift+D", (p) => p && toggleDeaf());
    if (s.mode === "ptt" && globalSafe(s.pttKey)) await reg(s.pttKey, (p) => setPtt(p));
  } catch {
    /* plugin no disponible */
  }
}
