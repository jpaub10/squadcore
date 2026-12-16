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
            online: self.hub.is_online(&u.id) && !u.presence.invisible(),
            last_seen: u.last_seen,
            keys: u.keys.clone(),
            key_history: u.key_history.clone(),
            restricted: u.restricted,
            clone_ghost: u.clone_ghost,
            presence: if u.presence.invisible() { Presence::default() } else { u.presence.clone() },
            activity: if u.presence.invisible() { None } else { self.hub.activities.get(&u.id).map(|a| a.clone()) },
            lock_pub: u.lock.as_ref().map(|l| l.pub_key.clone()),
            lock_vault: None,
        }
    }

    fn active(&self, uid: &str) -> Option<User> {
        self.store.users.get(uid).filter(|u| u.status == UserStatus::Active).map(|u| u.clone())
    }

    /// ¿Comparten algún grupo privado?
    fn share_private_group(&self, a: &str, b: &str) -> bool {
        self.store.rooms.iter().any(|r| r.kind == RoomKind::Group && r.private && r.members.iter().any(|m| m == a) && r.members.iter().any(|m| m == b))
    }

    /// Matriz de visibilidad: ¿`viewer` puede ver a `target` (lista de usuarios, presencia, perfil)?
    /// - el admin ve a todos (gestiona la matriz);
    /// - conexiones directas (amigos) y co-miembros de un grupo privado siempre se ven;
    /// - un usuario restringido solo ve —y solo lo ven— esas conexiones;
    /// - el resto del squad (no restringido) se ve entre sí.
    pub fn can_see(&self, viewer: &User, target: &User) -> bool {
        if viewer.id == target.id || viewer.role == Role::Admin {
            return true;
        }
        if viewer.friends.iter().any(|f| f == &target.id) || self.share_private_group(&viewer.id, &target.id) {
            return true;
        }
        if target.role == Role::Admin && !viewer.restricted {
            return true;
        }
        !viewer.restricted && !target.restricted
    }

    /// Usuarios activos que pueden ver a `uid` (destinatarios de sus eventos de perfil/llaves).
    pub fn user_audience(&self, uid: &str) -> Vec<String> {
        let Some(target) = self.store.users.get(uid).map(|u| u.clone()) else { return vec![] };
        self.store
            .users
            .iter()
            .filter(|u| u.status == UserStatus::Active && self.can_see(&u, &target))
            .map(|u| u.id.clone())
            .collect()
    }

    /// Envía `user.update` solo a quien puede ver al usuario (no filtrar perfiles restringidos).
    pub fn announce_user(&self, u: &User) {
        let ev = serde_json::json!({ "type": "user.update", "user": self.public_user(u) });
        let others: Vec<String> = self.user_audience(&u.id).into_iter().filter(|id| id != &u.id).collect();
        self.hub.send_to_users(&others, &ev);
        // a uno mismo: con su estado real (aunque sea "invisible")
        self.hub.send_to_users(&[u.id.clone()], &serde_json::json!({ "type": "user.update", "user": self.self_user(u) }));
    }

    /// Mi propio perfil: igual que el público pero con mi estado real.
    pub fn self_user(&self, u: &User) -> UserPublic {
        let mut p = self.public_user(u);
        p.presence = u.presence.clone();
        p.online = self.hub.is_online(&u.id);
        p.activity = self.hub.activities.get(&u.id).map(|a| a.clone());
        p.lock_vault = u.lock.as_ref().map(|l| l.vault.clone());
        p
    }

    /// ¿Pueden escribirse por DM? (conectados en la matriz; el admin habla con quien no esté restringido)
    pub fn dm_allowed(&self, a: &str, b: &str) -> bool {
        let (Some(x), Some(y)) = (self.active(a), self.active(b)) else { return false };
        if x.friends.iter().any(|f| f == b) {
            return true;
        }
        let admin_pair = x.role == Role::Admin || y.role == Role::Admin;
        admin_pair && !x.restricted && !y.restricted
    }

    /// Regla anti-IDOR central: ¿puede `uid` ver/escribir en la sala?
    pub fn can_access(&self, room: &Room, uid: &str) -> bool {
        match room.kind {
            RoomKind::Group => {
                let Some(u) = self.store.users.get(uid) else { return false };
                if u.status != UserStatus::Active {
                    return false;
                }
                let listed = room.members.iter().any(|m| m == uid);
                // privado: SOLO los incluidos; público: todo el squad no restringido (+ los listados)
                if room.private {
                    listed
                } else {
                    listed || !u.restricted
                }
            }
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
                .filter(|u| self.can_access(room, &u.id))
                .map(|u| u.id.clone())
                .collect(),
            _ => room.members.clone(),
        }
    }
}
