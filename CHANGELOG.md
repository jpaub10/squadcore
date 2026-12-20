# 📜 Novedades de SquadCore

Todos los cambios de cada versión, explicados sin tecnicismos. La versión más reciente va primero.
Las apps se actualizan solas (web, escritorio y, en Android, tras activar una casilla una sola vez).

<!-- Formato: "## vX.Y.Z — AAAA-MM-DD" + un resumen en cursiva + viñetas. La app y las notas de
     cada Release de GitHub leen este archivo: mantenlo así para que se vea bien en todos lados. -->

## v1.16.2 — 2026-12-20

_La Discoteca ahora es solo audio y se minimiza sin estorbar._

- 🎧 **Solo audio**: en vez del video se ve la portada de la canción girando como un disco
  (si quieres el video, actívalo en ⚙️).
- 🏷️ **Minimizar sin estorbar**: elige cómo queda al minimizar. **Pestaña** (por defecto) es un disquito
  medio escondido en el borde que muestra los controles al tocarlo y se vuelve a esconder solo.
  **Burbuja** es solo el disco en una esquina. **Barra** muestra título y controles.
- ⚙️ **Nueva pestaña de ajustes** en la Discoteca: mostrar u ocultar el video, estilo al minimizar, en qué
  esquina se pone y qué tan transparente queda cuando no lo usas. Se guarda en cada dispositivo.

## v1.16.1 — 2026-12-20

_En el Cine nadie puede adelantar la película._

- ⏩ **Sin adelantar**: ni el líder ni nadie puede saltar hacia delante (ni con la barra ni con botones);
  el servidor lo impide aunque alguien use una versión vieja de la app. Pausar, reanudar y **volver
  atrás** para repetir una escena siguen funcionando.

## v1.16.0 — 2026-12-20

_¡Llega la Discoteca! Música de YouTube juntos, chats con clave, menú de cada chat y actualizaciones al instante._

- 🪩 **Discoteca** (en cada chat, botón 🎵): pega links de YouTube (uno o varios a la vez) y suenan para
  todos al mismo segundo. **Cola compartida**: cualquiera añade, **vota 👍** para que una suene antes,
  la pone ya, la quita o salta a la siguiente. Historial para volver a poner las que ya sonaron.
  - 🎧 **Solo música** o 📞 **Música + llamada**: cada quien elige si solo escucha o también habla.
  - 🎚️ **Mezcla**: volumen de la música, de las voces y de **cada persona** de la llamada, y la música
    **baja sola cuando alguien habla**. Perfiles listos para probar (Fiesta, Equilibrado, Charla, Gaming,
    Estudio, Solo música) y puedes **crear el tuyo a partir de cualquiera** (se guarda en tus dispositivos).
  - Sigue sonando aunque cambies de chat: **mini reproductor** flotante con pausa y siguiente.
- 🎵 **Canción en tu perfil y muro**: en _Editar perfil_ pega un link de YouTube; quien vea tu perfil o tu
  muro la escucha con un toque (si el link lleva `?t=90`, empieza en ese segundo).
- 📱 **Menú de cada chat** como en WhatsApp: **mantén pulsado** (móvil) o **clic derecho** (PC) sobre un
  chat: abrir, ver perfil o foto, marcar como leído, subir al principio, silenciar, archivar, bloquear con
  clave, personalizar y borrar (Yo a Yo).
- 🔐 **Chats con clave**: bloquea los chats que quieras con un PIN o contraseña. En la lista salen como
  «Chat bloqueado», piden la clave cada vez que entras, sus notificaciones no muestran el texto y se
  vuelven a bloquear al salir. ¿La olvidaste? Se quita con la contraseña de tu cuenta.
- ⚡ **Actualizaciones en caliente**: en cuanto sale una versión, aparece el aviso **sin cerrar la app**.
  En la web se aplica con un toque; en PC y Android se prepara apenas GitHub publica el instalador.
- 👁 **Mírate como te ven**: toca tu foto (arriba a la izquierda) para **ver tu foto de perfil** y **tu perfil
  como lo ven los demás** (si estás «invisible», sales desconectado). También desde _Ajustes → Perfil_.
- 💬 **Cine: subtítulos a tu gusto**: actívalos o quítalos (solo para ti) en videos con subtítulos y en YouTube.
- 🧹 Pulido: el aviso de notificaciones ya no tapa la cabecera del chat, sin candado repetido en la lista.

## v1.15.0 — 2026-12-20

_El Cine ya no se queda «reconectando» y ahora también sirve con YouTube._

