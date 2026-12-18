import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { applyPerf } from "./lib/perf";
import "./index.css";
import App from "./App";
import { isTauri } from "./lib/api";
import { applyEarly } from "./lib/theme-engine";
import { getState } from "./lib/store";
import { initUpdates } from "./lib/updates";
import { installExternalLinks } from "./lib/linkify";
import { initShare } from "./lib/share";

// aplica el último tema conocido ANTES de pintar (sin parpadeo)
applyEarly(getState().prefs);

applyPerf();
// enlaces externos: navegador del sistema en Tauri, pestaña nueva en web; bloquea javascript:/data:
installExternalLinks();
// 📤 lo compartido desde otras apps (PWA share_target / Android ACTION_SEND) queda pendiente hasta elegir chat
initShare();
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Actualizaciones automáticas (service worker en la web, updater nativo en escritorio, aviso en Android)
if (import.meta.env.PROD || isTauri) initUpdates();
