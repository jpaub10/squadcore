import { useEffect, useState } from "react";
import { api, upload } from "../lib/api";
import { disablePush, enablePush, pushStatus } from "../lib/push";
import { errMsg, logout, setState, toast, updatePrefs, useApp } from "../lib/store";
import type { BubbleStyle, ThemeId } from "../lib/types";
import { fmtRelative } from "../lib/util";
import { Avatar } from "./Avatar";
import { Panel, Section } from "./Panel";

const THEMES: { id: ThemeId; name: string; colors: string[] }[] = [
  { id: "wa-night", name: "WhatsApp Nocturno", colors: ["#0b141a", "#005c4b", "#00a884"] },
  { id: "discord-nitro", name: "Discord Nitro", colors: ["#1e1f22", "#5865f2", "#eb459e"] },
  { id: "amber-crt", name: "Siemens Amber CRT", colors: ["#0a0600", "#ffb000", "#ff8800"] },
  { id: "cyber-y2k", name: "Cyber Y2K", colors: ["#07001a", "#00f0ff", "#ff2bd6"] },
  { id: "paper", name: "Papel Editorial", colors: ["#efe9dd", "#b4381f", "#1f4e79"] },
];

const BUBBLES: { id: BubbleStyle; name: string; demo: string }[] = [
  { id: "whatsapp", name: "WhatsApp", demo: "rounded-lg rounded-tr-none bg-mine px-2 py-1" },
  { id: "discord", name: "Discord", demo: "px-1 py-1" },
  { id: "capsule", name: "Cápsula", demo: "rounded-full bg-mine px-3 py-1" },
  { id: "terminal", name: "Terminal CLI", demo: "px-1 py-1 font-mono" },
];