- 🎬 **Adiós al bucle de «reconectando»**: si el video carga lento, el Cine espera (⏳ Cargando…) en
  vez de saltar hacia delante y recargar desde cero una y otra vez.
- ⚠️ **Errores claros**: si un link no es un video de verdad (Drive, Mega, páginas de películas…) o el
  formato no es compatible (muchos .mkv/.mov con H.265 o audio AC3), te lo dice y ofrece
  **Reintentar** o **Elegir otra película**, en lugar de reintentar para siempre.
- ✅ **Se comprueba antes de empezar**: el link se prueba al pulsar Iniciar, y el archivo se revisa en
  tu equipo **antes** de subirlo (no esperas a subir 1 GB para descubrir que no se puede ver).
- ▶️ **YouTube en el Cine**: pega un link de YouTube (watch, youtu.be, shorts, live) y todos lo ven
  sincronizado; el líder pausa, adelanta y reanuda para todos. Algunos videos no dejan verse fuera de
  YouTube: en ese caso el Cine lo avisa.
- 📡 Los cortes de red se reintentan solos (hasta 5 veces) volviendo al mismo segundo.

## v1.14.0 — 2026-12-19

_Borra tus chats Yo a Yo, pon un GIF al entrar a un chat y adiós al menú del navegador._

- 🗑️ **Borrar chats Yo a Yo**: con el botón de la papelera al pasar el ratón por el chat en la lista,
  o desde el menú del chat (**Borrar este chat**). Pide confirmación y borra también sus notas.
- 🎞️ **GIF en pantalla al entrar**: en _Personalizar chat → Animación al entrar_ elige **GIF en pantalla**,
  sube tu GIF (o pega su enlace) y decide cuánto tiempo se queda (0,5–8 s) y si ocupa toda la pantalla,
  se ve entero o sale en el centro. Aparece encima de todo, siempre desde el principio, y se quita solo
  o al tocarlo. Puede ser uno distinto por chat o el mismo para todos.
- 🌊 **Animaciones más fluidas**: arrancan un fotograma después de abrir el chat (ya no compiten con la
  carga de los mensajes), movimientos más cortos y por GPU, y curva «Fluida» por defecto.
- 🖱️ **Sin el menú del navegador**: el clic derecho ya no muestra «Atrás / Recargar / Inspeccionar».
  Sigue funcionando en las cajas de texto para poder pegar y corregir.

## v1.13.0 — 2026-12-18

_Gemelo digital mucho más tú, y deslizar para responder hacia cualquier lado._

- 🤖 **Tu estilo con cada persona**: el gemelo aprende tus muletillas y jerga, si usas tildes o `¿¡`,
  si estiras letras («siii»), cómo te ríes, tus emojis por chat, el largo típico de tus mensajes y si
  mandas varios mensajitos seguidos. En chats con pocos mensajes mezcla tu estilo general.
- 🧵 **Sigue el hilo**: lee los últimos 30 mensajes, detecta preguntas pendientes, planes (horas, días,
  lugares, juegos, música) y bromas en curso, responde al conjunto si te escribieron varias veces y no
  repite lo que ya dijo en ese chat.
- ⚡ **Con API key gratis** (Groq, Gemini u **OpenRouter**, nuevo): respuestas de 1 o 2 burbujas según
  cómo escribes, recortadas a tu largo y con tu ortografía. **Sin key**: usa tu memoria y, si no hay
  nada parecido, arma la respuesta solo con tus propias frases de ese tipo de mensaje; si no sabe, calla.
- ⏱️ **Más humano**: tarda según lo que lee y lo que escribe (2,5–8 s) y vuelve a «escribir…» entre burbujas.
- 🏷️ **Etiqueta**: visible para todos, **solo para mí** (nuevo) o camuflaje total.
- 📊 **Panel**: «ver estilo» por chat, botón **🔄 Re-entrenar con historial actual** y simulador que
  muestra las burbujas y el contexto que tuvo en cuenta.
- 👉👈 **Deslizar para responder**: ahora hacia la derecha **o** la izquierda, en tus mensajes y en los
  de los demás, como en WhatsApp.

## v1.12.2 — 2026-12-18

_Android: adiós definitivo al aviso «Lista para recibir llamadas»._

- 🙈 **Sin aviso fijo**: en Android 9 o superior el servicio que recibe llamadas con la app cerrada ya
  no muestra ninguna notificación en la barra ni en la cortina; las llamadas y los mensajes siguen
  llegando igual. Si algún día quieres verlo, actívalo en Ajustes del teléfono → SquadCore →
  Notificaciones → «Conexión en segundo plano». (Android 8 lo sigue necesitando: queda mínimo y silencioso.)

