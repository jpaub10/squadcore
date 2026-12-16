import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { applyPerf } from "./lib/perf";
import "./index.css";
import App from "./App";
import { isTauri } from "./lib/api";
import { applyEarly } from "./lib/theme-engine";
import { getState } from "./lib/store";
import { initUpdates } from "./lib/updates";

// aplica el último tema conocido ANTES de pintar (sin parpadeo)
applyEarly(getState().prefs);

applyPerf();
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Actualizaciones automáticas (service worker en la web, updater nativo en escritorio, aviso en Android)
if (import.meta.env.PROD || isTauri) initUpdates();
