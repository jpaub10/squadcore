import { useEffect, useState } from "react";
import { api, isTauri } from "../lib/api";
import { Panel, Section } from "./Panel";

interface Asset {
  name: string;
  browser_download_url: string;
  size: number;
}
interface Release {
  tag_name: string;
  html_url: string;
  published_at: string;
  assets: Asset[];
}

const PLATFORMS: { id: string; icon: string; name: string; match: RegExp; hint: string }[] = [
  { id: "android", icon: "🤖", name: "Android", match: /\.apk$/i, hint: "Abre el .apk y permite “instalar apps desconocidas” para tu navegador." },
  { id: "windows", icon: "🪟", name: "Windows", match: /(setup\.exe|\.msi)$/i, hint: "Si aparece SmartScreen: “Más información” → “Ejecutar de todas formas”." },
  { id: "macos", icon: "🍎", name: "macOS", match: /\.dmg$/i, hint: "Primera vez: clic derecho sobre la app → “Abrir” (no está firmada por Apple)." },
  { id: "linux", icon: "🐧", name: "Linux", match: /\.(AppImage|deb|rpm)$/i, hint: "AppImage: dale permiso de ejecución (chmod +x). O instala el .deb/.rpm." },
];

const mb = (n: number) => `${(n / 1048576).toFixed(1)} MB`;

function detect(): string {
  const ua = navigator.userAgent;
  if (/android/i.test(ua)) return "android";
  if (/iphone|ipad|ipod/i.test(ua)) return "ios";
  if (/windows/i.test(ua)) return "windows";
  if (/mac os/i.test(ua)) return "macos";
  if (/linux/i.test(ua)) return "linux";
  return "";
}

export default function Downloads() {
  const [repo, setRepo] = useState<string | null>(null);
  const [rel, setRel] = useState<Release | null>(null);
  const [err, setErr] = useState("");
  const mine = detect();

  useEffect(() => {
    api<{ github_repo: string | null }>("/api/app-info")
      .then(async (i) => {
        setRepo(i.github_repo);
        if (!i.github_repo) return setErr("El admin aún no configuró GITHUB_REPO en el servidor.");
        const r = await fetch(`https://api.github.com/repos/${i.github_repo}/releases/latest`, { headers: { Accept: "application/vnd.github+json" } });
        if (!r.ok) throw new Error(r.status === 404 ? "Todavía no hay ninguna versión publicada (o el repositorio es privado)." : `GitHub respondió ${r.status}`);
        setRel(await r.json());
      })
      .catch((e) => setErr(e instanceof Error ? e.message : String(e)));
  }, []);

  const releasesPage = repo ? `https://github.com/${repo}/releases/latest` : "";
  const ordered = [...PLATFORMS].sort((a, b) => (a.id === mine ? -1 : b.id === mine ? 1 : 0));

  return (
    <Panel title="📲 Descargar Apps (PC & Móvil)">
      {rel && (
        <p className="text-sm text-mute">
          Versión <b className="text-fg">{rel.tag_name}</b> · publicada {new Date(rel.published_at).toLocaleDateString()}
        </p>
      )}
      {err && (
        <div className="card p-4 text-sm">
          <p>{err}</p>
          {releasesPage && (
            <a className="btn btn-ghost mt-2" href={releasesPage} target="_blank" rel="noreferrer">
              Abrir página de Releases en GitHub ↗
            </a>
          )}
        </div>
      )}

      {rel &&
        ordered.map((p) => {
          const files = rel.assets.filter((a) => p.match.test(a.name) && !/\.sig$/i.test(a.name));
          return (
            <Section key={p.id} title={`${p.icon} ${p.name}${p.id === mine ? "  · tu dispositivo" : ""}`}>
              {files.length === 0 ? (
                <p className="text-sm text-mute">No disponible en esta versión.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {files.map((f) => (
                    <a key={f.name} href={f.browser_download_url} className={`btn ${p.id === mine ? "btn-accent" : "btn-ghost"}`} rel="noreferrer">
                      ⬇ {f.name} <span className="opacity-70">({mb(f.size)})</span>
                    </a>
                  ))}
                </div>
              )}
              <p className="mt-2 text-xs text-mute">{p.hint}</p>
            </Section>
          );
        })}

      <Section title={`🍏 iPhone / iPad${mine === "ios" ? "  · tu dispositivo" : ""}`}>
        <ol className="list-decimal space-y-1 pl-5 text-sm">
          <li>
            Abre <b>{location.host}</b> en <b>Safari</b> (no en Chrome).
          </li>
          <li>
            Toca <b>Compartir</b> (el cuadrado con la flecha ↑).
          </li>
          <li>
            Elige <b>“Añadir a pantalla de inicio”</b> → <b>Añadir</b>.
          </li>
          <li>Abre SquadCore desde el icono y activa las notificaciones en ⚙️ Ajustes.</li>
        </ol>
        <p className="mt-2 text-xs text-mute">Apple no permite instalar apps fuera de la App Store sin pagar su programa de desarrollador; la PWA es la vía gratuita y recibe notificaciones (iOS 16.4+).</p>
      </Section>

      {!isTauri && (
        <Section title="🌐 Sin instalar nada">
          <p className="text-sm text-mute">
            En Android/PC con Chrome o Edge también puedes usar el menú del navegador → <b>“Instalar app”</b> para tener SquadCore como PWA.
          </p>
        </Section>
      )}
    </Panel>
  );
}