## v1.12.1 — 2026-12-18

_Android: el aviso «Lista para recibir llamadas» ahora sí queda en silencio en los teléfonos que ya tenían la app._

- 🤫 **Aviso de segundo plano silencioso**: Android no deja cambiar un canal de notificación ya creado,
  así que los ajustes «sin sonido / sin vibración» de la versión anterior no llegaban a quien ya tenía
  la app. Ahora se usa un canal nuevo, de importancia mínima, sin sonido, vibración, luz ni globo, y se
  borra el viejo. Si lo habías bloqueado, sigue bloqueado.

## v1.12.0 — 2026-12-18

_Cine en grupo, audio que cuida tus oídos, notificaciones agrupadas con respuesta rápida y permisos en un toque._

- 🎬 **Cine**: en el menú ⋮ de cualquier chat. Pega un link directo de video (`.mp4`, `.webm`, `.m3u8`)
  o sube una película desde tu equipo (se borra sola 30 min después de la función). Todos ven el mismo
  segundo; solo el líder pausa, reanuda o adelanta, y si alguien se atrasa se ajusta solo. Imagen limpia,
  sin los filtros ni efectos del tema; selector de búfer/calidad y reconexión automática.
- 🎧 **Audio más limpio**: realce de claridad de voz y limitador de picos en tu micrófono. Nuevo selector
  *Salida: Auto / 🎧 Audífonos / 🔊 Altavoz*: con audífonos limita el volumen máximo para proteger tus
  oídos; con altavoz realza la voz y fuerza la cancelación de eco.
- 🔔 **Notificaciones estilo WhatsApp**: los mensajes de un chat se juntan en una sola notificación, con
  botones **Responder** y **Marcar como leído** (este último sin abrir la app).
- 🤫 **Adiós al aviso repetido** «Lista para recibir llamadas» en Android: aparece una sola vez y en silencio.
- 🔐 **Permisos del dispositivo**: en Ajustes, «Verificar y activar permisos» revisa y pide notificaciones,
  micrófono, cámara y fotos según tu dispositivo (en Android lo pide solo la primera vez).
- 🏅 **Medallas sin parpadeo**: la ventana de medallas abre en un solo paso.

## v1.11.1 — 2026-12-18

_Arreglos: las fechas del chat ya no se enciman, «←» en un muro vuelve al chat de donde viniste y el menú de un usuario ya no choca con las medallas._

- 📅 **Fechas del chat**: al desplazarte, la fecha del día nuevo empuja a la anterior y solo se ve una
  a la vez (se acabó el «MARTES, 1AYERDICIEMBRE»). La píldora es más sólida para que se lea siempre.
- ↩️ **Volver desde un muro**: si abriste el muro de alguien desde un chat, «←» (o el botón atrás del
  teléfono) te devuelve a ese mismo chat, no a la lista.
- 🏅 **Nombre y medallas por separado**: tocar el nombre abre solo «Ver foto / Ver perfil / Ver muro» y
  tocar las medallas abre solo las medallas; nunca los dos a la vez.
- 🍎 **Mac y iPhone**: instrucciones actualizadas para abrir la app en macOS reciente (Intel y Apple
  Silicon) y para instalar SquadCore en iPhone/iPad desde Safari.

## v1.11.0 — 2026-12-18

_Perfil completo con banner propio y recorte circular de la foto, colores de cualquier tema sin leer código, horas jugadas estilo Discord y una animación a tu gusto al entrar a cada chat._

- 🪪 **Editar perfil**: en tu muro o en Ajustes → «Editar perfil». Al elegir foto aparece el **círculo de
  recorte**: arrastra y haz zoom (con dos dedos en el teléfono) para elegir qué se ve. Los GIF animados se
  suben tal cual.
- 🖼️ **Banner «Muro 2»**: tu perfil tiene un banner propio con fondo (color, degradado, imagen o GIF) y
  encima stickers, textos y GIF que mueves, giras y estiras como en el muro.
- 👤 **Tocar a alguien** ahora da 3 opciones claras: **Ver foto de perfil** (a pantalla completa),
  **Ver perfil** (banner, bio, estado, actividad, `SC#`, rol y horas jugadas) y **Ver muro**.
- 🎛️ **Muro aún más tuyo**: cada elemento tiene «Ajustes finos»: color, opacidad, desenfoque, efecto
  vidrio, tono, saturación, brillo, esquinas, borde y sombra. El fondo suma tono, opacidad de la imagen
  y un tinte de color.
