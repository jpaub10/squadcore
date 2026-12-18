// Plantillas .css descargables (documentadas en español) + utilidades de importación.
// Todo lo que contienen pasa el sanitizador (cliente y servidor): los comentarios se eliminan al
// guardar, el resto se valida y re-serializa.

const HEADER = (title: string, extra: string) => `/* ============================================================================
   ${title}
   ----------------------------------------------------------------------------
   Cómo usarla:
   1. Edita este archivo con cualquier editor (VS Code, Notepad++, el celular…).
   2. En SquadCore: 🎨 Estudio → "📤 Subir / Importar .css" (o pégalo en el editor).
   3. Se valida, se aplica al instante y se sincroniza en todos tus dispositivos.

   Reglas de seguridad (se rechaza el archivo si las incumple):
   - Nada de expression(), javascript:, behavior, -moz-binding.
   - @import SOLO de https://fonts.googleapis.com (Google Fonts).
   - url(...) solo https:// o /uploads/ (tus subidas).
   - Selectores de atributo solo data-*, aria-* y algunos inofensivos (role, type…).
   - Sin @font-face (usa Google Fonts) · máximo 64 KB.
${extra}   Los comentarios se eliminan al guardar: guarda tu copia original.
   ============================================================================ */
`;

export function appTemplate(current: Record<string, string> = {}): string {
  const v = (name: string, fallback: string) => current[name]?.trim() || fallback;
  return `${HEADER("PLANTILLA CSS BASE DE SQUADCORE · squadcore-app-template.css", "")}
/* Fuente opcional de Google Fonts (debe ir al principio del archivo).
   Descomenta y cambia "Inter" por la que quieras:
@import url("https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&display=swap");
*/

/* ---------------------------------------------------------------------------
   1. VARIABLES GLOBALES
   Cambiar estas variables es la forma más rápida de re-colorear TODA la app.
   Los colores aceptan #hex, rgb(), hsl() o color-mix().
   --------------------------------------------------------------------------- */
:root {
  --sc-bg: ${v("--sc-bg", "#0b141a")};          /* fondo general de la aplicación */
  --sc-panel: ${v("--sc-panel", "#111b21")};       /* barra lateral, cabeceras y tarjetas */
  --sc-panel2: ${v("--sc-panel2", "#202c33")};      /* campos de texto, hover, cajas secundarias */
  --sc-line: ${v("--sc-line", "#2a3942")};        /* bordes y separadores */
  --sc-fg: ${v("--sc-fg", "#e9edef")};          /* texto principal */
  --sc-mute: ${v("--sc-mute", "#8696a0")};        /* texto secundario (horas, ayudas) */
  --sc-accent: ${v("--sc-accent", "#00a884")};      /* color de acento: botones, enlaces, foco */
  --sc-accent2: ${v("--sc-accent2", "#53bdeb")};     /* acento secundario (menciones, insignias) */
  --sc-onaccent: ${v("--sc-onaccent", "#ffffff")};    /* texto encima del acento */
  --sc-mine: ${v("--sc-mine", "#005c4b")};        /* burbuja de MIS mensajes */
  --sc-theirs: ${v("--sc-theirs", "#202c33")};      /* burbuja de los mensajes de los demás */
  --sc-chat-bg: ${v("--sc-chat-bg", "#0b141a")};     /* fondo del área de mensajes */
  --sc-chat-aurora: ${v("--sc-chat-aurora", "1")};     /* luces de colores del fondo del chat (0 = apagadas) */
  --sc-chat-doodles: ${v("--sc-chat-doodles", "1")};    /* patrón de dibujitos del fondo (0 = sin patrón) */
  --sc-radius: ${v("--sc-radius", "10px")};       /* redondeo general (burbujas, tarjetas) */
  --sc-font: ${v("--sc-font", "system-ui, sans-serif")}; /* tipografía de la interfaz */
  /* capas sobre fotos/vídeo y velos (antes fijos en negro/blanco) */
  --sc-backdrop: ${v("--sc-backdrop", "#000")};     /* velo detrás de ventanas y menús */
  --sc-shade: ${v("--sc-shade", "#000")};        /* sombreados suaves (código, citas, hover) */
  --sc-hilite: ${v("--sc-hilite", "#fff")};       /* brillos suaves sobre vídeo / tarjetas */
  --sc-stage: ${v("--sc-stage", "#000")};        /* fondo de vídeos y pantalla compartida */
  --sc-on-media: ${v("--sc-on-media", "#fff")};    /* texto e iconos encima de vídeo/fotos */
  --sc-tile: ${v("--sc-tile", "#171717")};       /* recuadros de la llamada sin cámara */
  --sc-danger: ${v("--sc-danger", "#c0392b")};      /* botones de peligro (borrar, colgar) */
}
/* Alias de solo lectura que puedes USAR en tus reglas: --bg-app --bg-surface --bg-elevated --bg-chat
   --accent --accent-2 --on-accent --text-main --text-muted --border --radius --danger --backdrop
   Clases estables: .sc-btn .sc-input .sc-card .sc-modal .sc-menu .sc-menu-item .sc-badge .sc-lightbox
   .sc-profile-card .sc-profile-banner .sc-user-menu .sc-cropper .sc-theme-colors
   Animación al entrar a un chat: .sc-enter .sc-enter-<fade|slide|zoom|glitch|blur|typewriter|flash|custom> */

/* ---------------------------------------------------------------------------
   2. ESTRUCTURA PRINCIPAL
   .app-shell  → contenedor raíz (barra lateral + área principal)
   .sidebar    → barra lateral con la lista de chats
   .main-area  → zona derecha (chat, muro, ajustes…)
   --------------------------------------------------------------------------- */
.app-shell {
  /* background: linear-gradient(160deg, var(--sc-bg), #000); */
}

.sidebar {
  /* border-right: 1px solid var(--sc-line); */
  /* backdrop-filter: blur(8px); */
}

.main-area {
}

/* Barra superior de navegación (cuando eliges el diseño "barra arriba") */
.sc-topnav {
}

/* ---------------------------------------------------------------------------
   3. CABECERA DEL CHAT
   Nombre del contacto/sala, estado y botones (🔄 🔎 👥).
   --------------------------------------------------------------------------- */
.chat-header {
  /* box-shadow: 0 2px 10px rgb(0 0 0 / 0.25); */
}

/* ---------------------------------------------------------------------------
   4. ÁREA DE MENSAJES
   .messages-box             → caja con scroll que contiene todos los mensajes
   .msg-row                  → fila de un mensaje (contiene avatar, burbuja, hora…)
   .msg-row.me               → mis mensajes
   .msg-row.other            → mensajes de los demás
   .msg-bubble               → la burbuja (estilos WhatsApp y Cápsula)
   [data-bot="true"]         → respuestas del gemelo digital 🤖
   .sc-time                  → hora del mensaje
   .sc-avatar                → avatares
   .sc-lock                  → candado 🔒 de cifrado E2EE
   --------------------------------------------------------------------------- */
.messages-box {
  /* background-image: url("https://res.cloudinary.com/…/patron.png"); */
  /* background-size: 320px; */
}

.msg-row {
}

.msg-row.me .msg-bubble {
  /* background: linear-gradient(135deg, var(--sc-mine), var(--sc-accent)); */
  /* border-radius: 18px 18px 4px 18px; */
}

.msg-row.other .msg-bubble {
  /* border: 1px solid var(--sc-line); */
  /* border-radius: 18px 18px 18px 4px; */
}

/* Imágenes del chat: tamaño máximo (se adaptan solas a móvil/PC respetando la proporción) */
:root {
  /* --sc-img-max-w: min(340px, 72vw); */
  /* --sc-img-max-h: min(380px, 55vh); */
}

.msg-image {
  /* border-radius: 14px; */
}

.msg-row[data-bot="true"] .msg-bubble {
  /* opacity: 0.92; */
}

.sc-time {
  /* font-variant-numeric: tabular-nums; */
}

.sc-avatar {
  /* border-radius: 30%;  avatar "squircle" */
}

/* ---------------------------------------------------------------------------
   5. CAJA DE ESCRITURA (COMPOSER)
   .composer           → barra inferior completa
   .composer textarea  → el campo donde escribes
   --------------------------------------------------------------------------- */
.composer {
}

.composer textarea {
  /* border-radius: 999px; */
}

/* ---------------------------------------------------------------------------
   6. VENTANAS Y TARJETAS
   .modal-card → ventanas emergentes (crear grupo, editar incluidos…)
   .card       → tarjetas en general
   .btn, .btn-accent, .btn-ghost, .btn-danger → botones
   .input      → campos de texto
   --------------------------------------------------------------------------- */
.modal-card {
  /* box-shadow: 0 20px 60px rgb(0 0 0 / 0.5); */
}

.btn-accent {
  /* text-transform: uppercase; letter-spacing: .04em; */
}

.input:focus {
  /* outline: 2px solid var(--sc-accent2); */
}

/* ---------------------------------------------------------------------------
   7. ICONOS
   Todos los iconos son SVG de trazo que heredan el color del texto.
   .sc-icon              → todos los iconos
   .sc-icon-NOMBRE       → uno concreto. Nombres útiles: chat, friends, wall, calendar,
                           apps, settings, admin, search, sync, bell, bell-off, lock,
                           attach, emoji, send, reply, edit, trash, bot, back, close…
   .sidebar .sc-icon     → solo los de la barra lateral (o .composer, .chat-header…)
   --------------------------------------------------------------------------- */
:root {
  --sc-icon-size: 1.15em;   /* tamaño (relativo al texto) */
  --sc-icon-stroke: 2;      /* grosor del trazo: 1.5 = fino, 2.5 = grueso */
  /* --sc-icon-color: var(--sc-accent);   descomenta para colorear TODOS los iconos */
}

.sc-icon-send {
  /* transform: rotate(-20deg); */
}

.sidebar .sc-icon {
  /* color: var(--sc-accent); */
}

/* ---------------------------------------------------------------------------
   8. BARRAS DE DESPLAZAMIENTO
   --------------------------------------------------------------------------- */
.scroll-thin::-webkit-scrollbar {
  width: 8px;
}

.scroll-thin::-webkit-scrollbar-thumb {
  background: var(--sc-line);
  border-radius: 8px;
}

.scroll-thin::-webkit-scrollbar-thumb:hover {
  background: var(--sc-accent);
}

/* ---------------------------------------------------------------------------
   9. ANIMACIONES
   Define tus @keyframes y úsalos con animation: nombre duración …
   --------------------------------------------------------------------------- */
@keyframes sc-aparecer {
  from {
    opacity: 0;
    transform: translateY(6px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

/* Descomenta para que cada mensaje nuevo aparezca con una animación suave:
.msg-row { animation: sc-aparecer 0.25s ease-out; }
*/

/* ---------------------------------------------------------------------------
   10. ADAPTAR A MÓVIL
   --------------------------------------------------------------------------- */
@media (max-width: 768px) {
  .msg-bubble {
    /* font-size: 15px; */
  }
}
`;
}

