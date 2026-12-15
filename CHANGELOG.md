# 📜 Novedades de SquadCore

Todos los cambios de cada versión, explicados sin tecnicismos. La versión más reciente va primero.
Las apps se actualizan solas (web, escritorio y, en Android, tras activar una casilla una sola vez).

<!-- Formato: "## vX.Y.Z — AAAA-MM-DD" + un resumen en cursiva + viñetas. La app y las notas de
     cada Release de GitHub leen este archivo: mantenlo así para que se vea bien en todos lados. -->

## v1.5.0 — 2026-12-15

_Android se actualiza solo y ahora puedes ver todas las novedades desde la app._

- 📲 **Actualizaciones automáticas en Android**: activa una sola vez la casilla **"Permitir de esta
  fuente"** (la app te lleva directo a ella) y SquadCore descargará e instalará las versiones nuevas
  por sí mismo, cuando dejes la app en segundo plano. En Android 12 o superior no hay que tocar
  nada más; en versiones anteriores Android pide un toque de confirmación.
- 🔔 Al terminar la actualización recibes una notificación "SquadCore se actualizó a vX".
- 📜 **Novedades dentro de la app**: tras cada actualización aparece "Ver novedades", y en
  **Descargas** está el historial completo de cambios. También está en este archivo del repositorio
  y en las notas de cada versión en GitHub.
- 🛠️ Las versiones nuevas ya no aparecen en Descargas hasta que todos los instaladores (incluido el
  APK) están listos.

## v1.4.2 — 2026-12-15

_Las imágenes llegan antes y ves cómo van llegando._

- ⚡ **Imágenes P2P más rápidas**: la app precarga las imágenes que te envían aunque no tengas el
  chat abierto; al abrirlo ya están. Las siguientes imágenes con la misma persona reutilizan la
  conexión directa (sin volver a negociarla) y las fotos grandes viajan más rápido.
- 📊 **Barra de progreso** y **vista previa borrosa** de la imagen mientras llega (la vista previa
  ocupa ~1 KB y va cifrada dentro del mensaje).
- 🛟 Si la conexión directa no es posible (algunas redes móviles), se usa la copia de respaldo en
  pocos segundos en vez de esperar hasta un minuto.

## v1.4.1 — 2026-12-15

_Imágenes que se ven bien en cualquier pantalla._

- 🖼️ Las imágenes del chat se adaptan al teléfono, al PC y al girar la pantalla, sin deformarse;
  la burbuja se ajusta a la imagen.
- 🔍 **Visor a pantalla completa**: toca una imagen para verla entera; doble toque para tamaño real;
  botón de descarga.
- 🎨 Tamaño máximo personalizable desde tu CSS (`--sc-img-max-w`, `--sc-img-max-h`).
- La tarjeta de "Activa las notificaciones" ya no tapa la cabecera del chat en el teléfono.

## v1.4.0 — 2026-12-15

_Iconos nuevos, gemelo que aprende de verdad y archivos de dispositivo a dispositivo._

- ✨ **Iconos nuevos** en toda la interfaz (en lugar de emojis), y personalizables con CSS
  (`--sc-icon-color`, `--sc-icon-size`, `--sc-icon-stroke`, `.sc-icon-<nombre>`).
- 🤖 **Gemelo local que aprende**: aprende continuamente cómo respondes tú a cada tipo de mensaje y
  ya no usa respuestas genéricas; si no sabe qué dirías, se queda callado. Funciona sin internet y
  en teléfonos modestos.
- 📡 **Imágenes P2P**: si la otra persona está conectada, la imagen va directo de tu dispositivo al
  suyo, sin pasar por el servidor (siempre cifrada). Si está desconectada, se guarda una copia
  cifrada para que le llegue después.
- 🔄 **Actualizaciones automáticas** en la web y en las apps de escritorio.
- 🔔 Las apps piden permiso de notificaciones y envían una **notificación de prueba**; en el navegador,
  botón "Activar y probar".
- 👂 **Nuevo icono** de la app.

## v1.3.0 — 2026-12-15

_Grupos privados, gemelo digital v2 y notificaciones nativas._

- 👥 **Grupos privados** con miembros incluidos/excluidos; el admin controla quién puede ver a quién
  con la "Matriz de Conexiones".
- 🤖 **Gemelo digital v2**: imita tu estilo con cada persona, recuerda el contexto, puede usar IA
  gratuita opcional, simulador en vivo y "modo fantasma" discreto.
- 🔔 **Notificaciones** con foto y nombre, modo detallado/discreto/apagado y silenciar por chat;
  bandeja del sistema en escritorio.
- 🎨 Plantillas CSS comentadas para personalizar la app y tu muro.
- Los avisos de cifrado se pueden cerrar y no vuelven a aparecer tras sincronizar.

## v1.2.1 — 2026-12-15

_Cifrado estable en todos tus dispositivos._

- 🔐 Una sola identidad de cifrado por usuario: entrar desde otro dispositivo ya no rompe los chats.
- 🔄 Botón "Re-sincronizar llaves del chat" y reparación automática.
- 📶 Reconexión más robusta: detecta conexiones caídas, reconecta al volver a la app y muestra
  "Sin conexión" cuando corresponde. Nunca se da por enviado un mensaje que no llegó.

## v1.2.0 — 2026-12-15

_Muro de perfil moldeable._

- 🧱 Muro nuevo como lienzo en blanco: fondos por capas (colores, degradados, imágenes/GIF, efectos),
  cuadrícula, rotación y marcos para cada elemento.
- 📱 App de Android adaptada a pantallas modernas (barras y teclado) y botón directo para
  descargar el APK.

## v1.1.0 — 2026-12-15

_Cifrado de extremo a extremo y personalización total._

- 🔒 **Cifrado de extremo a extremo** en mensajes directos, salas, notas, imágenes y recordatorios:
  ni el servidor puede leerlos. Tu contraseña nunca viaja al servidor.
- ⚡ **Código Libre**: personaliza la app con tu propio CSS y JSON (con modo seguro).
- Cerrar sesión en todos los dispositivos y protección contra robo de sesión.

## v1.0.0 — 2026-12-15

_Primera versión._

- 💬 Chat privado por invitación: salas del squad, mensajes directos y notas "Yo a Yo".
- 🧑‍🤝‍🧑 Amigos con código SC#, muros de perfil, calendario y recordatorios.
- 🌐 Web instalable (PWA) y apps para Android, Windows, macOS y Linux.
