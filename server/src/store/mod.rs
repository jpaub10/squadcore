//! Capa de datos: colecciones pequeñas cargadas en memoria (DashMap) con write-through,
//! mensajes en caché LRU (moka) por sala con carga perezosa desde Firestore.
//! Diseñado para quedarse holgadamente dentro de la cuota gratuita de Firestore Spark
//! (50k lecturas / 20k escrituras / día).

pub mod firestore;
pub mod local;

use crate::models::*;
use dashmap::{DashMap, DashSet};
use parking_lot::RwLock;
use serde::{de::DeserializeOwned, Serialize};
use serde_json::Value;
use std::sync::Arc;

pub const USERS: &str = "users";
pub const SESSIONS: &str = "sessions";
pub const INVITES: &str = "invites";
pub const ROOMS: &str = "rooms";
pub const REMINDERS: &str = "reminders";
pub const WALLS: &str = "walls";
pub const GUESTBOOK: &str = "guestbook";
pub const FRIEND_REQS: &str = "friend_requests";
pub const PUSH_SUBS: &str = "push_subs";
/// perfiles del clon cifrados en el cliente (la colección antigua en claro se purga al arrancar)
pub const CLONES: &str = "clone_vaults";
pub const LEGACY_CLONES: &str = "clone_profiles";
pub const ROOMKEYS: &str = "room_keys";
pub const VAULTS: &str = "key_vaults";
pub const THEMES: &str = "themes";
pub const SYSTEM: &str = "system";
/// buzón cifrado temporal de adjuntos (metadatos) y sus trozos
pub const MAILBOX: &str = "mailbox";
pub const MAILBOX_CHUNKS: &str = "mailbox_chunks";
pub const RAFFLES: &str = "raffles";
pub const BONDS: &str = "bonds";

const MSG_CACHE_PER_ROOM: usize = 400;

pub enum Backend {
    Local(local::LocalStore),
    Firestore(firestore::Firestore),
}

impl Backend {
    pub fn name(&self) -> &'static str {
        match self {
            Backend::Local(_) => "local-json",
            Backend::Firestore(_) => "firestore",
        }
    }
    async fn put(&self, col: &str, id: &str, data: &Value, ts: i64) -> anyhow::Result<()> {
        match self {
            Backend::Local(l) => l.put(col, id, data, ts),
            Backend::Firestore(f) => f.put(col, id, data, ts).await,
        }
    }
    async fn get(&self, col: &str, id: &str) -> anyhow::Result<Option<Value>> {
        match self {
            Backend::Local(l) => Ok(l.get(col, id)),
            Backend::Firestore(f) => f.get(col, id).await,
        }
    }
    async fn delete(&self, col: &str, id: &str) -> anyhow::Result<()> {
        match self {
            Backend::Local(l) => l.delete(col, id),
            Backend::Firestore(f) => f.delete(col, id).await,
        }
    }
    async fn list(&self, col: &str) -> anyhow::Result<Vec<(String, Value)>> {
        match self {
            Backend::Local(l) => Ok(l.list(col)),
            Backend::Firestore(f) => Ok(f.list(col).await?.into_iter().map(|d| (d.id, d.json)).collect()),
        }
    }
    async fn recent(&self, col: &str, limit: usize, before: Option<i64>) -> anyhow::Result<Vec<Value>> {
        match self {
            Backend::Local(l) => Ok(l.recent(col, limit, before)),
            Backend::Firestore(f) => f.recent(col, limit, before).await,
        }
    }
}

pub type MsgBuf = Arc<RwLock<Vec<Message>>>;

