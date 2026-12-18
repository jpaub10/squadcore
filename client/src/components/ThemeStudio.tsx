import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/api";
import { CssError, sanitizeCss } from "../lib/css-sanitize";
import { errMsg, setView, toast, useApp } from "../lib/store";
import {
  THEME_TEMPLATE,
  VAR_ALIASES,
  clearPreview,
  exportTheme,
  importTheme,
  isSafeMode,
  restoreBackup,
  saveTheme,
  setPreview,
  themeDoc,
  toggleSafeMode,
} from "../lib/theme-engine";
import CodeEditor from "./CodeEditor";
import { appTemplate, currentVars, downloadText, pickCssFile, wallTemplate } from "../lib/css-templates";
import { Panel, Section } from "./Panel";
import { Icon, withIcon } from "./Icon";
import { ThemeColors } from "./ThemeColors";

const CSS_TEMPLATES: Record<string, string> = {
  "✨ Neón glow": `/* Burbujas con brillo neón animado */
@keyframes glow { 0%,100% { box-shadow: 0 0 6px var(--sc-accent) } 50% { box-shadow: 0 0 18px var(--sc-accent2) } }
.bubble-whatsapp.mine, .bubble-capsule.mine { animation: glow 3s ease-in-out infinite; border: 1px solid var(--sc-accent); }
.chat-bg { background: radial-gradient(circle at 30% 20%, #2b0a4a, #07001a 70%) !important; }
::-webkit-scrollbar-thumb { background: var(--sc-accent); border-radius: 8px; }`,
  "🌴 Vaporwave": `@import url("https://fonts.googleapis.com/css2?family=VT323&display=swap");
:root { --sc-font: "VT323", monospace; --sc-accent: #ff71ce; --sc-accent2: #01cdfe; }
.chat-bg { background: linear-gradient(180deg, #2d1b69 0%, #ff71ce 120%) !important; }
.sc-msg { font-size: 18px; letter-spacing: .5px; }
.bubble-whatsapp { clip-path: polygon(0 0, 100% 0, 100% 85%, 92% 100%, 0 100%); }`,
  "🎮 HUD gaming": `/* Solo en #gaming: combina con un override del JSON */
:root[data-room="gaming"] .chat-bg { background: #050a05 repeating-linear-gradient(0deg, #0f02 0 1px, transparent 1px 3px) !important; }
:root[data-room="gaming"] .sc-msg { font-family: "Consolas", monospace; text-shadow: 0 0 4px #39ff14; color: #b6ffb0; }
:root[data-room="gaming"] header { border-bottom: 2px solid #39ff14; }`,
  "📰 Papel minimal": `:root { --sc-radius: 2px; }
.bubble-whatsapp, .bubble-capsule { box-shadow: 2px 2px 0 var(--sc-line); }
.sc-avatar img, .sc-avatar > div { filter: grayscale(1) contrast(1.2); }`,
};

