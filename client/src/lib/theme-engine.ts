// ⚡ Theme & Layout Engine: presets + squadcore-theme.json + Custom CSS + overrides por sala/amigo.
// - Todo se sanea en el cliente (y el servidor lo vuelve a validar al guardar).
// - Se cachea en localStorage y se aplica ANTES de montar React → sin parpadeo (FOUC).
// - Modo seguro: ?safe en la URL o Ctrl+Shift+Backspace desactiva tu CSS/JSON (por si un tema rompe la UI).
import { api } from "./api";
import { sanitizeCss, sanitizeVar } from "./css-sanitize";
import type { BubbleStyle, Prefs, Room, ThemeId, User } from "./types";

export type SidebarPos = "left" | "right" | "top" | "floating";
export type Density = "compact" | "cozy" | "irc";
export type AvatarShape = "circle" | "squircle" | "hex" | "square";
export type Align = "split" | "left-all" | "right-all";

export interface ThemeOverride {
  match: { room?: string; user?: string; kind?: "group" | "dm" | "self" };
  preset?: ThemeId;
  bubble?: BubbleStyle;
  vars?: Record<string, string>;
  css?: string;
}

export interface ThemeJson {
  $schema?: string;
  name?: string;
  author?: string;
  preset?: ThemeId;
  bubble?: BubbleStyle;
  vars?: Record<string, string>;
  layout?: {
    sidebarPosition?: SidebarPos;
    chatDensity?: Density;
    avatarShape?: AvatarShape;
    showTimestamps?: boolean;
    messageAlignment?: Align;
  };
  overrides?: ThemeOverride[];
}

export interface UiState {
  preset: ThemeId;
  bubble: BubbleStyle;
  sidebar: SidebarPos;
  density: Density;
  avatar: AvatarShape;
  times: boolean;
  align: Align;
}

/** Nombres "amigables" del JSON → variables internas de los temas. */
export const VAR_ALIASES: Record<string, string> = {
  "--bg-app": "--sc-bg",
  "--bg-panel": "--sc-panel",
  "--bg-panel-2": "--sc-panel2",
  "--bg-chat": "--sc-chat-bg",
  "--accent-primary": "--sc-accent",
  "--accent-secondary": "--sc-accent2",
  "--accent-text": "--sc-onaccent",
  "--bubble-mine": "--sc-mine",
  "--bubble-theirs": "--sc-theirs",
  "--text-main": "--sc-fg",
  "--text-muted": "--sc-mute",
  "--border": "--sc-line",
  "--font-ui": "--sc-font",
  "--radius-bubble": "--sc-radius",
  "--chat-aurora": "--sc-chat-aurora",
  "--chat-pattern": "--sc-chat-doodles",
};

/** Variables especiales que generan reglas (no solo custom properties). */
const DERIVED: Record<string, (v: string) => string> = {
  "--blur-panel": (v) => `aside,header,.card,.bg-panel{backdrop-filter:blur(${v});-webkit-backdrop-filter:blur(${v})}`,
  "--spacing-msg": (v) => `.sc-msg{margin-top:${v} !important}`,
  "--font-size-chat": (v) => `.sc-msg{font-size:${v}}`,
  "--radius-avatar": (v) => `.sc-avatar img,.sc-avatar>div{border-radius:${v} !important}`,
};

export const THEME_TEMPLATE: ThemeJson = {
  $schema: "squadcore-theme/v1",
  name: "Mi tema",
  preset: "cyber-y2k",
  bubble: "capsule",
  vars: { "--accent-primary": "#ff2bd6", "--bubble-mine": "#3a0ca3", "--radius-bubble": "18px", "--blur-panel": "6px" },
  layout: { sidebarPosition: "left", chatDensity: "cozy", avatarShape: "squircle", showTimestamps: true, messageAlignment: "split" },
  overrides: [
    { match: { room: "#gaming" }, bubble: "terminal", vars: { "--accent-primary": "#39ff14" } },
    { match: { user: "SC#XXXX" }, preset: "amber-crt" },
  ],
};

const CACHE = "sc_theme_cache";

interface Doc {
  css: string;
  json: string;
  shared: boolean;
  has_backup: boolean;
}

