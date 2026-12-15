import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App";
import { isTauri } from "./lib/api";
import { applyEarly } from "./lib/theme-engine";
import { getState } from "./lib/store";

// aplica el último tema conocido ANTES de pintar (sin parpadeo)
applyEarly(getState().prefs);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Service worker (PWA instalable + Web Push). En Tauri no hace falta.
if (!isTauri && "serviceWorker" in navigator && import.meta.env.PROD) {
  import("virtual:pwa-register").then(({ registerSW }) => registerSW({ immediate: true }));
}
