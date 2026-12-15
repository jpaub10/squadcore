use crate::{config::Config, models::*, push::Push, store::Store, ws::Hub};
use std::sync::Arc;

pub struct Inner {
    pub cfg: Config,
    pub store: Store,
    pub hub: Hub,
    pub http: reqwest::Client,
    pub push: Push,
}

pub type AppState = Arc<Inner>;

impl Inner {
    pub fn public_user(&self, u: &User) -> UserPublic {
        UserPublic {
            id: u.id.clone(),
            handle: u.handle.clone(),
            display_name: u.display_name.clone(),
            avatar_url: u.avatar_url.clone(),
            bio: u.bio.clone(),
            mood: u.mood.clone(),
            friend_code: u.friend_code.clone(),
            role: u.role.clone(),
            status: u.status.clone(),
            clone_enabled: u.clone_enabled,
            online: self.hub.is_online(&u.id),
            last_seen: u.last_seen,
            keys: u.keys.clone(),
            key_history: u.key_history.clone(),
        }
    }

    /// Regla anti-IDOR central: ¿puede `uid` ver/escribir en la sala?
    pub fn can_access(&self, room: &Room, uid: &str) -> bool {
        match room.kind {
            RoomKind::Group => self.store.users.get(uid).map(|u| u.status == UserStatus::Active).unwrap_or(false),
            RoomKind::Dm | RoomKind::SelfChat => room.members.iter().any(|m| m == uid),
        }
    }

    /// Destinatarios de eventos de una sala.
    pub fn room_audience(&self, room: &Room) -> Vec<String> {
        match room.kind {
            RoomKind::Group => self
                .store
                .users
                .iter()
                .filter(|u| u.status == UserStatus::Active)
                .map(|u| u.id.clone())
                .collect(),
            _ => room.members.clone(),
        }
    }
}