- 🎨 **Colores del Tema**: al importar un `.css` o un `.squadtheme.json` (tuyo o de un amigo) verás todos
  sus colores en una lista en español (Fondo principal, Burbuja mía, Acento, Bordes…) con selector de
  color y opacidad. Cambias uno, se ve al instante y lo puedes volver a exportar.
- 🧩 **Toda la app sigue tu tema**: ventanas, menús, desplegables, casillas, barras de desplazamiento,
  llamadas y pantalla compartida usan los colores del tema (nada de zonas blancas o desencajadas).
- 🎮 **Juegos & Actividad** (Ajustes): agrega cualquier juego eligiendo su **.exe** o escribiendo el nombre
  del proceso, con ícono propio. Tus amigos ven «Jugando a X · hace 1 h 23 min» y SquadCore **cuenta tus
  horas jugadas** por juego (sesión actual + total), visibles en tu perfil. Desde el teléfono o la web se
  ve la actividad de quien juega en PC.
- 🎬 **Animación al entrar a un chat**: en «Personalizar chat» elige fade, slide, zoom, glitch CRT,
  desenfoque, máquina de escribir, flash de acento o la tuya propia, con duración y curva. Para ese chat o
  para todos. Si tu sistema pide «reducir movimiento», se desactiva.

## v1.10.0 — 2026-12-18

_Enlaces que se abren con un toque, compartir a SquadCore desde Instagram y otras apps, y pantalla compartida nítida que ya no se sale de pantalla completa._

- 🔗 **Enlaces clickeables** en mensajes, temas de grupo y bios (también los que empiezan con
  `www.`). En la app de PC y de Android se abren en tu navegador, sin cerrar SquadCore. Los enlaces
  peligrosos (`javascript:`, `data:`) nunca se activan.
- 📤 **Compartir con SquadCore**: desde Instagram, Reels, la galería o el navegador, toca
  «Compartir» → SquadCore y elige **a qué chat o grupo** enviarlo. Funciona en la app de Android y en
  la web instalada en el teléfono. Se pueden enviar texto, enlaces e imágenes (los videos aún no se
  adjuntan: se envía el enlace).
- 🖥️ **Arreglo**: la pantalla compartida ya no se sale de pantalla completa al hacer doble clic o
  cuando alguien habla. Nuevo botón ⛶ para entrar y salir.
- ✨ **Pantalla compartida nítida**: el texto se lee. Nuevas calidades **720p 30 FPS**,
  **1080p 30 FPS** (la de por defecto) y **1080p 60 FPS**, y puedes **cambiar la calidad mientras
  transmites** desde los controles de la llamada.

## v1.9.0 — 2026-12-16

_Rifas en los chats, medallas de amistad, sonidos de notificación a tu gusto, pantalla compartida a pantalla completa, compartir pantalla desde el teléfono y llamadas que por fin llegan con la app cerrada en Android (Samsung incluido)._

- 🎟️ **Rifas**: en cualquier chat → «Crear rifa». Pones qué se rifa, el premio, cuántos ganadores y, si
  quieres, una hora de sorteo automático. Todos se apuntan con un toque y, al sortear, sale una
  **ruleta** con los participantes y el anuncio del ganador. El sorteo es **justo y verificable**: nadie
  (ni quien la crea, ni el servidor) puede elegir al ganador, y tu app lo comprueba (✔). Título y premio
  van cifrados.
- 🏅 **Amistad y medallas**: mientras más chatean dos personas, más sube su **nivel de amistad**
  (Conocidos → Compas → Amigos → Mejores amigos → Hermanos → Leyendas) y ganan **21 medallas**: por
  mensajes, **rachas** de días seguidos hablando, días juntos, horas en llamada, aniversario y
  «conversación pareja». Aviso al ganar una nueva, 🔥 racha junto al nombre del chat y ranking en
  Ajustes → Mis amistades.
- 🔔 **Sonidos de notificación personalizados**: 12 tonos nuevos (pop, burbuja, campanitas, marimba,
  moneda, arpa…), o **sube los tuyos**. Elige uno para mensajes, menciones, grupos y **tono de llamada**,
  y otro distinto **por contacto** (Personalizar chat → sonido de mensajes y tono de llamada propios).
- 🖥️ **Pantalla compartida a pantalla completa** en PC y teléfono: botón ⛶ o doble clic. En el teléfono
  oculta las barras y gira a horizontal; **pellizca para hacer zoom** y arrastra para moverte (en PC,
  rueda del ratón).
