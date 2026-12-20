import { useEffect, useState } from "react";
import { openPhoto, openProfile } from "./UserCard";
import { BondsPanel } from "./Bonds";
import { AndroidCallsPanel } from "./AndroidCalls";
import { callBridge } from "../lib/callbg";
import { api, upload } from "../lib/api";
import { disablePush, enablePush, pushStatus } from "../lib/push";
import { setPushOn } from "../lib/notify";
import { errMsg, logout, setState, setView, toast, updatePrefs, useApp } from "../lib/store";
import type { BubbleStyle, ThemeId } from "../lib/types";
import { fmtRelative } from "../lib/util";
import { CloneStudio } from "./CloneStudio";
import { prepareImage } from "../lib/image-prep";
import { NotifyPanel } from "./NotifyPanel";
import { PermissionsPanel } from "./PermissionsPanel";
import { SoundPanel } from "./SoundPanel";
import { LockPanel } from "./LockPanel";
import { PerfPanel } from "./PerfPanel";
import { StatusSettings } from "./StatusSettings";
import { RecordingsPanel } from "./RecordingsPanel";
import { authKey } from "../crypto/identity";
import { b64, fingerprint } from "../crypto/core";
import { identity } from "../crypto/keyring";
import { regenerateKeys, vaultFor } from "../crypto/session";
import { Avatar } from "./Avatar";
import { Panel, Section } from "./Panel";
import { Icon } from "./Icon";
import { AvatarCropper } from "./Cropper";
import { openProfileEditor, uploadAvatar } from "./ProfileEditor";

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
  const [sessions, setSessions] = useState<any[]>([]);
  const [pw, setPw] = useState({ current: "", next: "" });

  useEffect(() => {
    pushStatus().then(setPush);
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

  const [crop, setCrop] = useState<File | null>(null);
  async function avatar(f: File) {
    // imágenes fijas → recorte circular primero; los GIF animados se suben tal cual
    if (f.type !== "image/gif" && !crop) return setCrop(f);
    try {
      // foto de perfil: 512 px (GIF animado hasta 4 MB)
      const img = await prepareImage(f, 512, 4 * 1024 * 1024);
      const a = await upload(new File([img], "avatar", { type: img.type || f.type }), "avatars");
      await saveProfile({ avatar_url: a.url });
    } catch (e) {
      toast(errMsg(e));
    }
  }

  async function toggleClone(v: boolean) {
    await saveProfile({ clone_enabled: v });
  }

  async function togglePush() {
    try {
      if (push === "on") {
        await disablePush();
      } else {
        await enablePush(vapid);
        await api("/api/push/test", { method: "POST" });
      }
      const st = await pushStatus();
      setPushOn(st === "on");
      setPush(st);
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
            <button className="sc-btn btn btn-ghost mt-1 px-2 py-1 text-xs" onClick={() => openProfileEditor()}>
              <Icon name="user" className="sc-lead" /> Editar perfil completo (banner «Muro 2»)
            </button>
            <div className="mt-1 flex flex-wrap gap-1">
              <button className="sc-btn btn btn-ghost px-2 py-1 text-xs" onClick={() => openPhoto(me.id)}>
                <Icon name="image" className="sc-lead" /> Ver mi foto
              </button>
              <button className="sc-btn btn btn-ghost px-2 py-1 text-xs" onClick={() => openProfile(me.id)}>
                <Icon name="eye" className="sc-lead" /> Ver mi perfil como los demás
              </button>
            </div>
          </div>
        </div>
        {crop && (
          <AvatarCropper
            file={crop}
            onCancel={() => setCrop(null)}
            onDone={async (b) => {
              setCrop(null);
              try {
                await uploadAvatar(b, "image/webp");
                toast("Perfil guardado");
              } catch (e) {
                toast(errMsg(e));
              }
            }}
          />
        )}
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <input className="sc-input input" placeholder="Nombre" value={profile.display_name} onChange={(e) => setProfile({ ...profile, display_name: e.target.value })} />
          <input className="sc-input input" placeholder="Mood actual ✨" value={profile.mood} onChange={(e) => setProfile({ ...profile, mood: e.target.value })} />
          <textarea className="sc-input input sm:col-span-2" rows={2} placeholder="Bio" value={profile.bio} onChange={(e) => setProfile({ ...profile, bio: e.target.value })} />
        </div>
        <button className="sc-btn btn btn-accent mt-2" onClick={() => saveProfile(profile)}>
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
        <button className="sc-btn btn btn-ghost mt-2 text-xs" onClick={() => updatePrefs({ custom: {} })}>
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

      <Section title="⚡ Código Libre (CSS & JSON)">
        <p className="text-sm text-mute">
          Personalización extrema: CSS sin límites (animaciones, blur, clip-path, fuentes, cursores…), layout por JSON (barra arriba/flotante, densidad IRC,
          avatares hexagonales…) y temas distintos por chat o por amigo. Exporta e importa temas del squad.
        </p>
        <button className="sc-btn btn btn-accent mt-2" onClick={() => setView("studio")}>
          Abrir el estudio ⚡
        </button>
      </Section>

      <Section title="Distribución">
        <div className="flex flex-wrap gap-2">
          <button className={`sc-btn btn ${prefs.sidebar === "left" ? "btn-accent" : "btn-ghost"}`} onClick={() => updatePrefs({ sidebar: "left" })}>
            ◧ Barra a la izquierda
          </button>
          <button className={`sc-btn btn ${prefs.sidebar === "right" ? "btn-accent" : "btn-ghost"}`} onClick={() => updatePrefs({ sidebar: "right" })}>
            Barra a la derecha ◨
          </button>
          <button className="sc-btn btn btn-ghost" onClick={() => updatePrefs({ roomOrder: [], sections: ["groups", "dms", "self", "archived"] })}>
            Restablecer orden de chats
          </button>
        </div>
        <p className="mt-2 text-xs text-mute">Reordena secciones con ↑↓ y chats arrastrando el asa ⋮⋮ en la barra lateral. Se sincroniza entre tus dispositivos.</p>
      </Section>

      <Section title="🤖 Gemelo digital · Auto-Clon">
        <CloneStudio enabled={!!me.clone_enabled} onToggle={toggleClone} ghost={!!me.clone_ghost} onGhost={(v) => saveProfile({ clone_ghost: v })} />
      </Section>

      <Section title="🔔 Notificaciones">
        <NotifyPanel push={push} togglePush={togglePush} />
      </Section>

      <Section title="🔐 Permisos del dispositivo">
        <PermissionsPanel />
      </Section>

      {callBridge()?.status && (
        <Section title="📱 Llamadas con la app cerrada">
          <AndroidCallsPanel />
        </Section>
      )}
      <Section title="🏅 Mis amistades">
        <BondsPanel />
      </Section>
      <Section title="🟢 Estado y actividad">
        <StatusSettings />
      </Section>

      <Section title="⚡ Rendimiento">
        <PerfPanel />
      </Section>

      <Section title="🃏 Sonidos">
        <SoundPanel />
      </Section>

      <Section title="📼 Grabaciones de llamadas">
        <RecordingsPanel />
      </Section>

      <Section title="🔐 Mensajes con clave">
        <LockPanel />
      </Section>

      <Section title="🔒 Cifrado de extremo a extremo">
        <E2EEPanel handle={me.handle} uid={me.id} />
      </Section>

      <Section title="Seguridad">
        <form
          className="grid gap-2 sm:grid-cols-3"
          onSubmit={async (e) => {
            e.preventDefault();
            const id = identity();
            if (!id) return toast("Desbloquea primero tus llaves");
            if ([...pw.next].length < 8) return toast("La nueva contraseña necesita 8+ caracteres");
            try {
              // la bóveda E2EE se re-cifra con la nueva contraseña en este dispositivo
              await api("/api/auth/password", {
                body: {
                  current_auth: await authKey(pw.current, me.handle),
                  new_auth: await authKey(pw.next, me.handle),
                  vault: await vaultFor(id, pw.next),
                },
              });
              setPw({ current: "", next: "" });
              toast("Contraseña cambiada; otras sesiones cerradas");
            } catch (er) {
              toast(errMsg(er));
            }
          }}
        >
          <input className="sc-input input" type="password" placeholder="Contraseña actual" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} />
          <input className="sc-input input" type="password" placeholder="Nueva (8+)" autoComplete="new-password" minLength={8} value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} />
          <button className="sc-btn btn btn-accent">Cambiar contraseña</button>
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
            className="sc-btn btn btn-ghost"
            onClick={async () => {
              const r = await api("/api/auth/sessions/revoke-others", { method: "POST" });
              toast(`${r.revoked} sesiones cerradas`);
              setSessions(await api("/api/auth/sessions"));
            }}
          >
            Cerrar las demás sesiones
          </button>
          <button
            className="sc-btn btn btn-ghost"
            onClick={async () => {
              if (!confirm("¿Cerrar sesión en TODOS tus dispositivos (incluido este)?")) return;
              try {
                const r = await api("/api/auth/sessions/revoke-all", { method: "POST" });
                toast(`${r.revoked} sesiones cerradas`);
              } catch (er) {
                toast(errMsg(er));
              }
              await logout();
            }}
          >
            <Icon name="logout" className="sc-lead" /> Cerrar sesión en todos los dispositivos
          </button>
          <button className="sc-btn btn btn-danger" onClick={logout}>
            Cerrar sesión
          </button>
        </div>
      </Section>
    </Panel>
  );
}