pub struct Store {
    pub backend: Backend,
    pub users: DashMap<String, User>,
    pub sessions: DashMap<String, Session>,
    pub invites: DashMap<String, Invite>,
    pub rooms: DashMap<String, Room>,
    pub reminders: DashMap<String, Reminder>,
    pub walls: DashMap<String, Wall>,
    pub guestbook: DashMap<String, GuestbookEntry>,
    pub friend_reqs: DashMap<String, FriendRequest>,
    pub push_subs: DashMap<String, PushSub>,
    pub clones: DashMap<String, CloneBlob>,
    pub room_keys: DashMap<String, RoomKeys>,
    pub vaults: DashMap<String, Vault>,
    pub themes: DashMap<String, Theme>,
    pub system: RwLock<SystemConfig>,
    pub mailbox: DashMap<String, MailMeta>,
    pub raffles: DashMap<String, Raffle>,
    pub bonds: DashMap<String, Bond>,
    messages: moka::sync::Cache<String, MsgBuf>,
    dirty: DashSet<(&'static str, String)>,
}

async fn load<T: DeserializeOwned>(b: &Backend, col: &str) -> anyhow::Result<DashMap<String, T>> {
    let map = DashMap::new();
    for (id, v) in b.list(col).await? {
        match serde_json::from_value::<T>(v) {
            Ok(t) => {
                map.insert(id, t);
            }
            Err(e) => tracing::warn!("doc {col}/{id} ignorado: {e}"),
        }
    }
    Ok(map)
}

fn msg_col(room_id: &str) -> String {
    format!("{ROOMS}/{room_id}/messages")
}

impl Store {
    pub async fn open(backend: Backend) -> anyhow::Result<Self> {
        let b = &backend;
        let system = b
            .get(SYSTEM, "config")
            .await?
            .and_then(|v| serde_json::from_value(v).ok())
            .unwrap_or(SystemConfig { id: "config".into(), ..Default::default() });
        let s = Store {
            users: load(b, USERS).await?,
            sessions: load(b, SESSIONS).await?,
            invites: load(b, INVITES).await?,
            rooms: load(b, ROOMS).await?,
            reminders: load(b, REMINDERS).await?,
            walls: load(b, WALLS).await?,
            guestbook: load(b, GUESTBOOK).await?,
            friend_reqs: load(b, FRIEND_REQS).await?,
            push_subs: load(b, PUSH_SUBS).await?,
            clones: load(b, CLONES).await?,
            room_keys: load(b, ROOMKEYS).await?,
            vaults: load(b, VAULTS).await?,
            themes: load(b, THEMES).await?,
            system: RwLock::new(system),
            mailbox: load(b, MAILBOX).await?,
            raffles: load(b, RAFFLES).await?,
            bonds: load(b, BONDS).await?,
            messages: moka::sync::Cache::builder()
                .max_capacity(300)
                .time_to_idle(std::time::Duration::from_secs(60 * 60 * 6))
                .build(),
            dirty: DashSet::new(),
            backend,
        };
        tracing::info!(
            "store '{}' cargado: {} usuarios, {} salas, {} sesiones",
            s.backend.name(),
            s.users.len(),
            s.rooms.len(),
            s.sessions.len()
        );
        Ok(s)
    }

    pub async fn persist<T: Serialize>(&self, col: &str, id: &str, v: &T) -> anyhow::Result<()> {
        let val = serde_json::to_value(v)?;
        self.backend.put(col, id, &val, crate::util::now_ms()).await
    }

    pub async fn remove(&self, col: &str, id: &str) -> anyhow::Result<()> {
        self.backend.delete(col, id).await
    }

    pub async fn fetch(&self, col: &str, id: &str) -> anyhow::Result<Option<Value>> {
        self.backend.get(col, id).await
    }

    // ---- write-through helpers ----
    pub async fn save_user(&self, u: User) -> anyhow::Result<()> {
        self.persist(USERS, &u.id, &u).await?;
        self.users.insert(u.id.clone(), u);
        Ok(())
    }
    pub async fn save_session(&self, s: Session) -> anyhow::Result<()> {
        self.persist(SESSIONS, &s.id, &s).await?;
        self.sessions.insert(s.id.clone(), s);
        Ok(())
    }
    pub async fn save_invite(&self, i: Invite) -> anyhow::Result<()> {
        self.persist(INVITES, &i.id, &i).await?;
        self.invites.insert(i.id.clone(), i);
        Ok(())
    }
    pub async fn save_room(&self, r: Room) -> anyhow::Result<()> {
        self.persist(ROOMS, &r.id, &r).await?;
        self.rooms.insert(r.id.clone(), r);
        Ok(())
    }
    pub async fn save_reminder(&self, r: Reminder) -> anyhow::Result<()> {
        self.persist(REMINDERS, &r.id, &r).await?;
        self.reminders.insert(r.id.clone(), r);
        Ok(())
    }
    pub async fn save_wall(&self, w: Wall) -> anyhow::Result<()> {
        self.persist(WALLS, &w.user_id, &w).await?;
        self.walls.insert(w.user_id.clone(), w);
        Ok(())
    }
    pub async fn save_room_keys(&self, k: RoomKeys) -> anyhow::Result<()> {
        self.persist(ROOMKEYS, &k.room_id, &k).await?;
        self.room_keys.insert(k.room_id.clone(), k);
        Ok(())
    }
    pub async fn save_vault(&self, v: Vault) -> anyhow::Result<()> {
        self.persist(VAULTS, &v.user_id, &v).await?;
        self.vaults.insert(v.user_id.clone(), v);
        Ok(())
    }
    pub async fn save_theme(&self, t: Theme) -> anyhow::Result<()> {
        self.persist(THEMES, &t.user_id, &t).await?;
        self.themes.insert(t.user_id.clone(), t);
        Ok(())
    }
    pub async fn save_clone(&self, c: CloneBlob) -> anyhow::Result<()> {
        self.persist(CLONES, &c.user_id, &c).await?;
        self.clones.insert(c.user_id.clone(), c);
        Ok(())
    }
    /// Borra todos los documentos de una colección (migraciones).
    pub async fn purge_collection(&self, col: &str) -> anyhow::Result<usize> {
        let docs = self.backend.list(col).await?;
        for (id, _) in &docs {
            self.backend.delete(col, id).await?;
        }
        Ok(docs.len())
    }

