use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, HashMap};

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    Admin,
    Member,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum UserStatus {
    Pending,
    Active,
    Suspended,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct User {
    pub id: String,
    /// login (minúsculas) — también es el @handle público
    pub handle: String,
    pub display_name: String,
    #[serde(default)]
    pub password_hash: Option<String>,
    pub role: Role,
    pub status: UserStatus,
    pub friend_code: String,
    #[serde(default)]
    pub avatar_url: Option<String>,
    #[serde(default)]
    pub bio: String,
    #[serde(default)]
    pub mood: String,
    #[serde(default)]
    pub clone_enabled: bool,
    #[serde(default)]
    pub friends: Vec<String>,
    #[serde(default)]
    pub prefs: Value,
    #[serde(default)]
    pub admin_note: String,
    pub created_at: i64,
    #[serde(default)]
    pub last_seen: i64,
    /// 0 = contraseña en claro (cuentas antiguas), 1 = el cliente envía PBKDF2(contraseña)
    #[serde(default)]
    pub auth_v: u8,
    /// Llaves públicas E2EE (X25519 + Ed25519). La privada nunca llega al servidor en claro.
    #[serde(default)]
    pub keys: Option<PubKeys>,
    /// llaves públicas anteriores (para verificar firmas de mensajes antiguos)
    #[serde(default)]
    pub key_history: Vec<PubKeys>,
    /// descubrimiento restringido: solo ve (y lo ven) sus conexiones y co-miembros de sus grupos
    #[serde(default)]
    pub restricted: bool,
    /// conexiones que se aplican al aceptar la invitación (matriz elegida por el admin)
    #[serde(default)]
    pub pending_links: Option<Links>,
    /// gemelo en modo fantasma discreto: sin etiqueta 🤖 por mensaje (el chat sigue mostrando
    /// "🤖 Gemelo activo" y el gemelo no niega serlo si se lo preguntan)
    #[serde(default)]
    pub clone_ghost: bool,
    #[serde(default)]
    pub presence: Presence,
    /// 🔐 mensajes con clave: llave pública X25519 + bóveda (privada cifrada con la clave del usuario)
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lock: Option<LockKey>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct PubKeys {
    /// X25519 (intercambio de llaves), base64url 32 bytes
    pub x: String,
    /// Ed25519 (firma), base64url 32 bytes
    pub ed: String,
    pub at: i64,
}

/// Bóveda de llaves privadas cifrada en el cliente con PBKDF2-SHA256(contraseña) + AES-256-GCM.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Vault {
    pub user_id: String,
    pub v: u8,
    pub kdf: String,
    pub iter: u32,
    pub salt: String,
    pub n: String,
    pub c: String,
    pub updated_at: i64,
}

/// Payload cifrado de extremo a extremo (AES-256-GCM + firma Ed25519).
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Enc {
    pub v: u8,
    /// época de la llave de sala
    pub e: i64,
    /// nonce de 12 bytes (base64url)
    pub n: String,
    /// ciphertext + tag (base64url)
    pub c: String,
    /// firma Ed25519 del autor (base64url)
    pub s: String,
}

/// Llave de sala envuelta para un miembro (ECIES: X25519 efímero + HKDF + AES-GCM, firmada).
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Wrapped {
    pub by: String,
    pub epk: String,
    pub n: String,
    pub c: String,
    pub s: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
pub struct KeyEpoch {
    pub created_by: String,
    pub created_at: i64,
    #[serde(default)]
    pub wrapped: HashMap<String, Wrapped>,
}

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
pub struct RoomKeys {
    pub room_id: String,
    #[serde(default)]
    pub epochs: BTreeMap<i64, KeyEpoch>,
}

/// Tema personal: Custom CSS + squadcore-theme.json (con respaldo de la versión anterior).
#[derive(Clone, Debug, Serialize, Deserialize, Default)]
pub struct Theme {
    pub user_id: String,
    #[serde(default)]
    pub css: String,
    #[serde(default)]
    pub json: String,
    #[serde(default)]
    pub backup_css: String,
    #[serde(default)]
    pub backup_json: String,
    #[serde(default)]
    pub shared: bool,
    #[serde(default)]
    pub updated_at: i64,
}

/// Perfil del Auto-Clon, cifrado en el cliente con la llave personal del usuario.
#[derive(Clone, Debug, Serialize, Deserialize, Default)]
pub struct CloneBlob {
    pub user_id: String,
    #[serde(default)]
    pub n: String,
    #[serde(default)]
    pub c: String,
    #[serde(default)]
    pub updated_at: i64,
}

#[derive(Clone, Debug, Serialize)]
pub struct UserPublic {
    pub id: String,
    pub handle: String,
    pub display_name: String,
    pub avatar_url: Option<String>,
    pub bio: String,
    pub mood: String,
    pub friend_code: String,
    pub role: Role,
    pub status: UserStatus,
    pub clone_enabled: bool,
    pub online: bool,
    pub last_seen: i64,
    pub keys: Option<PubKeys>,
    /// llaves públicas anteriores (para verificar firmas de mensajes antiguos)
    #[serde(default)]
    pub key_history: Vec<PubKeys>,
    #[serde(default)]
    pub restricted: bool,
    #[serde(default)]
    pub clone_ghost: bool,
    /// estado elegido (sin "invisible": a los demás se les muestra desconectado)
    #[serde(default)]
    pub presence: Presence,
    /// lo que está haciendo ahora (🎮 jugando / 🎵 escuchando), si lo comparte
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub activity: Option<Value>,
    /// llave pública de mensajes con clave (la bóveda solo se envía a su dueño)
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lock_pub: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lock_vault: Option<String>,
}

/// Llave de "mensajes con clave". `vault` = privada cifrada con PBKDF2(clave personal): el
/// servidor no puede abrirla; solo la guarda para que el usuario la tenga en todos sus dispositivos.
#[derive(Clone, Debug, Serialize, Deserialize, Default, PartialEq)]
pub struct LockKey {
    pub pub_key: String,
    #[serde(default)]
    pub vault: String,
    #[serde(default)]
    pub at: i64,
}

/// Estado de presencia estilo Discord, con nombre/emoji/color elegidos por cada usuario.
/// `kind` define el comportamiento: online | idle | dnd | invisible.
#[derive(Clone, Debug, Serialize, Deserialize, Default, PartialEq)]
pub struct Presence {
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub label: String,
    #[serde(default)]
    pub emoji: String,
    #[serde(default)]
    pub color: String,
    /// mensaje de estado ("en clase", "rankeando 🔥"…)
    #[serde(default)]
    pub text: String,
}

impl Presence {
    pub fn invisible(&self) -> bool {
        self.kind == "invisible"
    }
    pub fn dnd(&self) -> bool {
        self.kind == "dnd"
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Session {
    pub id: String,
    pub user_id: String,
    pub created_at: i64,
    pub expires_at: i64,
    #[serde(default)]
    pub revoked: bool,
    #[serde(default)]
    pub user_agent: String,
    #[serde(default)]
    pub last_used: i64,
    /// generación del token (rotación con detección de reutilización)
    #[serde(default)]
    pub gen: i64,
    #[serde(default)]
    pub gen_at: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Invite {
    /// sha1(token) en hex — el token en claro nunca se guarda
    pub id: String,
    pub user_id: String,
    pub created_at: i64,
    pub expires_at: i64,
    #[serde(default)]
    pub used_at: Option<i64>,
    #[serde(default)]
    pub revoked: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum RoomKind {
    Group,
    Dm,
    #[serde(rename = "self")]
    SelfChat,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Room {
    pub id: String,
    pub kind: RoomKind,
    pub name: String,
    #[serde(default)]
    pub icon: String,
    #[serde(default)]
    pub topic: String,
    /// vacío en salas de grupo = todos los miembros activos
    #[serde(default)]
    pub members: Vec<String>,
    #[serde(default)]
    pub owner: Option<String>,
    pub created_at: i64,
    #[serde(default)]
    pub last_msg_at: i64,
    #[serde(default)]
    pub last_preview: String,
    /// contador de mensajes (para no-leídos y ✓✓ sin leer mensajes de la DB)
    #[serde(default)]
    pub seq: i64,
    /// user_id -> seq del último mensaje leído
    #[serde(default)]
    pub reads: HashMap<String, i64>,
    #[serde(default)]
    pub position: i32,
    /// la sala tiene llave E2EE (desde entonces solo se aceptan mensajes cifrados)
    #[serde(default)]
    pub e2ee: bool,
    #[serde(default)]
    pub key_epoch: i64,
    /// grupo privado: solo `members` lo ven y acceden (los públicos: todo el squad no restringido)
    #[serde(default)]
    pub private: bool,
    /// canal de voz (estilo Discord): al abrirlo se entra a la llamada; también tiene chat
    #[serde(default)]
    pub voice: bool,
    /// cambió la membresía: el próximo cliente conectado debe rotar la llave
    #[serde(default)]
    pub rekey: bool,
    /// último mensaje cifrado (el cliente descifra el preview)
    #[serde(default)]
    pub last_msg: Option<LastMsg>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct LastMsg {
    pub id: String,
    pub author_id: String,
    pub enc: Enc,
    #[serde(default)]
    pub bot: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ReplyRef {
    pub id: String,
    pub author_id: String,
    pub excerpt: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Attachment {
    pub url: String,
    pub kind: String,
    #[serde(default)]
    pub width: Option<u32>,
    #[serde(default)]
    pub height: Option<u32>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Message {
    pub id: String,
    pub room_id: String,
    pub author_id: String,
    /// HTML ya saneado con ammonia
    pub text: String,
    #[serde(default)]
    pub reply_to: Option<ReplyRef>,
    #[serde(default)]
    pub reactions: BTreeMap<String, Vec<String>>,
    #[serde(default)]
    pub attachments: Vec<Attachment>,
    pub ts: i64,
    #[serde(default)]
    pub seq: i64,
    #[serde(default)]
    pub edited_at: Option<i64>,
    #[serde(default)]
    pub deleted: bool,
    #[serde(default)]
    pub bot: bool,
    #[serde(default)]
    pub card: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub enc: Option<Enc>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Reminder {
    pub id: String,
    pub owner_id: String,
    pub title: String,
    #[serde(default)]
    pub notes: String,
    pub room_id: String,
    pub due_at: i64,
    #[serde(default)]
    pub lead_minutes: i64,
    /// 0 = sin repetición ("cada tanto" en minutos)
    #[serde(default)]
    pub repeat_minutes: i64,
    #[serde(default = "one")]
    pub max_alerts: i64,
    #[serde(default)]
    pub sent_count: i64,
    /// Ventana No Molestar en minutos locales desde medianoche
    #[serde(default)]
    pub dnd_start: Option<i64>,
    #[serde(default)]
    pub dnd_end: Option<i64>,
    #[serde(default)]
    pub tz_offset_min: i64,
    pub next_fire_at: i64,
    #[serde(default)]
    pub done: bool,
    pub created_at: i64,
    /// título y notas cifrados con la llave de la sala destino
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub enc: Option<Enc>,
}

fn one() -> i64 {
    1
}

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
pub struct WallItem {
    pub id: String,
    /// gif | image | text | song | mood | counter | topfriends | guestbook | sticker
    pub kind: String,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    #[serde(default)]
    pub rot: f64,
    #[serde(default)]
    pub z: i32,
    #[serde(default)]
    pub frame: String,
    #[serde(default)]
    pub font: String,
    #[serde(default)]
    pub color: String,
    #[serde(default)]
    pub bg: String,
    #[serde(default)]
    pub content: String,
    #[serde(default)]
    pub size: f64,
    /// 🎛️ ajustes finos opcionales (opacidad, desenfoque, tono, borde, sombra…). Muros antiguos: None.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub style: Option<ItemStyle>,
}

/// Estilo fino de un elemento del muro (todo opcional; el servidor lo acota y valida).
#[derive(Clone, Debug, Serialize, Deserialize, Default, PartialEq)]
pub struct ItemStyle {
    /// 0–1
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opacity: Option<f64>,
    /// desenfoque en px 0–20
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blur: Option<f64>,
    /// giro de tono en grados -180..180
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hue: Option<f64>,
    /// saturación % 0–300
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub saturate: Option<f64>,
    /// brillo % 20–200
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub brightness: Option<f64>,
    /// desenfoque del fondo detrás del elemento (vidrio) 0–30
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub backdrop: Option<f64>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub border_color: String,
    /// 0–20 px
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub border_width: Option<f64>,
    /// 0–200 px
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub radius: Option<f64>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub shadow_color: String,
    /// 0–80 px
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shadow_blur: Option<f64>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub text_shadow: String,
    /// opacidad del color de fondo del elemento 0–1
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bg_opacity: Option<f64>,
}

/// "Muro 2": banner del perfil (fondo por capas + mini-lienzo encima) y estadísticas públicas.
#[derive(Clone, Debug, Serialize, Deserialize, Default)]
pub struct WallProfile {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub banner: Option<WallBackground>,
    /// stickers / textos / GIF encima del banner (mismo formato que el muro)
    #[serde(default)]
    pub banner_items: Vec<WallItem>,
    /// alto del banner en px del lienzo (120–360)
    #[serde(default)]
    pub banner_h: f64,
    /// opacidad del banner 0–1 (None = 1)
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub banner_opacity: Option<f64>,
    /// color de acento de la tarjeta de perfil
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub accent: String,
    /// 🎮 horas jugadas por juego (acumuladas desde la app de escritorio)
    #[serde(default)]
    pub games: Vec<GameStat>,
    /// 🎵 canción del perfil/muro (YouTube) que los visitantes pueden escuchar
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub song: Option<WallSong>,
}

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
pub struct WallSong {
    /// id de YouTube (11 caracteres)
    pub yt: String,
    #[serde(default)]
    pub title: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub author: String,
    /// segundo en el que empieza
    #[serde(default)]
    pub start: u32,
}

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
pub struct GameStat {
    pub name: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub icon: String,
    /// total acumulado en ms
    #[serde(default)]
    pub ms: i64,
    #[serde(default)]
    pub last: i64,
    /// últimas sesiones (inicio, fin)
    #[serde(default)]
    pub sessions: Vec<GameSession>,
}

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
pub struct GameSession {
    pub start: i64,
    pub end: i64,
}

/// Fondo del muro por capas: base (neutro | color | degradado) + imagen/GIF opcional
/// + filtros de atmósfera + trama superpuesta. Compatible con muros antiguos (kind/value).
#[derive(Clone, Debug, Serialize, Deserialize, Default)]
pub struct WallBackground {
    /// neutral | color | gradient  (los muros antiguos con "gif" se migran a `image`)
    pub kind: String,
    /// formato antiguo (CSS de color/degradado); solo se conserva para muros previos
    #[serde(default)]
    pub value: String,
    #[serde(default)]
    pub color: String,
    #[serde(default)]
    pub gradient: Option<WallGradient>,
    /// imagen o GIF (https:// o /uploads/)
    #[serde(default)]
    pub image: String,
    /// cover | contain | tile | fixed
    #[serde(default)]
    pub fit: String,
    /// tamaño del mosaico en px (32–400)
    #[serde(default)]
    pub tile: f64,
    /// -0.85..0.85: positivo oscurece, negativo aclara
    #[serde(default)]
    pub overlay: f64,
    /// desenfoque en px (0–20)
    #[serde(default)]
    pub blur: f64,
    /// saturación en % (50–180; 0 = 100)
    #[serde(default)]
    pub saturate: f64,
    /// ruido analógico 0–0.5
    #[serde(default)]
    pub grain: f64,
    #[serde(default)]
    pub crt: bool,
    /// none | dots | grid | diagonal | noise | scanlines
    #[serde(default)]
    pub pattern: String,
    #[serde(default)]
    pub pattern_opacity: f64,
    /// giro de tono de la imagen -180..180 (opcional)
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hue: Option<f64>,
    /// opacidad de la imagen/GIF 0–1 (opcional)
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image_opacity: Option<f64>,
    /// tinte de color encima (opcional) + su opacidad
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub tint: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tint_opacity: Option<f64>,
}

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
pub struct WallGradient {
    /// linear | radial | mesh
    pub kind: String,
    #[serde(default)]
    pub angle: f64,
    pub stops: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
pub struct Wall {
    pub user_id: String,
    #[serde(default)]
    pub background: WallBackground,
    #[serde(default)]
    pub items: Vec<WallItem>,
    #[serde(default)]
    pub visits: i64,
    #[serde(default)]
    pub song: String,
    #[serde(default)]
    pub top_friends: Vec<String>,
    #[serde(default)]
    pub updated_at: i64,
    /// CSS propio del muro (saneado; el cliente lo encapsula en #profile-wall-<id>)
    #[serde(default)]
    pub css: String,
    /// "Muro 2" del perfil (banner + mini-lienzo + horas de juego). Muros antiguos: None.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub profile: Option<WallProfile>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct GuestbookEntry {
    pub id: String,
    pub wall_owner: String,
    pub author_id: String,
    pub text: String,
    pub ts: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct FriendRequest {
    pub id: String,
    pub from: String,
    pub to: String,
    pub created_at: i64,
    /// amigos del emisor con los que también se conectará el destinatario al aceptar
    #[serde(default)]
    pub intro: Vec<String>,
    /// false = "presentación": el emisor NO queda conectado (solo sus socios)
    #[serde(default = "yes")]
    pub include_me: bool,
}

fn yes() -> bool {
    true
}

/// Conexiones de un usuario nuevo (matriz de visibilidad al invitar).
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Links {
    /// usuarios con los que queda conectado (DM habilitado); puede incluir o no al admin
    #[serde(default)]
    pub dm_with: Vec<String>,
    /// grupos privados a los que entra al registrarse
    #[serde(default)]
    pub groups: Vec<String>,
    /// solo esas conexiones: no aparece para el resto ni puede buscar por SC#
    #[serde(default)]
    pub restricted: bool,
    /// crear un grupo puente privado con él y `dm_with` (presentar socios sin incluirme)
    #[serde(default)]
    pub bridge_group: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct PushSub {
    pub id: String,
    pub user_id: String,
    pub endpoint: String,
    pub p256dh: String,
    pub auth: String,
    pub created_at: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
pub struct SystemConfig {
    pub id: String,
    #[serde(default)]
    pub vapid_private: String,
    #[serde(default)]
    pub vapid_public: String,
    #[serde(default)]
    pub seeded: bool,
    /// canales de voz por defecto creados (v1.6)
    #[serde(default)]
    pub voice_seeded: bool,
}

/// Adjunto cifrado E2EE guardado temporalmente (respaldo del P2P). El servidor no tiene la llave.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct MailMeta {
    pub id: String,
    pub room: String,
    pub hash: String,
    pub size: usize,
    pub chunks: usize,
    pub owner: String,
    pub created: i64,
    /// usuarios que ya lo recibieron (en cualquiera de sus dispositivos)
    #[serde(default)]
    pub acks: Vec<String>,
    /// todos lo recibieron: se borra tras un margen para sus otros dispositivos
    #[serde(default)]
    pub done_at: Option<i64>,
}

/// 🎟️ Rifa: el secreto del sorteo se guarda aparte (la tarjeta del chat solo muestra su hash
/// hasta sortear, así nadie —ni quien la crea— puede saber antes quién ganará).
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Raffle {
    /// = id del mensaje con la tarjeta
    pub id: String,
    pub room_id: String,
    pub by: String,
    pub seed: String,
    #[serde(default)]
    pub ends_at: Option<i64>,
    #[serde(default)]
    pub open: bool,
}

/// 🏅 Amistad entre dos personas (estadísticas de sus chats directos; las medallas las
/// calcula la app). id = "a|b" con a < b.
#[derive(Clone, Debug, Serialize, Deserialize, Default)]
pub struct Bond {
    pub id: String,
    pub a: String,
    pub b: String,
    #[serde(default)]
    pub msgs: i64,
    #[serde(default)]
    pub msgs_a: i64,
    #[serde(default)]
    pub msgs_b: i64,
    /// días en que los DOS escribieron
    #[serde(default)]
    pub days: i64,
    #[serde(default)]
    pub streak: i64,
    #[serde(default)]
    pub best_streak: i64,
    #[serde(default)]
    pub last_day_a: i64,
    #[serde(default)]
    pub last_day_b: i64,
    #[serde(default)]
    pub last_both_day: i64,
    #[serde(default)]
    pub calls: i64,
    #[serde(default)]
    pub call_ms: i64,
    #[serde(default)]
    pub first_ts: i64,
    #[serde(default)]
    pub last_ts: i64,
}