export function wallTemplate(): string {
  return `${HEADER(
    "PLANTILLA CSS DEL MURO DE PERFIL · squadcore-wall-template.css",
    `   - ESTE CSS SOLO AFECTA A TU MURO: todos los selectores se encapsulan
     automáticamente dentro de #profile-wall-TU_ID (equivale a #profile-wall-root),
     así que no puedes (ni necesitas) romper el resto de la app ni otros muros.
     Escribe los selectores tal cual, sin el prefijo.
`,
  )}
/* ---------------------------------------------------------------------------
   1. LIENZO
   .wall-canvas → superficie donde se colocan los widgets (collage)
   --------------------------------------------------------------------------- */
.wall-canvas {
  /* filter: saturate(1.2); */
  /* cursor: url("https://res.cloudinary.com/…/cursor.png"), auto; */
}

/* ---------------------------------------------------------------------------
   2. WIDGETS
   .wall-widget                 → cada elemento del collage
   [data-kind="text"]           → notas de texto
   [data-kind="image"]          → imágenes / GIFs
   [data-kind="sticker"]        → stickers / emojis grandes
   [data-kind="identity"]       → tarjeta de identidad
   [data-kind="guestbook"]      → libro de visitas
   .wall-card                   → la tarjeta interior de cada widget
   --------------------------------------------------------------------------- */
.wall-widget {
  /* transition: transform 0.2s; */
}

.wall-widget:hover {
  /* transform: scale(1.02); */
}

[data-kind="text"] .wall-card {
  /* font-family: "Courier New", monospace; */
}

[data-kind="sticker"] {
  /* animation: muro-flota 3s ease-in-out infinite; */
}

[data-kind="guestbook"] .wall-card {
  /* border: 2px dashed var(--sc-accent); */
}

/* ---------------------------------------------------------------------------
   3. MARCOS
   .frame-thin, .frame-glass → marcos que eliges en el editor del muro
   --------------------------------------------------------------------------- */
.frame-glass {
  /* backdrop-filter: blur(14px) saturate(1.4); */
}

/* ---------------------------------------------------------------------------
   4. ANIMACIONES (los nombres se renombran solos para no chocar con otros muros)
   --------------------------------------------------------------------------- */
@keyframes muro-flota {
  50% {
    transform: translateY(-8px) rotate(2deg);
  }
}

@media (max-width: 768px) {
  .wall-widget {
    /* box-shadow: none; */
  }
}
`;
}

/** Descarga un texto como archivo. */
export function downloadText(name: string, text: string, mime = "text/css") {
  const url = URL.createObjectURL(new Blob([text], { type: `${mime};charset=utf-8` }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Abre el selector de archivos y devuelve el texto de un .css (máx. 64 KB). */
export function pickCssFile(): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".css,text/css,text/plain";
    input.onchange = async () => {
      const f = input.files?.[0];
      if (!f) return resolve(null);
      if (f.size > 64 * 1024) return reject(new Error("El archivo supera 64 KB"));
      resolve(await f.text());
    };
    input.click();
  });
}

/** Lee las variables --sc-* aplicadas ahora mismo (para que la plantilla parta de tu tema). */
export function currentVars(): Record<string, string> {
  const cs = getComputedStyle(document.documentElement);
  const names = ["--sc-bg", "--sc-panel", "--sc-panel2", "--sc-line", "--sc-fg", "--sc-mute", "--sc-accent", "--sc-accent2", "--sc-onaccent", "--sc-mine", "--sc-theirs", "--sc-chat-bg", "--sc-radius", "--sc-font"];
  return Object.fromEntries(names.map((n) => [n, cs.getPropertyValue(n).trim()]));
}
