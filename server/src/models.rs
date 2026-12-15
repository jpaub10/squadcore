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
}

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
pub struct WallBackground {
    /// color | gradient | gif
    pub kind: String,
    pub value: String,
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
pub struct CloneProfile {
    pub user_id: String,
    #[serde(default)]
    pub msg_count: i64,
    #[serde(default)]
    pub total_words: i64,
    #[serde(default)]
    pub words: HashMap<String, u32>,
    #[serde(default)]
    pub emojis: HashMap<String, u32>,
    #[serde(default)]
    pub openers: HashMap<String, u32>,
    #[serde(default)]
    pub closers: HashMap<String, u32>,
    /// palabra -> siguientes palabras con frecuencia (cadena de Markov de orden 1)
    #[serde(default)]
    pub chain: HashMap<String, HashMap<String, u32>>,
    #[serde(default)]
    pub samples: Vec<String>,
    #[serde(default)]
    pub lowercase_ratio: f64,
    #[serde(default)]
    pub per_partner: HashMap<String, i64>,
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
}