- 📱 **Compartir pantalla desde el teléfono** (app de Android) en llamadas y en el escritorio remoto.
- 📞 **Llamadas con la app cerrada en Android**: ahora te llegan aunque la app esté cerrada, el teléfono
  bloqueado o Samsung la haya dormido: pantalla completa con **tono de llamada** hasta que contestes o
  rechaces, y arranca sola al encender el teléfono. También llegan avisos de mensajes con la app cerrada.
  Si a tu teléfono le falta un permiso, la app te muestra cuál y te lleva a activarlo (Ajustes → Llamadas
  con la app cerrada), con los pasos para Samsung.

## v1.8.0 — 2026-12-16

_La versión estable: más fluida, llamadas en segundo plano con burbuja, perfiles de audio y video para exigentes, escritorio remoto, mensajes con clave, cada chat a tu gusto, fotos de perfil que ya no se pierden y marcos nuevos para el mural._

- ⚡ **Rendimiento avanzado** (Ajustes → Rendimiento): modos **Automático**, **Máxima calidad**,
  **Equilibrado** y **Ahorro / juego** (apaga animaciones, fondos animados y desenfoques para que el
  juego tenga toda la máquina), o a tu medida. También: cuándo precargar fotos y videos (siempre, solo
  con Wi‑Fi, nunca), calidad de las fotos que envías, espacio usado con botón para **liberar caché**, y
  un medidor de FPS. Los chats largos se desplazan más suave.
- 📞 **Llamadas en segundo plano**: en Android la llamada **sigue con la pantalla bloqueada** y deja una
  notificación fija con **Silenciar** y **Colgar**; las **llamadas entrantes aparecen en la pantalla
  bloqueada** con Contestar / Rechazar; y al salir de la app aparece una **burbuja flotante** sobre otras
  apps (se activa en los ajustes de la llamada). En PC y web, si miras otro chat durante una llamada,
  aparece una **burbuja que se arrastra** con silenciar y colgar, y una **mini ventana siempre encima**.
- 🎛️ **Perfiles de llamada** para los quisquillosos: Equilibrado, Gaming (mínima CPU), Alta fidelidad,
  Conexión mala, Lugar ruidoso, o crea y guarda los tuyos. Ajustes avanzados: ganancia del micro,
  **puerta de ruido** con medidor, filtro de graves, compresor, sensibilidad de voz, calidad Opus (kbps,
  FEC, DTX), volumen de salida, y para la cámara: resolución, FPS, bitrate, códec (VP8/VP9/H.264/AV1),
  qué priorizar si la red va mal y efecto espejo.
- 🖥️ **Escritorio remoto** (en un chat directo → Escritorio remoto): **pide ver** la pantalla de un amigo
  o **pide controlar** su equipo, o al revés: **muéstrale la tuya** o **dale el control para que te
  ayude**. Siempre con permiso: quien comparte ve un **aviso rojo fijo** con «Quitar control» y
  «Terminar», y en PC **Ctrl+Shift+F12** corta al instante. Va directo entre los dos equipos, cifrado y
  sin grabarse. Controlar el ratón y el teclado requiere que quien comparte use la app de PC.
- 🔐 **Mensajes con clave**: como los efímeros, pero se pueden abrir **cuando quieras** poniendo una clave.
  **Cada persona tiene su propia clave** (tú abres con la tuya y tu amigo con la suya). Se vuelven a
  cerrar solos al salir; en la lista de chats solo se ve «🔐 Mensaje con clave». Se crea o cambia en
  Ajustes → Mensajes con clave, o con el botón del candado al escribir.
- 🎨 **Cada chat a tu gusto** (botón «Personalizar chat»): **apodo** para el contacto (solo lo ves tú),
  **sonido de notificación propio** para ese chat (elige uno o sube el tuyo), colores de tus burbujas y
  las suyas, reacción rápida del doble toque, **ocultar el contenido** en las notificaciones de ese chat
  y vibración.
- 🖼️ **Fotos de perfil arregladas**: ya se pueden poner y **no se pierden** (antes desaparecían cuando el
  servidor se reiniciaba). Se reducen solas para cargar rápido; los GIF animados siguen funcionando.
- 🪟 **12 marcos nuevos para el mural**: Galería, Oro, Madera, Holográfico, RGB gamer, Película, Cyber,
  Sello postal, Sticker, TV retro, Boceto y Aurora.
- 🔊 **Nuevo paquete de sonidos «Clásico de celular»**: fichas, cartas y avisos al estilo de los juegos de
  póker de los celulares de antes (sonidos originales de 8 bits; Ajustes → Sonidos).
- 🧹 Pulido general: correcciones en llamadas, vistas previas y notificaciones, y menos trabajo para el
  equipo mientras usas la app.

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