function E2EEPanel({ uid, handle }: { uid: string; handle: string }) {
  const id = identity();
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);
  return (
    <div className="space-y-3 text-sm">
      <p className="text-mute">
        Tus mensajes, adjuntos, recordatorios y notas Yo a Yo se cifran en tu dispositivo (X25519 + AES-256-GCM, firmados con Ed25519). El servidor solo guarda
        texto cifrado; tu llave privada viaja únicamente dentro de tu bóveda cifrada con tu contraseña (PBKDF2 600 000 iteraciones).
      </p>
      {id ? (
        <div>
          <div className="text-xs text-mute">Tu huella de seguridad (compárala en persona con tus amigos):</div>
          <code className="mt-1 block rounded bg-panel2 p-2 font-mono text-xs break-all">{fingerprint(b64(id.xPk), b64(id.edPk))}</code>
        </div>
      ) : (
        <p className="text-yellow-400"><Icon name="warning" className="sc-lead" /> Este dispositivo no tiene tus llaves desbloqueadas.</p>
      )}
      {!show ? (
        <button className="sc-btn btn btn-ghost" onClick={() => setShow(true)}>
          <Icon name="key" className="sc-lead" /> Regenerar llaves E2EE
        </button>
      ) : (
        <form
          className="space-y-2 rounded-lg border border-line p-3"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            try {
              await regenerateKeys(uid, handle, pw);
              toast("🔑 Llaves regeneradas: tus chats se re-cifraron con llaves nuevas");
              setShow(false);
              setPw("");
            } catch (er) {
              toast(errMsg(er));
            } finally {
              setBusy(false);
            }
          }}
        >
          <p className="text-xs text-mute">
            Úsalo si crees que un dispositivo tuyo fue comprometido: se crea una identidad nueva, todos tus chats rotan a una llave nueva y tus amigos verán un
            aviso para verificar tu nueva huella. El historial que ya tienes se conserva.
          </p>
          <input className="sc-input input" type="password" placeholder="Confirma tu contraseña" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} required />
          <div className="flex gap-2">
            <button className="sc-btn btn btn-danger" disabled={busy}>
              {busy ? "Regenerando…" : "Regenerar ahora"}
            </button>
            <button type="button" className="sc-btn btn btn-ghost" onClick={() => setShow(false)}>
              Cancelar
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