let doc: Doc = readCache();
let preview: { css: string; json: string } | null = null;
let safe = new URLSearchParams(location.search).has("safe") || sessionStorage.getItem("sc_safe") === "1";
const listeners = new Set<() => void>();
export const onThemeChange = (f: () => void) => {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
};
const emit = () => listeners.forEach((f) => f());

function readCache(): Doc {
  try {
    return { css: "", json: "", shared: false, has_backup: false, ...JSON.parse(localStorage.getItem(CACHE) || "{}") };
  } catch {
    return { css: "", json: "", shared: false, has_backup: false };
  }
}

export function themeDoc() {
  return doc;
}
export function isSafeMode() {
  return safe;
}
export function toggleSafeMode() {
  safe = !safe;
  sessionStorage.setItem("sc_safe", safe ? "1" : "0");
  emit();
}

export function parseThemeJson(raw: string): ThemeJson | null {
  if (!raw.trim()) return null;
  return JSON.parse(raw) as ThemeJson;
}

function activeSource() {
  return preview ?? { css: doc.css, json: doc.json };
}

export async function loadTheme() {
  try {
    const r = await api<Doc>("/api/me/theme");
    doc = r;
    localStorage.setItem(CACHE, JSON.stringify(r));
    emit();
  } catch {
    /* offline: se queda la caché */
  }
}

export async function saveTheme(css: string, json: string, shared?: boolean) {
  const r = await api<Doc>("/api/me/theme", { method: "PUT", body: { css, json, shared } });
  doc = r;
  preview = null;
  localStorage.setItem(CACHE, JSON.stringify(r));
  emit();
  return r;
}

export async function restoreBackup() {
  const r = await api<Doc>("/api/me/theme/restore", { method: "POST" });
  doc = r;
  preview = null;
  localStorage.setItem(CACHE, JSON.stringify(r));
  emit();
  return r;
}

/** Vista previa en vivo (sin guardar). Lanza si el CSS/JSON no es válido. */
export function setPreview(css: string, json: string) {
  sanitizeCss(css);
  if (json.trim()) parseThemeJson(json);
  preview = { css, json };
  emit();
}
export function clearPreview() {
  preview = null;
  emit();
}

// ---------------- cálculo del tema efectivo ----------------

export interface Ctx {
  room?: Room | null;
  peer?: User | null;
}