export default function Settings() {
  const me = useApp((s) => s.me)!;
  const prefs = useApp((s) => s.prefs);
  const vapid = useApp((s) => s.vapid);
  const [profile, setProfile] = useState({ display_name: me.display_name, bio: me.bio, mood: me.mood });
  const [push, setPush] = useState<string>("…");
  const [clone, setClone] = useState<any>(null);
  const [preview, setPreview] = useState({ q: "oye, ¿jugamos hoy?", a: "" });
  const [sessions, setSessions] = useState<any[]>([]);
  const [pw, setPw] = useState({ current: "", next: "" });

  useEffect(() => {
    pushStatus().then(setPush);
    api("/api/me/clone").then(setClone).catch(() => {});
    api<any[]>("/api/auth/sessions").then(setSessions).catch(() => {});
  }, []);

  async function saveProfile(patch: Record<string, unknown>) {
    try {
      const u = await api("/api/me", { method: "PATCH", body: patch });
      setState({ me: u });
      toast("Perfil guardado");
    } catch (e) {
      toast(errMsg(e));
    }
  }

  async function avatar(f: File) {
    try {
      const a = await upload(f, "avatars");
      await saveProfile({ avatar_url: a.url });
    } catch (e) {
      toast(errMsg(e));
    }
  }

  async function toggleClone(v: boolean) {
    await saveProfile({ clone_enabled: v });
    setClone({ ...clone, enabled: v });
  }

  async function togglePush() {
    try {
      if (push === "on") {
        await disablePush();
      } else {
        await enablePush(vapid);
        await api("/api/push/test", { method: "POST" });
      }
      setPush(await pushStatus());
    } catch (e) {
      toast(errMsg(e));
    }
  }

  return (
    <Panel title="⚙️ Ajustes">
      <Section title="Perfil">
        <div className="flex items-center gap-4">
          <label className="cursor-pointer" title="Cambiar avatar (GIF/PNG/JPG/WebP)">
            <Avatar user={me} size={72} />
            <input type="file" hidden accept="image/gif,image/png,image/jpeg,image/webp" onChange={(e) => e.target.files?.[0] && avatar(e.target.files[0])} />
          </label>
          <div className="text-sm text-mute">
            <div className="text-fg">@{me.handle}</div>
            <div className="font-mono">{me.friend_code}</div>
            <div>Toca el avatar para cambiarlo (GIF animado permitido)</div>
          </div>
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <input className="input" placeholder="Nombre" value={profile.display_name} onChange={(e) => setProfile({ ...profile, display_name: e.target.value })} />
          <input className="input" placeholder="Mood actual ✨" value={profile.mood} onChange={(e) => setProfile({ ...profile, mood: e.target.value })} />
          <textarea className="input sm:col-span-2" rows={2} placeholder="Bio" value={profile.bio} onChange={(e) => setProfile({ ...profile, bio: e.target.value })} />
        </div>
        <button className="btn btn-accent mt-2" onClick={() => saveProfile(profile)}>
          Guardar perfil
        </button>
      </Section>

      <Section title="Atmósfera visual">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {THEMES.map((t) => (
            <button
              key={t.id}
              onClick={() => updatePrefs({ theme: t.id })}
              className={`rounded-lg border-2 p-2 text-left text-xs transition ${prefs.theme === t.id ? "border-accent" : "border-line"}`}
            >
              <div className="mb-1.5 flex h-10 overflow-hidden rounded">
                {t.colors.map((c) => (
                  <div key={c} className="flex-1" style={{ background: c }} />
                ))}
              </div>
              {t.name}
            </button>
          ))}
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
          {(
            [
              ["accent", "Acento"],
              ["bg", "Fondo"],
              ["panel", "Paneles"],
              ["text", "Texto"],
              ["mine", "Mis burbujas"],
            ] as const
          ).map(([k, label]) => (
            <label key={k} className="flex items-center gap-2 text-xs">
              <input
                type="color"
                className="h-8 w-10 cursor-pointer rounded border border-line bg-transparent"
                value={prefs.custom[k] || "#888888"}
                onChange={(e) => updatePrefs({ custom: { ...prefs.custom, [k]: e.target.value } })}
              />
              {label}
            </label>
          ))}
        </div>
        <button className="btn btn-ghost mt-2 text-xs" onClick={() => updatePrefs({ custom: {} })}>
          Restablecer colores del tema
        </button>
      </Section>

      <Section title="Estilo de burbujas">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {BUBBLES.map((b) => (
            <button
              key={b.id}
              onClick={() => updatePrefs({ bubble: b.id })}
              className={`rounded-lg border-2 p-3 text-left text-xs ${prefs.bubble === b.id ? "border-accent" : "border-line"}`}
            >
              <div className="mb-2 flex justify-end">
                <span className={`${b.demo} text-[11px]`}>{b.id === "terminal" ? "<yo> hola!" : b.id === "discord" ? "yo · hola!" : "hola! ✓✓"}</span>
              </div>
              {b.name}
            </button>
          ))}
        </div>
      </Section>

      <Section title="Distribución">
        <div className="flex flex-wrap gap-2">
          <button className={`btn ${prefs.sidebar === "left" ? "btn-accent" : "btn-ghost"}`} onClick={() => updatePrefs({ sidebar: "left" })}>
            ◧ Barra a la izquierda
          </button>
          <button className={`btn ${prefs.sidebar === "right" ? "btn-accent" : "btn-ghost"}`} onClick={() => updatePrefs({ sidebar: "right" })}>
            Barra a la derecha ◨
          </button>
          <button className="btn btn-ghost" onClick={() => updatePrefs({ roomOrder: [], sections: ["groups", "dms", "self", "archived"] })}>
            Restablecer orden de chats
          </button>
        </div>
        <p className="mt-2 text-xs text-mute">Reordena secciones con ↑↓ y chats arrastrando el asa ⋮⋮ en la barra lateral. Se sincroniza entre tus dispositivos.</p>
      </Section>

      <Section
        title="🤖 Auto-IA · Clon conversacional"
        right={
          <label className="flex cursor-pointer items-center gap-2 text-sm">
            <input type="checkbox" className="h-5 w-5 accent-[var(--sc-accent)]" checked={!!me.clone_enabled} onChange={(e) => toggleClone(e.target.checked)} />
            {me.clone_enabled ? "ON" : "OFF"}
          </label>
        }
      >
        <p className="text-sm text-mute">
          Cuando estás desconectado, tu clon responde DMs y menciones @{me.handle} imitando tu estilo (vocabulario, muletillas, emojis y largo de frase). Sus mensajes
          siempre llevan la etiqueta <b>🤖 Auto-Clon</b>. Aprende solo de tus mensajes reales en salas y DMs (no de tus chats Yo a Yo). Todo se procesa en tu servidor, sin servicios externos.
        </p>
        {clone && (
          <div className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
            <div>
              Mensajes aprendidos: <b>{clone.messages_learned}</b> {clone.ready ? "✅" : "(mín. 8 para imitarte)"}
            </div>
            <div>
              Palabras por mensaje: <b>{clone.avg_words?.toFixed(1)}</b>
            </div>
            <div>
              Muletillas: <b>{clone.fillers?.join(", ") || "—"}</b>
            </div>
            <div>
              Emojis: <b>{clone.emojis?.join(" ") || "—"}</b>
            </div>
          </div>
        )}
        <div className="mt-3 flex gap-2">
          <input className="input" value={preview.q} onChange={(e) => setPreview({ ...preview, q: e.target.value })} />
          <button className="btn btn-ghost shrink-0" onClick={async () => setPreview({ ...preview, a: (await api("/api/me/clone/preview", { body: { text: preview.q } })).reply })}>
            Probar
          </button>
        </div>
        {preview.a && <p className="mt-2 rounded bg-panel2 p-2 text-sm">🤖 {preview.a}</p>}
        <button
          className="btn btn-ghost mt-2 text-xs"
          onClick={async () => {
            if (confirm("¿Borrar todo lo que el clon aprendió?")) {
              await api("/api/me/clone", { method: "DELETE" });
              setClone({ ...clone, messages_learned: 0, fillers: [], emojis: [], ready: false });
            }
          }}
        >
          Olvidar entrenamiento
        </button>
      </Section>

      <Section title="🔔 Notificaciones">
        {push === "unsupported" ? (
          <p className="text-sm text-mute">Web Push no disponible aquí. En iPhone: Compartir → “Añadir a pantalla de inicio” y abre SquadCore desde el icono.</p>
        ) : push === "denied" ? (
          <p className="text-sm text-mute">Bloqueaste las notificaciones en el navegador. Actívalas desde la configuración del sitio.</p>
        ) : (
          <button className={`btn ${push === "on" ? "btn-ghost" : "btn-accent"}`} onClick={togglePush}>
            {push === "on" ? "Desactivar notificaciones en este dispositivo" : "Activar notificaciones push"}
          </button>
        )}
      </Section>

      <Section title="Seguridad">
        <form
          className="grid gap-2 sm:grid-cols-3"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await api("/api/auth/password", { body: { current: pw.current, new_password: pw.next } });
              setPw({ current: "", next: "" });
              toast("Contraseña cambiada; otras sesiones cerradas");
            } catch (er) {
              toast(errMsg(er));
            }
          }}
        >
          <input className="input" type="password" placeholder="Contraseña actual" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} />
          <input className="input" type="password" placeholder="Nueva (8+)" autoComplete="new-password" minLength={8} value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} />
          <button className="btn btn-accent">Cambiar contraseña</button>
        </form>
        <h4 className="mt-4 mb-1 text-sm font-semibold">Sesiones activas</h4>
        <ul className="space-y-1 text-xs">
          {sessions.map((s) => (
            <li key={s.id} className="flex justify-between gap-2 rounded bg-panel2 px-2 py-1">
              <span className="truncate">
                {s.current && "🟢 "}
                {s.user_agent || "Dispositivo"}
              </span>
              <span className="shrink-0 text-mute">{fmtRelative(s.last_used)}</span>
            </li>
          ))}
        </ul>
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            className="btn btn-ghost"
            onClick={async () => {
              const r = await api("/api/auth/sessions/revoke-others", { method: "POST" });
              toast(`${r.revoked} sesiones cerradas`);
              setSessions(await api("/api/auth/sessions"));
            }}
          >
            Cerrar las demás sesiones
          </button>
          <button className="btn btn-danger" onClick={logout}>
            Cerrar sesión
          </button>
        </div>
      </Section>
    </Panel>
  );
}
