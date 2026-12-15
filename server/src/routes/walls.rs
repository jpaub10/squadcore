use crate::{
    auth::AuthUser,
    error::{bad, AppError, AppResult},
    models::*,
    sanitize,
    state::AppState,
    store::{GUESTBOOK, WALLS},
    util,
};
use axum::{
    extract::{Path, State},
    Json,
};
use dashmap::DashMap;
use once_cell::sync::Lazy;
use serde::Deserialize;
use serde_json::{json, Value};

static VISITS: Lazy<DashMap<String, i64>> = Lazy::new(DashMap::new);

const KINDS: &[&str] = &["gif", "image", "text", "song", "mood", "counter", "topfriends", "guestbook", "sticker", "marquee"];
const FRAMES: &[&str] = &["", "none", "polaroid", "pixel", "neon", "tape", "glitter", "window95"];
const FONTS: &[&str] = &["", "comic", "pixel", "gothic", "typewriter", "script", "impact", "mono"];

fn item(id: &str, kind: &str, x: f64, y: f64, w: f64, h: f64, rot: f64, z: i32, content: &str) -> WallItem {
    WallItem {
        id: id.into(),
        kind: kind.into(),
        x,
        y,
        w,
        h,
        rot,
        z,
        content: content.into(),
        ..Default::default()
    }
}

pub fn default_wall(uid: &str) -> Wall {
    let mut title = item("w1", "text", 40.0, 30.0, 360.0, 90.0, -3.0, 3, "<b>✨ bienvenid@ a mi espacio ✨</b>");
    title.font = "comic".into();
    title.color = "#ff4fd8".into();
    title.size = 28.0;
    Wall {
        user_id: uid.to_string(),
        background: WallBackground { kind: "gradient".into(), value: "linear-gradient(135deg, #1b1035 0%, #3a0ca3 50%, #f72585 100%)".into() },
        items: vec![
            title,
            item("w2", "counter", 440.0, 40.0, 200.0, 70.0, 4.0, 4, ""),
            item("w3", "song", 40.0, 150.0, 300.0, 80.0, 0.0, 2, "🎵 escuchando: nada todavía"),
            item("w4", "topfriends", 380.0, 150.0, 280.0, 220.0, 2.0, 2, ""),
            item("w5", "guestbook", 40.0, 260.0, 320.0, 300.0, -1.0, 1, ""),
        ],
        visits: 0,
        song: String::new(),
        top_friends: vec![],
        updated_at: util::now_ms(),
        css: String::new(),
    }
}

pub async fn ensure_wall(state: &AppState, uid: &str) -> anyhow::Result<()> {
    if !state.store.walls.contains_key(uid) {
        state.store.save_wall(default_wall(uid)).await?;
    }
    Ok(())
}

pub async fn get_wall(State(state): State<AppState>, a: AuthUser, Path(uid): Path<String>) -> AppResult<Json<Value>> {
    let owner = state.store.users.get(&uid).map(|u| u.clone()).ok_or(AppError::NotFound)?;
    if owner.status != UserStatus::Active {
        return Err(AppError::NotFound);
    }
    ensure_wall(&state, &uid).await?;
    // contador de visitas: 1 por visitante cada 6h (escritura diferida)
    if a.user.id != uid {
        let key = format!("{}:{}", a.user.id, uid);
        let now = util::now_ms();
        if VISITS.get(&key).map(|t| now - *t > 6 * 3_600_000).unwrap_or(true) {
            VISITS.insert(key, now);
            if let Some(mut w) = state.store.walls.get_mut(&uid) {
                w.visits += 1;
            }
            state.store.mark_dirty(WALLS, &uid);
        }
    }
    let wall = state.store.walls.get(&uid).map(|w| w.clone()).unwrap();
    let mut gb: Vec<GuestbookEntry> = state.store.guestbook.iter().filter(|g| g.wall_owner == uid).map(|g| g.clone()).collect();
    gb.sort_by_key(|g| -g.ts);
    gb.truncate(200);
    let top: Vec<UserPublic> = wall
        .top_friends
        .iter()
        .filter_map(|id| state.store.users.get(id).map(|u| state.public_user(&u)))
        .collect();
    Ok(Json(json!({ "wall": wall, "owner": state.public_user(&owner), "guestbook": gb, "top_friends": top })))
}

#[derive(Deserialize)]
pub struct SaveWall {
    pub background: WallBackground,
    pub items: Vec<WallItem>,
    #[serde(default)]
    pub song: String,
    #[serde(default)]
    pub top_friends: Vec<String>,
    /// CSS propio del muro (estilo MySpace/Neocities real)
    #[serde(default)]
    pub css: String,
}

