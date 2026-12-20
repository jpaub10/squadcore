pub mod admin;
pub mod bonds;
pub mod cinema;
pub mod disco;
pub mod raffles;
pub mod auth;
pub mod keys;
pub mod mailbox;
pub mod misc;
pub mod reminders;
pub mod rooms;
pub mod users;
pub mod walls;

use crate::{state::AppState, ws};
use axum::{
    extract::DefaultBodyLimit,
    routing::{delete, get, patch, post, put},
    Router,
};
use std::{sync::Arc, time::Duration};
use tower_governor::{governor::GovernorConfigBuilder, key_extractor::SmartIpKeyExtractor, GovernorLayer};

macro_rules! limiter {
    ($ms:expr, $burst:expr) => {{
        let conf = Arc::new(
            GovernorConfigBuilder::default()
                .per_millisecond($ms)
                .burst_size($burst)
                .key_extractor(SmartIpKeyExtractor)
                .finish()
                .expect("governor config"),
        );
        let limiter = conf.limiter().clone();
        std::thread::spawn(move || loop {
            std::thread::sleep(Duration::from_secs(120));
            limiter.retain_recent();
        });
        GovernorLayer { config: conf }
    }};
}

pub fn api(state: AppState) -> Router {
    // Login: ráfaga de 5, luego 1 intento cada 6 s por IP
    let login = Router::new()
        .route("/api/auth/login", post(auth::login))
        .route("/api/auth/verify", post(auth::verify_password))
        .route("/api/invites/{token}/accept", post(auth::invite_accept))
        .route("/api/invites/{token}", get(auth::invite_info))
        .layer(limiter!(6000, 5));

    // Subidas: ráfaga de 10, 1 cada 3 s
    let uploads = Router::new()
        .route("/api/upload", post(misc::upload))
        .route("/api/upload/encrypted", post(misc::upload_encrypted))
        .layer(DefaultBodyLimit::max(state.cfg.max_upload_mb * 1024 * 1024 + 64 * 1024))
        .layer(limiter!(3000, 10));

    // 🎬 Cine: película temporal (se escribe a disco por trozos); ráfaga de 4, 1 cada 10 s
    let cinema_up = Router::new()
        .route("/api/cinema/upload", post(cinema::upload))
        .layer(DefaultBodyLimit::max(cinema::body_limit()))
        .layer(limiter!(10000, 4));

    // Buzón cifrado (respaldo del P2P): ráfaga de 12, 1 cada 2 s
    let mailbox_up = Router::new()
        .route("/api/mailbox/{room}/{hash}", put(mailbox::put_file))
        .layer(DefaultBodyLimit::max(mailbox::MAX_FILE + 64 * 1024))
        .layer(limiter!(2000, 12));

    // Creación de invitaciones/cuentas (admin): ráfaga 10, 1 cada 2 s
    let invites = Router::new()
        .route("/api/admin/users", post(admin::create_user))
        .route("/api/admin/users/{id}/invite", post(admin::reinvite))
        .route("/api/admin/users/{id}/reset", post(admin::reset_access))
        .layer(limiter!(2000, 10));

    // Resto de la API: límite general generoso (ráfaga 120, 20/s)
    let general = Router::new()
        .route("/api/health", get(misc::health))
        .route("/api/app-info", get(misc::app_info))
        .route("/api/rtc/config", get(misc::rtc_config))
        .route("/api/mailbox/{room}/{hash}/get", get(mailbox::get_file))
        .route("/api/mailbox/{room}/{hash}/ack", post(mailbox::ack))
        .route("/api/auth/logout", post(auth::logout))
        .route("/api/auth/me", get(auth::me))
        .route("/api/auth/password", post(auth::change_password))
        .route("/api/auth/sessions", get(auth::my_sessions))
        .route("/api/auth/sessions/revoke-others", post(auth::logout_others))
        .route("/api/auth/sessions/revoke-all", post(auth::logout_all))
        .route("/api/auth/refresh", post(auth::refresh))
        // admin
        .route("/api/admin/users", get(admin::list_users))
        .route("/api/admin/users/{id}", patch(admin::edit_user).delete(admin::delete_user))
        .route("/api/admin/users/{id}/revoke-sessions", post(admin::revoke_sessions))
        .route("/api/admin/invites", get(admin::list_invites))
        .route("/api/admin/invites/{id}", delete(admin::revoke_invite))
        .route("/api/admin/rooms", post(admin::create_group))
        .route("/api/admin/rooms/{id}", delete(admin::delete_group))
        .route("/api/admin/stats", get(admin::stats))
        .route("/api/admin/matrix", get(admin::matrix))
        .route("/api/admin/connections", post(admin::set_connection))
        // usuarios
        .route("/api/users", get(users::list))
        .route("/api/me", patch(users::update_me))
        .route("/api/me/prefs", put(users::save_prefs))
        .route("/api/me/presence", put(users::put_presence))
        .route("/api/me/activity", put(users::put_activity))
        .route("/api/me/lock", put(users::put_lock))
        .route("/api/me/clone", get(users::clone_get).put(users::clone_put).delete(users::clone_reset))
        .route("/api/me/theme", get(users::theme_get).put(users::theme_put))
        .route("/api/me/theme/restore", post(users::theme_restore))
        .route("/api/theme/validate", post(users::theme_validate))
        .route("/api/users/{id}/theme", get(users::theme_of))
        // E2EE
        .route("/api/keys/identity", put(keys::put_identity))
        .route("/api/keys/history", post(keys::add_history))
        .route("/api/keys/vault", get(keys::get_vault).put(keys::put_vault))
        .route("/api/keys/rooms", get(keys::room_keys))
        .route("/api/keys/rooms/{id}", post(keys::put_room_keys))
        .route("/api/friends", get(users::friends))
        .route("/api/friends/request", post(users::request_friend))
        .route("/api/friends/requests/{id}", post(users::respond_friend))
        .route("/api/friends/{id}", delete(users::remove_friend))
        // salas y mensajes
        .route("/api/rooms", get(rooms::list))
        .route("/api/rooms/dm", post(rooms::open_dm))
        .route("/api/rooms/self", post(rooms::create_self))
        .route("/api/rooms/group", post(rooms::create_group))
        .route("/api/rooms/{id}/group", patch(rooms::update_group))
        .route("/api/rooms/{id}/leave", post(rooms::leave_group))
        .route("/api/rooms/{id}", patch(rooms::edit_room).delete(rooms::delete_self))
        .route("/api/rooms/{id}/messages", get(rooms::messages).post(rooms::send))
        .route("/api/rooms/{id}/search", get(rooms::search))
        .route("/api/rooms/{id}/read", post(rooms::mark_read))
        .route("/api/rooms/{room}/messages/{msg}", patch(rooms::edit_message).delete(rooms::delete_message))
        .route("/api/rooms/{room}/messages/{msg}/react", post(rooms::react))
        // muro collage + guestbook
        .route("/api/walls/me", put(walls::save_wall))
        .route("/api/walls/me/profile", put(walls::save_profile))
        .route("/api/walls/me/playtime", post(walls::add_playtime))
        .route("/api/walls/{uid}/profile", get(walls::get_profile))
        .route("/api/walls/{uid}", get(walls::get_wall))
        .route("/api/walls/{uid}/guestbook", post(walls::sign_guestbook))
        .route("/api/walls/{uid}/guestbook/{eid}", delete(walls::delete_entry))
        // recordatorios
        .route("/api/reminders", get(reminders::list).post(reminders::create))
        .route("/api/rooms/{id}/raffles", post(raffles::create))
        .route("/api/rooms/{id}/raffles/{rid}/join", post(raffles::join))
        .route("/api/rooms/{id}/raffles/{rid}/draw", post(raffles::draw))
        .route("/api/rooms/{id}/raffles/{rid}/cancel", post(raffles::cancel))
        .route("/api/bonds", get(bonds::list))
        .route("/api/native/wait", get(crate::native::wait))
        .route("/api/voice/{id}/decline", post(decline_call))
        .route("/api/reminders/{id}", put(reminders::update).delete(reminders::delete))
        .route("/api/reminders/{id}/complete", post(reminders::complete))
        .route("/api/reminders/{id}/snooze", post(reminders::snooze))
        // push
        .route("/api/push/vapid", get(misc::vapid))
        .route("/api/push/subscribe", post(misc::subscribe))
        .route("/api/push/unsubscribe", post(misc::unsubscribe))
        .route("/api/push/test", post(misc::test_push))
        .layer(DefaultBodyLimit::max(512 * 1024))
        .layer(limiter!(50, 120));

    Router::new()
        .merge(login)
        .merge(uploads)
        .merge(cinema_up)
        .merge(mailbox_up)
        .merge(invites)
        .merge(general)
        .route("/ws", get(ws::ws_handler))
        .route("/robots.txt", get(misc::robots))
        .with_state(state)
}

/// Rechazar una llamada desde la notificación de Android (sin WebSocket abierto).
async fn decline_call(axum::extract::State(state): axum::extract::State<crate::state::AppState>, a: crate::auth::AuthUser, axum::extract::Path(id): axum::extract::Path<String>) -> axum::Json<serde_json::Value> {
    crate::voice::decline(&state, &a.user.id, &id);
    axum::Json(serde_json::json!({ "ok": true }))
}