    pub async fn save_system(&self) -> anyhow::Result<()> {
        let s = self.system.read().clone();
        self.persist(SYSTEM, "config", &s).await
    }

    /// Marca un documento para escritura diferida (lecturas, visitas, perfiles del clon).
    pub fn mark_dirty(&self, col: &'static str, id: &str) {
        self.dirty.insert((col, id.to_string()));
    }

    pub async fn flush_dirty(&self) {
        let items: Vec<(&'static str, String)> = self.dirty.iter().map(|k| k.clone()).collect();
        for (col, id) in items {
            self.dirty.remove(&(col, id.clone()));
            let val = match col {
                ROOMS => self.rooms.get(&id).map(|r| serde_json::to_value(r.value())),
                WALLS => self.walls.get(&id).map(|r| serde_json::to_value(r.value())),
                CLONES => self.clones.get(&id).map(|r| serde_json::to_value(r.value())),
                SESSIONS => self.sessions.get(&id).map(|r| serde_json::to_value(r.value())),
                USERS => self.users.get(&id).map(|r| serde_json::to_value(r.value())),
                BONDS => self.bonds.get(&id).map(|r| serde_json::to_value(r.value())),
                _ => None,
            };
            if let Some(Ok(v)) = val {
                if let Err(e) = self.backend.put(col, &id, &v, crate::util::now_ms()).await {
                    tracing::warn!("flush {col}/{id} falló: {e:#}");
                    self.dirty.insert((col, id));
                }
            }
        }
    }

    // ---- mensajes ----
    pub async fn room_buf(&self, room_id: &str) -> anyhow::Result<MsgBuf> {
        if let Some(b) = self.messages.get(room_id) {
            return Ok(b);
        }
        let mut msgs: Vec<Message> = self
            .backend
            .recent(&msg_col(room_id), 80, None)
            .await?
            .into_iter()
            .filter_map(|v| serde_json::from_value(v).ok())
            .collect();
        msgs.sort_by_key(|m| m.ts);
        let buf = Arc::new(RwLock::new(msgs));
        self.messages.insert(room_id.to_string(), buf.clone());
        Ok(buf)
    }

    pub async fn add_message(&self, m: Message) -> anyhow::Result<()> {
        let buf = self.room_buf(&m.room_id).await?;
        self.backend.put(&msg_col(&m.room_id), &m.id, &serde_json::to_value(&m)?, m.ts).await?;
        let mut b = buf.write();
        b.push(m);
        let len = b.len();
        if len > MSG_CACHE_PER_ROOM {
            b.drain(0..len - MSG_CACHE_PER_ROOM);
        }
        Ok(())
    }

    pub async fn update_message(&self, m: &Message) -> anyhow::Result<()> {
        self.backend.put(&msg_col(&m.room_id), &m.id, &serde_json::to_value(m)?, m.ts).await?;
        if let Some(buf) = self.messages.get(&m.room_id) {
            if let Some(x) = buf.write().iter_mut().find(|x| x.id == m.id) {
                *x = m.clone();
            }
        }
        Ok(())
    }

    pub async fn find_message(&self, room_id: &str, id: &str) -> anyhow::Result<Option<Message>> {
        let buf = self.room_buf(room_id).await?;
        if let Some(m) = buf.read().iter().find(|m| m.id == id) {
            return Ok(Some(m.clone()));
        }
        Ok(self
            .backend
            .get(&msg_col(room_id), id)
            .await?
            .and_then(|v| serde_json::from_value(v).ok()))
    }

    pub async fn messages_page(&self, room_id: &str, before: Option<i64>, limit: usize) -> anyhow::Result<Vec<Message>> {
        let buf = self.room_buf(room_id).await?;
        let cached: Vec<Message> = {
            let b = buf.read();
            b.iter().filter(|m| before.map(|x| m.ts < x).unwrap_or(true)).cloned().collect()
        };
        if cached.len() >= limit || (before.is_none() && cached.len() < 80) {
            let start = cached.len().saturating_sub(limit);
            return Ok(cached[start..].to_vec());
        }
        // Historial más antiguo que la caché: consulta directa paginada
        let mut older: Vec<Message> = self
            .backend
            .recent(&msg_col(room_id), limit, before)
            .await?
            .into_iter()
            .filter_map(|v| serde_json::from_value(v).ok())
            .collect();
        older.sort_by_key(|m| m.ts);
        Ok(older)
    }

    pub async fn cached_messages(&self, room_id: &str) -> anyhow::Result<Vec<Message>> {
        Ok(self.room_buf(room_id).await?.read().clone())
    }
}