function matches(o: ThemeOverride, ctx: Ctx): boolean {
  const r = ctx.room;
  if (!r) return false;
  const m = o.match || {};
  if (m.kind && m.kind !== r.kind) return false;
  if (m.room) {
    const want = m.room.trim().toLowerCase();
    const ok = want === r.id || (r.kind === "group" && want.replace(/^#/, "") === r.name.toLowerCase()) || (r.kind === "self" && want === r.name.toLowerCase());
    if (!ok) return false;
  }
  if (m.user) {
    const p = ctx.peer;
    if (!p) return false;
    const want = m.user.trim().toLowerCase();
    const ok = want === p.id || want === p.friend_code.toLowerCase() || want.replace(/^@/, "") === p.handle.toLowerCase();
    if (!ok) return false;
  }
  return !!(m.room || m.user || m.kind);
}

export interface Effective {
  ui: UiState;
  vars: Record<string, string>;
  css: string;
  errors: string[];
}

export function computeEffective(prefs: Prefs, ctx: Ctx): Effective {
  const errors: string[] = [];
  const ui: UiState = {
    preset: prefs.theme,
    bubble: prefs.bubble,
    sidebar: prefs.sidebar,
    density: prefs.compact ? "compact" : "cozy",
    avatar: "circle",
    times: true,
    align: "split",
  };
  const vars: Record<string, string> = {};
  const custom: Record<string, string | undefined> = { "--sc-accent": prefs.custom.accent, "--sc-bg": prefs.custom.bg, "--sc-panel": prefs.custom.panel, "--sc-fg": prefs.custom.text, "--sc-mine": prefs.custom.mine };
  for (const [k, v] of Object.entries(custom)) if (v && /^[a-zA-Z0-9 #%,.()-]{1,60}$/.test(v)) vars[k] = v;
  let css = "";
  if (safe) return { ui, vars, css, errors };

  const src = activeSource();
  const addVars = (vs: Record<string, string> | undefined) => {
    for (const [k, v] of Object.entries(vs || {})) {
      try {
        vars[VAR_ALIASES[k] || k] = sanitizeVar(k, String(v));
      } catch (e) {
        errors.push((e as Error).message);
      }
    }
  };
  let t: ThemeJson | null = null;
  try {
    t = parseThemeJson(src.json);
  } catch (e) {
    errors.push(`JSON: ${(e as Error).message}`);
  }
  if (t) {
    if (t.preset) ui.preset = t.preset;
    if (t.bubble) ui.bubble = t.bubble;
    const l = t.layout || {};
    if (l.sidebarPosition) ui.sidebar = l.sidebarPosition;
    if (l.chatDensity) ui.density = l.chatDensity;
    if (l.avatarShape) ui.avatar = l.avatarShape;
    if (typeof l.showTimestamps === "boolean") ui.times = l.showTimestamps;
    if (l.messageAlignment) ui.align = l.messageAlignment;
    addVars(t.vars);
  }
  try {
    css = sanitizeCss(src.css);
  } catch (e) {
    errors.push(`CSS: ${(e as Error).message}`);
  }
  for (const o of t?.overrides || []) {
    if (!matches(o, ctx)) continue;
    if (o.preset) ui.preset = o.preset;
    if (o.bubble) ui.bubble = o.bubble;
    addVars(o.vars);
    if (o.css) {
      try {
        css += "\n" + sanitizeCss(o.css);
      } catch (e) {
        errors.push(`override CSS: ${(e as Error).message}`);
      }
    }
  }
  if (ui.density === "irc") ui.bubble = "terminal";
  for (const [k, f] of Object.entries(DERIVED)) if (vars[k]) css = f(vars[k]!) + "\n" + css;
  return { ui, vars, css, errors };
}

// ---------------- aplicación al DOM ----------------

let appliedVars: string[] = [];

function styleEl(id: string): HTMLStyleElement {
  let el = document.getElementById(id) as HTMLStyleElement | null;
  if (!el) {
    el = document.createElement("style");
    el.id = id;
    document.head.appendChild(el);
  }
  return el;
}

export function applyToDom(eff: Effective, ctx: Ctx) {
  const root = document.documentElement;
  const d = root.dataset;
  d.theme = eff.ui.preset;
  d.bubble = eff.ui.bubble;
  d.sidebar = eff.ui.sidebar;
  d.density = eff.ui.density;
  d.avatar = eff.ui.avatar;
  d.times = eff.ui.times ? "on" : "off";
  d.align = eff.ui.align;
  // ganchos para tu CSS: :root[data-room="gaming"], :root[data-peer="lil_t"], :root[data-room-kind="dm"]
  const r = ctx.room;
  d.room = r ? (r.kind === "group" ? r.name.toLowerCase() : r.kind === "self" ? `self-${r.name.toLowerCase().replace(/[^a-z0-9_-]/g, "")}` : "dm") : "";
  d.roomKind = r?.kind || "";
  d.peer = ctx.peer?.handle || "";
  for (const k of appliedVars) if (!(k in eff.vars)) root.style.removeProperty(k);
  for (const [k, v] of Object.entries(eff.vars)) root.style.setProperty(k, v);
  appliedVars = Object.keys(eff.vars);
  styleEl("sc-user-css").textContent = eff.css;
  const bg = getComputedStyle(root).getPropertyValue("--sc-bg").trim();
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", bg || "#0b141a");
}

/** Antes de montar React: aplica el último tema conocido (sin parpadeo). */
export function applyEarly(prefs: Prefs) {
  applyToDom(computeEffective(prefs, {}), {});
}

export function exportTheme(css: string, json: string, author: string): Blob {
  const t = json.trim() ? JSON.parse(json) : {};
  const pack = { format: "squadtheme", version: 1, name: t.name || "Mi tema", author, exported_at: new Date().toISOString(), theme: t, css };
  return new Blob([JSON.stringify(pack, null, 2)], { type: "application/json" });
}

export function importTheme(text: string): { css: string; json: string; name: string; author: string } {
  const p = JSON.parse(text);
  if (p?.format !== "squadtheme") throw new Error("No es un archivo .squadtheme.json válido");
  const css = typeof p.css === "string" ? p.css : "";
  const json = p.theme && typeof p.theme === "object" ? JSON.stringify(p.theme, null, 2) : "";
  sanitizeCss(css);
  return { css, json, name: String(p.name || "Tema"), author: String(p.author || "") };
}