fn clean_item(mut it: WallItem) -> Option<WallItem> {
    if !KINDS.contains(&it.kind.as_str()) {
        return None;
    }
    let fin = |v: f64, lo: f64, hi: f64| if v.is_finite() { v.clamp(lo, hi) } else { lo };
    it.id = util::clamp_str(&it.id.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').collect::<String>(), 40);
    it.x = fin(it.x, -2000.0, 6000.0);
    it.y = fin(it.y, -2000.0, 20000.0);
    it.w = fin(it.w, 20.0, 3000.0);
    it.h = fin(it.h, 20.0, 3000.0);
    it.rot = fin(it.rot, -360.0, 360.0);
    it.z = it.z.clamp(-1000, 10000);
    it.size = fin(it.size, 0.0, 200.0);
    if !FRAMES.contains(&it.frame.as_str()) {
        it.frame = String::new();
    }
    if !FONTS.contains(&it.font.as_str()) {
        it.font = String::new();
    }
    it.color = sanitize::safe_css(&it.color);
    it.bg = sanitize::safe_css(&it.bg);
    it.content = match it.kind.as_str() {
        "gif" | "image" | "sticker" => {
            let u = sanitize::safe_url(&it.content);
            if u.is_empty() {
                return None;
            }
            u
        }
        // el texto llega en markdown-lite o como HTML previamente saneado: se quitan etiquetas y se re-sanea
        "text" | "marquee" => sanitize::rich(&sanitize::strip_tags(&it.content.replace("<br>", "\n")), 3000),
        _ => sanitize::plain(&it.content, 300),
    };
    Some(it)
}

pub async fn save_wall(State(state): State<AppState>, a: AuthUser, Json(req): Json<SaveWall>) -> AppResult<Json<Value>> {
    if req.items.len() > 300 {
        return Err(bad("máximo 300 elementos"));
    }
    let bg = WallBackground {
        kind: match req.background.kind.as_str() {
            "color" | "gradient" | "gif" => req.background.kind.clone(),
            _ => "color".into(),
        },
        value: if req.background.kind == "gif" {
            sanitize::safe_url(&req.background.value)
        } else {
            sanitize::safe_css(&req.background.value)
        },
    };
    let css = crate::css::sanitize(&req.css).map_err(|e| bad(format!("CSS del muro: {e}")))?;
    let prev = state.store.walls.get(&a.user.id).map(|w| w.clone()).unwrap_or_else(|| default_wall(&a.user.id));
    let wall = Wall {
        css,
        user_id: a.user.id.clone(),
        background: bg,
        items: req.items.into_iter().filter_map(clean_item).collect(),
        visits: prev.visits,
        song: sanitize::plain(&req.song, 200),
        top_friends: req
            .top_friends
            .into_iter()
            .filter(|id| state.store.users.contains_key(id) && *id != a.user.id)
            .take(8)
            .collect(),
        updated_at: util::now_ms(),
    };
    state.store.save_wall(wall.clone()).await?;
    Ok(Json(json!(wall)))
}

#[derive(Deserialize)]
pub struct Sign {
    pub text: String,
}

pub async fn sign_guestbook(State(state): State<AppState>, a: AuthUser, Path(uid): Path<String>, Json(req): Json<Sign>) -> AppResult<Json<Value>> {
    if !state.store.users.get(&uid).map(|u| u.status == UserStatus::Active).unwrap_or(false) {
        return Err(AppError::NotFound);
    }
    let text = sanitize::rich(&req.text, 600);
    if text.is_empty() {
        return Err(bad("firma vacía"));
    }
    let e = GuestbookEntry { id: util::new_id(), wall_owner: uid.clone(), author_id: a.user.id.clone(), text, ts: util::now_ms() };
    state.store.persist(GUESTBOOK, &e.id, &e).await?;
    state.store.guestbook.insert(e.id.clone(), e.clone());
    if uid != a.user.id {
        state.hub.send_to_user(&uid, &json!({ "type": "guestbook.new", "entry": e }));
        state
            .push
            .notify(&state.store, &uid, &json!({ "title": "📖 Guestbook", "body": format!("{} firmó tu muro", a.user.display_name), "url": format!("/?wall={uid}") }))
            .await;
    }
    Ok(Json(json!(e)))
}

pub async fn delete_entry(State(state): State<AppState>, a: AuthUser, Path((uid, eid)): Path<(String, String)>) -> AppResult<Json<Value>> {
    let e = state.store.guestbook.get(&eid).map(|e| e.clone()).ok_or(AppError::NotFound)?;
    if e.wall_owner != uid {
        return Err(AppError::NotFound);
    }
    if e.wall_owner != a.user.id && e.author_id != a.user.id && a.user.role != Role::Admin {
        return Err(AppError::Forbidden("sin permiso".into()));
    }
    state.store.remove(GUESTBOOK, &eid).await?;
    state.store.guestbook.remove(&eid);
    Ok(Json(json!({ "ok": true })))
}