export default function ThemeStudio() {
  const me = useApp((s) => s.me)!;
  const users = useApp((s) => s.users);
  const ui = useApp((s) => s.ui);
  const engineErrors = useApp((s) => s.themeErrors);
  const [tab, setTab] = useState<"css" | "colors" | "json" | "help">("css");
  const [css, setCss] = useState(themeDoc().css);
  const [json, setJson] = useState(themeDoc().json || "");
  const [live, setLive] = useState(true);
  const [shared, setShared] = useState(themeDoc().shared);
  const [hasBackup, setHasBackup] = useState(themeDoc().has_backup);
  const [busy, setBusy] = useState(false);
  const [friendThemes, setFriendThemes] = useState<{ id: string; name: string }[] | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const dirty = css !== themeDoc().css || json !== (themeDoc().json || "");

  // validación local inmediata (el servidor vuelve a validar al guardar)
  const localErrors = useMemo(() => {
    const errs: string[] = [];
    try {
      sanitizeCss(css);
    } catch (e) {
      errs.push(`CSS: ${e instanceof CssError ? e.message : String(e)}`);
    }
    if (json.trim()) {
      try {
        JSON.parse(json);
      } catch (e) {
        errs.push(`JSON: ${(e as Error).message}`);
      }
    }
    return errs;
  }, [css, json]);

  // vista previa en vivo sobre TODA la app (sin guardar)
  useEffect(() => {
    if (!live) return clearPreview();
    const t = window.setTimeout(() => {
      try {
        if (localErrors.length === 0) setPreview(css, json);
      } catch {
        /* errores ya visibles */
      }
    }, 250);
    return () => window.clearTimeout(t);
  }, [css, json, live, localErrors.length]);
  useEffect(() => () => clearPreview(), []);

  async function apply() {
    setBusy(true);
    try {
      const r = await saveTheme(css, json, shared);
      setCss(r.css);
      setJson(r.json);
      setHasBackup(r.has_backup);
      toast("⚡ Tema aplicado y guardado (respaldo anterior disponible)");
    } catch (e) {
      toast(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function restore() {
    if (!confirm("¿Restaurar la versión anterior de tu CSS y JSON?")) return;
    try {
      const r = await restoreBackup();
      setCss(r.css);
      setJson(r.json);
      toast("↺ Respaldo restaurado");
    } catch (e) {
      toast(errMsg(e));
    }
  }

  /** Importa un .css del dispositivo: validación del servidor → vista previa → guardado y sincronizado. */
  async function importCss() {
    try {
      const text = await pickCssFile();
      if (text === null) return;
      const v = await api<{ css: string; json: string }>("/api/theme/validate", { body: { css: text, json } });
      setCss(v.css);
      setLive(true);
      const r = await saveTheme(v.css, json, shared);
      setCss(r.css);
      setHasBackup(r.has_backup);
      setTab("colors");
      toast("📤 CSS importado, validado, aplicado y sincronizado en tus dispositivos · 🎨 sus colores, aquí");
    } catch (e) {
      toast(`❌ ${errMsg(e)}`);
    }
  }

  async function resetCss() {
    if (!confirm("¿Quitar tu CSS personalizado y volver al aspecto por defecto? (queda un respaldo para deshacer)")) return;
    try {
      const r = await saveTheme("", json, shared);
      setCss(r.css);
      setHasBackup(r.has_backup);
      toast("🔄 CSS por defecto restaurado");
    } catch (e) {
      toast(errMsg(e));
    }
  }

  function download() {
    const url = URL.createObjectURL(exportTheme(css, json, me.display_name));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(safeName(json) || "mi-tema").toLowerCase()}.squadtheme.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function load(text: string, from: string) {
    try {
      const t = importTheme(text);
      // validación del servidor antes de aplicarlo (defensa en profundidad)
      const v = await api<{ css: string; json: string }>("/api/theme/validate", { body: { css: t.css, json: t.json } });
      setCss(v.css);
      setJson(v.json);
      setLive(true);
      setTab("colors");
      toast(`🎨 Tema «${t.name}» de ${from || t.author || "un amigo"} cargado en vista previa. Pulsa Aplicar para quedártelo.`);
    } catch (e) {
      toast(errMsg(e));
    }
  }

  async function loadFriendThemes() {
    const others = Object.values(users).filter((u) => u.id !== me.id && u.status === "active");
    const found = await Promise.all(
      others.map((u) =>
        api<{ css: string; json: string }>(`/api/users/${u.id}/theme`)
          .then(() => ({ id: u.id, name: u.display_name }))
          .catch(() => null),
      ),
    );
    setFriendThemes(found.filter((x): x is { id: string; name: string } => !!x));
  }

  async function cloneFrom(id: string, name: string) {
    try {
      const t = await api<{ css: string; json: string; author: string }>(`/api/users/${id}/theme`);
      setCss(t.css);
      setJson(t.json);
      setLive(true);
      toast(`🎨 Probando el tema de ${name} (vista previa)`);
    } catch (e) {
      toast(errMsg(e));
    }
  }

  const errors = [...localErrors, ...engineErrors.filter((e) => !localErrors.includes(e))];

  return (
    <Panel
      title="⚡ Código Libre (CSS & JSON)"
      wide
      actions={
        <button className="sc-btn btn btn-ghost" onClick={() => setView("settings")}>
          <Icon name="settings" className="sc-lead" /> Ajustes
        </button>
      }
    >
      {isSafeMode() && (
        <div className="sc-card card flex items-center gap-2 border-yellow-500/50 p-3 text-sm">
          <Icon name="lifebuoy" className="sc-lead" /> Modo seguro activo: tu CSS/JSON está desactivado.
          <button className="sc-btn btn btn-ghost ml-auto" onClick={toggleSafeMode}>
            Reactivar
          </button>
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(["css", "colors", "json", "help"] as const).map((t) => (
              <button key={t} className={`sc-btn btn ${tab === t ? "btn-accent" : "btn-ghost"}`} onClick={() => setTab(t)}>
                {withIcon(t === "css" ? "🎨 Custom CSS" : t === "colors" ? "🎨 Colores del Tema" : t === "json" ? "🧩 squadcore-theme.json" : "📖 Referencia")}
              </button>
            ))}
            <label className="ml-auto flex items-center gap-2 text-sm">
              <input type="checkbox" checked={live} onChange={(e) => setLive(e.target.checked)} /> Vista previa en vivo
            </label>
          </div>

          {tab === "css" && (
            <>
              <div className="flex flex-wrap gap-1.5">
                <button className="sc-btn btn btn-ghost text-xs" onClick={() => downloadText("squadcore-app-template.css", appTemplate(currentVars()))} title="Archivo .css comentado con todas las variables y selectores reales">
                  <Icon name="download" className="sc-lead" /> Descargar Plantilla CSS Base
                </button>
                <button className="sc-btn btn btn-ghost text-xs" onClick={() => downloadText("squadcore-wall-template.css", wallTemplate())}>
                  <Icon name="download" className="sc-lead" /> Plantilla CSS del Muro
                </button>
                <button className="sc-btn btn btn-ghost text-xs" onClick={importCss}>
                  <Icon name="upload" className="sc-lead" /> Subir / Importar .css
                </button>
                {css.trim() && (
                  <button className="sc-btn btn btn-ghost text-xs" onClick={() => downloadText("mi-squadcore.css", css)}>
                    <Icon name="save" className="sc-lead" /> Descargar mi CSS
                  </button>
                )}
                <button className="sc-btn btn btn-ghost text-xs" onClick={resetCss}>
                  <Icon name="sync" className="sc-lead" /> Restaurar CSS por defecto
                </button>
              </div>
              <CodeEditor lang="css" value={css} onChange={setCss} placeholder="/* Escribe cualquier CSS: @keyframes, backdrop-filter, clip-path, cursores, scrollbars… */" />
              <div className="flex flex-wrap gap-1.5">
                {Object.entries(CSS_TEMPLATES).map(([k, v]) => (
                  <button key={k} className="sc-btn btn btn-ghost text-xs" onClick={() => setCss((c) => (c.trim() ? c + "\n\n" : "") + v)}>
                    + {k}
                  </button>
                ))}
              </div>
            </>
          )}
          {tab === "json" && (
            <>
              <CodeEditor lang="json" value={json} onChange={setJson} placeholder="{ }" />
              <button className="sc-btn btn btn-ghost text-xs" onClick={() => setJson(JSON.stringify({ ...THEME_TEMPLATE, author: me.display_name }, null, 2))}>
                <Icon name="file" className="sc-lead" /> Insertar plantilla completa (layout + overrides)
              </button>
            </>
          )}
          {tab === "colors" && <ThemeColors css={css} setCss={setCss} json={json} setJson={setJson} onExport={download} />}
          {tab === "help" && <Reference />}

          {errors.length > 0 ? (
            <div className="space-y-1 rounded-lg bg-red-500/10 p-3 text-sm text-red-400">
              {errors.map((e, i) => (
                <div key={i}><Icon name="warning" className="sc-lead" /> {e}</div>
              ))}
            </div>
          ) : (
            <div className="rounded-lg bg-accent/10 p-2 text-xs text-mute">✓ CSS y JSON válidos · saneados contra inyección/exfiltración (máx. 64 KB c/u)</div>
          )}

          <div className="flex flex-wrap gap-2">
            <button className="sc-btn btn btn-accent" onClick={apply} disabled={busy || localErrors.length > 0}>
              {withIcon(busy ? "Guardando…" : "⚡ Aplicar al instante")}
            </button>
            <button className="sc-btn btn btn-ghost" onClick={restore} disabled={!hasBackup}>
              <Icon name="undo" className="sc-lead" /> Restaurar respaldo
            </button>
            {dirty && (
              <button
                className="sc-btn btn btn-ghost"
                onClick={() => {
                  setCss(themeDoc().css);
                  setJson(themeDoc().json || "");
                }}
              >
                Descartar cambios
              </button>
            )}
            <label className="ml-auto flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={shared}
                onChange={(e) => {
                  setShared(e.target.checked);
                  saveTheme(themeDoc().css, themeDoc().json, e.target.checked).catch((err) => toast(errMsg(err)));
                }}
              />
              Compartir mi tema con el squad
            </label>
          </div>
        </div>

        <div className="space-y-3">
          <Section title="👀 Vista previa">
            <Preview bubble={ui.bubble} />
            <p className="mt-2 text-xs text-mute">
              Con «vista previa en vivo» los cambios se ven en toda la app al instante; se guardan al pulsar <b>Aplicar</b>. Si algo se rompe:{" "}
              <kbd className="rounded border border-line px-1">Ctrl+Shift+⌫</kbd> = modo seguro.
            </p>
          </Section>
          <Section title="📦 Compartir">
            <div className="flex flex-wrap gap-2">
              <button className="sc-btn btn btn-ghost" onClick={download}>
                <Icon name="upload" className="sc-lead" /> Exportar mi tema
              </button>
              <button className="sc-btn btn btn-ghost" onClick={() => fileRef.current?.click()}>
                <Icon name="download" className="sc-lead" /> Importar .squadtheme.json
              </button>
              <input
                ref={fileRef}
                type="file"
                accept=".json,application/json"
                hidden
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) load(await f.text(), "");
                }}
              />
            </div>
            <div className="mt-3">
              {friendThemes === null ? (
                <button className="sc-btn btn btn-ghost w-full" onClick={loadFriendThemes}>
                  <Icon name="palette" className="sc-lead" /> Ver temas que comparte el squad
                </button>
              ) : friendThemes.length === 0 ? (
                <p className="text-sm text-mute">Nadie ha compartido su tema todavía.</p>
              ) : (
                <div className="space-y-1">
                  {friendThemes.map((f) => (
                    <button key={f.id} className="sc-btn btn btn-ghost w-full justify-between" onClick={() => cloneFrom(f.id, f.name)}>
                      <span><Icon name="palette" className="sc-lead" /> Tema de {f.name}</span>
                      <span className="text-xs text-mute">probar</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </Section>
        </div>
      </div>
    </Panel>
  );
}

function safeName(json: string): string {
  try {
    return String(JSON.parse(json).name || "").replace(/[^\w-]+/g, "-").slice(0, 40);
  } catch {
    return "";
  }
}

function Preview({ bubble }: { bubble: string }) {
  const cls = bubble === "capsule" ? "bubble-capsule" : "bubble-whatsapp";
  return (
    <div className="chat-bg space-y-1.5 rounded-lg p-3 text-sm">
      {bubble === "terminal" || bubble === "discord" ? (
        <>
          <div className="sc-msg font-mono">
            <span className="sc-time opacity-50">[21:04]</span> <span className="text-accent2">&lt;lil_t&gt;</span> ¿jugamos hoy? 🎮
          </div>
          <div className="sc-msg font-mono">
            <span className="sc-time opacity-50">[21:05]</span> <span className="text-accent">&lt;yo&gt;</span> va, a las 10 🔥 <span className="sc-lock"><Icon name="lock" /></span>
          </div>
        </>
      ) : (
        <>
          <div className="sc-msg sc-row flex justify-start" data-mine="false">
            <div className={`${cls} theirs bg-theirs tail`}>
              ¿jugamos hoy? 🎮 <span className="sc-time float-right ml-2 text-[10px] opacity-60">21:04</span>
            </div>
          </div>
          <div className="sc-msg sc-row flex justify-end" data-mine="true">
            <div className={`${cls} mine bg-mine tail`}>
              va, a las 10 🔥 <span className="sc-time float-right ml-2 text-[10px] opacity-60">21:05 🔒 ✓✓</span>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function Reference() {
  return (
    <div className="sc-card card space-y-3 p-4 text-sm">
      <p>
        <b>squadcore-theme.json</b> controla variables, layout y reglas por chat/amigo. El CSS va aparte y admite casi todo (animaciones, filtros,
        clip-path, fuentes de Google, cursores, scrollbars…).
      </p>
      <div>
        <b>Layout</b>
        <ul className="list-disc pl-5 text-mute">
          <li>sidebarPosition: "left" | "right" | "top" | "floating"</li>
          <li>chatDensity: "compact" | "cozy" | "irc"</li>
          <li>avatarShape: "circle" | "squircle" | "hex" | "square"</li>
          <li>showTimestamps: true | false · messageAlignment: "split" | "left-all" | "right-all"</li>
        </ul>
      </div>
      <div>
        <b>Variables</b> (también puedes usar cualquier <code>--sc-*</code> o crear las tuyas):
        <div className="mt-1 grid grid-cols-1 gap-x-4 text-xs text-mute sm:grid-cols-2">
          {Object.entries(VAR_ALIASES).map(([k, v]) => (
            <div key={k}>
              <code>{k}</code> → <code>{v}</code>
            </div>
          ))}
          <div>
            <code>--blur-panel</code> · <code>--spacing-msg</code>
          </div>
          <div>
            <code>--font-size-chat</code> · <code>--radius-avatar</code>
          </div>
        </div>
      </div>
      <div>
        <b>Overrides</b>: <code>{'{ "match": { "user": "SC#AB12" }, "preset": "amber-crt" }'}</code>,{" "}
        <code>{'{ "match": { "room": "#gaming" }, "bubble": "terminal", "css": "…" }'}</code>. <br />
        En CSS puedes apuntar a <code>:root[data-room="gaming"]</code>, <code>:root[data-peer="handle"]</code>, <code>:root[data-room-kind="dm"]</code>,{" "}
        <code>.sc-msg[data-mine="true"]</code>, <code>.sc-time</code>, <code>.sc-avatar</code>, <code>.sc-lock</code>, <code>.sc-sidebar</code>.
      </div>
      <div>
        <b>Seguridad</b>: se bloquean <code>expression()</code>, <code>javascript:</code>, <code>@font-face</code>, <code>@import</code> fuera de Google Fonts,{" "}
        <code>url()</code> que no sea https, y selectores sobre atributos sensibles (<code>[value^=…]</code>, <code>[href…]</code>) usados para robar datos.
      </div>
    </div>
  );
}
