# 📜 Novedades de SquadCore

Todos los cambios de cada versión, explicados sin tecnicismos. La versión más reciente va primero.
Las apps se actualizan solas (web, escritorio y, en Android, tras activar una casilla una sola vez).

<!-- Formato: "## vX.Y.Z — AAAA-MM-DD" + un resumen en cursiva + viñetas. La app y las notas de
     cada Release de GitHub leen este archivo: mantenlo así para que se vea bien en todos lados. -->

## v1.7.0 — 2026-12-16

_Graba tus llamadas, mira el historial de llamadas en el chat, estados a tu gusto con "Jugando a…" y "Escuchando en Spotify", y sonidos de mesa de póker._

- 🔴 **Grabar llamadas**: botón de grabar en la llamada → **solo audio** o **video y audio**
  (la cuadrícula completa: cámaras, pantallas compartidas y quién está hablando). Se guarda **solo en
  tu dispositivo**: en PC (Windows, macOS, Linux) y Android va a **Descargas/SquadCore**; en la web
  queda en Ajustes → Grabaciones con botón para descargar. Ahí puedes reproducirlas, renombrarlas y
  borrarlas. Mientras grabas, todos en la llamada ven **"🔴 X está grabando"** y suena una campanita.
- 📞 **Historial de llamadas en el chat**, como en WhatsApp: al colgar aparece "Llamada de voz · 5 min
  12 s" o "Videollamada", y en rojo las **perdidas** o **rechazadas**, con botón para volver a llamar.
  En los chats directos, si el otro cuelga, la llamada termina para los dos.
- 🟢 **Estados**: toca tu avatar para elegir **Conectado, Ausente, No molestar o Invisible**, con un
  mensaje ("en clase", "rankeando 🔥"…). Cada quien les pone **su propio nombre, emoji y color**, y
  puede **crear más estados** (Ajustes → Estado y actividad). No molestar silencia avisos y sonidos;
  Invisible hace que te vean desconectado; Ausente se pone solo tras 10 minutos sin usar el equipo.
- 🎮🎵 **Actividad**: la app de PC detecta **a qué estás jugando** y **qué suena en tu Spotify**, y tus
  amigos lo ven en el chat y la lista ("🎮 Jugando a Rocket League", "🎵 Escuchando …"). Cada una se
  puede **activar o desactivar**; si un juego no se detecta, lo agregas por su .exe. En la web y en el
  teléfono puedes poner "Jugando a…" a mano.
- 🃏 **Sonidos de póker** para todo: fichas al enviar y recibir, carta que se voltea al mencionarte,
  barajada al entrar a una llamada, cascada de fichas "all-in" cuando te llaman, y más. Con volumen,
  interruptor y botones para probarlos en Ajustes → Sonidos.

## v1.6.1 — 2026-12-16

_Las imágenes ahora llegan siempre a todos tus dispositivos, y el chat estrena look._

- 🖼️ **Arreglado: las imágenes solo se veían en el dispositivo que las envió.** Ahora intentan
  llegar directo (P2P) y, si no se puede (quien la envió cerró la app, o los datos móviles no dejan
  conectar directo), se bajan de un **buzón cifrado**: una copia ya cifrada de extremo a extremo que
  el servidor guarda sin poder verla y que se borra sola cuando todos la recibieron (máx. 7 días).
- ✨ **Chat renovado**, estilo WhatsApp pero con más onda: fondo con luces de colores y dibujitos
  gamer, burbujas con degradado y colita, tandas de mensajes apiladas, emojis solos en grande,
  palomitas que brillan al leerse, "escribiendo…" con puntitos, botón para bajar con contador de
  mensajes nuevos, barra de escribir en forma de cápsula y botón para tomar foto en el teléfono.
- 📱 En el teléfono la cabecera del chat ya no aplasta el nombre: las opciones extra van en "⋮".
- 🐛 Al reaccionar a un mensaje ya no aparece "Mensaje cifrado… Actualiza SquadCore".
- 🎨 Para tu tema: `--sc-chat-aurora` y `--sc-chat-doodles` (0 a 1) ajustan las luces y el patrón.

## v1.6.0 — 2026-12-16

_Llamadas de voz, videollamadas, canales de voz y compartir pantalla, como en Discord. Y las imágenes vuelven a funcionar, ahora 100% P2P._

- 📞 **Llamadas de voz y videollamadas** en los chats directos y en los grupos: botones de
  teléfono y cámara arriba del chat. A quien llamas le suena aunque tenga la app cerrada (le llega
  una notificación "📞 Te está llamando") y puede contestar o rechazar.
- 🔊 **Canales de voz**: nueva sección "Canales de voz" en la barra lateral ("Sala de voz" y
  "Gaming"). Tocas uno y entras a hablar; ves quién está dentro, quién habla (anillo verde), quién
  está silenciado y quién transmite (EN VIVO). También puedes crear canales de voz privados.
- 🖥️ **Compartir pantalla en alta calidad**: hasta 1440p a 60 FPS, con el sonido del juego.
  Modos "Juego fluido" (prioriza los FPS), "Máxima calidad", "Ligero" y "Texto nítido". Como en
  Discord, tu pantalla solo se envía a quien pulsa "Ver stream", así no gastas subida de más.
- 🎮 **Pensado para jugar**: usa la codificación por hardware de la tarjeta gráfica (H.264) para no
  robarle rendimiento al juego; la voz tiene prioridad sobre el video y sigue clara aunque la red
  falle (corrección de errores) y casi no consume datos cuando nadie habla. En la app de escritorio
  hay **atajos globales** que funcionan con el juego en primer plano: Ctrl+Shift+M silenciar,
  Ctrl+Shift+D ensordecer y **pulsar para hablar** (con una tecla o con los botones laterales del
  ratón). La app ya no se "duerme" en segundo plano mientras estás en llamada.
- 🛡️ **Estable**: si la conexión se corta o cambias de wifi a datos, la llamada se reconecta sola
  sin colgarse. Ves tu ping con cada persona. Ajustes de micrófono, salida, cámara, supresión de
  ruido, cancelación de eco y volumen de cada persona.
- 🔒 Todo va **directo entre los dispositivos** (P2P y cifrado). El servidor solo sabe quién está en
  la llamada; nunca ve ni oye nada.
- 🖼️ **Arreglado el envío de imágenes**: ahora todas las imágenes, también en los grupos, viajan
  **100% P2P** de dispositivo a dispositivo: el servidor nunca recibe tus archivos. Si quien la
  envió está desconectado, te llega en cuanto alguien que la tenga se conecte (se reintenta sola).
- 📸 Las fotos se ajustan antes de enviarse (máximo 2560 px, formato WEBP): pesan mucho menos,
  llegan antes y se borran los datos ocultos como la ubicación GPS. Se aceptan más formatos
  (HEIC/AVIF donde el dispositivo pueda abrirlos).
- 🛠️ Las fotos de perfil y fondos siguen funcionando aunque falle el servicio externo de imágenes.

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
