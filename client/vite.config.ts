import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";
import pkg from "./package.json" with { type: "json" };

const host = process.env.TAURI_DEV_HOST;
const backend = process.env.SQUADCORE_BACKEND || "http://localhost:8080";

export default defineConfig({
  clearScreen: false,
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      strategies: "injectManifest",
      srcDir: "src",
      filename: "sw.ts",
      registerType: "prompt", // lib/updates.ts aplica la versión nueva en un momento seguro
      injectRegister: false,
      injectManifest: { globPatterns: ["**/*.{js,css,html,svg,png,ico,webmanifest}"] },
      manifest: {
        name: "SquadCore",
        short_name: "SquadCore",
        description: "Chat privado del squad",
        theme_color: "#0b141a",
        background_color: "#0b141a",
        display: "standalone",
        orientation: "any",
        start_url: "/",
        scope: "/",
        icons: [
          { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      devOptions: { enabled: false },
    }),
  ],
  server: {
    fs: { allow: [".."] }, // CHANGELOG.md vive en la raíz del repo
    port: 5173,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: "ws", host, port: 1421 } : undefined,
    proxy: {
      "/api": backend,
      "/uploads": backend,
      "/ws": { target: backend.replace(/^http/, "ws"), ws: true },
    },
  },
  envPrefix: ["VITE_", "TAURI_ENV_"],
  build: {
    target: "es2022",
    sourcemap: false,
  },
});
