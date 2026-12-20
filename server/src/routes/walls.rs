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

const KINDS: &[&str] = &["gif", "image", "text", "song", "mood", "counter", "topfriends", "guestbook", "sticker", "marquee", "identity"];
const FRAMES: &[&str] = &[
    "", "none", "glass", "thin", "polaroid", "pixel", "neon", "tape", "glitter", "window95", "gallery", "gold", "wood", "holo", "rgb", "film", "cyber", "stamp", "sticker", "crt", "sketch", "aurora",
];
const FITS: &[&str] = &["cover", "contain", "tile", "fixed"];
const PATTERNS: &[&str] = &["none", "dots", "grid", "diagonal", "noise", "scanlines"];
const GRADS: &[&str] = &["linear", "radial", "mesh"];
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

/// Muro nuevo = lienzo neutro: tarjeta de identidad + guestbook, listos para mover o borrar.
pub fn default_wall(uid: &str) -> Wall {
    let mut card = item("w1", "identity", 60.0, 60.0, 380.0, 170.0, 0.0, 2, "");
    card.frame = "thin".into();
    let mut gb = item("w2", "guestbook", 480.0, 60.0, 420.0, 420.0, 0.0, 1, "");
    gb.frame = "thin".into();
    Wall {
        user_id: uid.to_string(),
        background: WallBackground { kind: "neutral".into(), ..Default::default() },
        items: vec![card, gb],
        visits: 0,
        song: String::new(),
        top_friends: vec![],
        updated_at: util::now_ms(),
        css: String::new(),
        profile: None,
    }
}

fn safe_color(c: &str) -> String {
    let c = c.trim();
    let hex = c.len() <= 9 && c.starts_with('#') && c.len() >= 4 && c[1..].chars().all(|x| x.is_ascii_hexdigit());
    let func = c.len() <= 60 && (c.starts_with("hsl(") || c.starts_with("hsla(") || c.starts_with("rgb(") || c.starts_with("rgba(")) && c.ends_with(')') && c.chars().all(|x| x.is_ascii_alphanumeric() || " #%,.()/-".contains(x));
    if hex || func {
        c.to_string()
    } else {
        String::new()
    }
}

fn fin(v: f64, lo: f64, hi: f64, def: f64) -> f64 {
    if v.is_finite() {
        v.clamp(lo, hi)
    } else {
        def
    }
}

/// Valida el fondo por capas (todo lo que llega a un `style` pasa por listas blancas).
pub fn clean_background(b: WallBackground) -> WallBackground {
    let pick = |v: &str, list: &[&str], def: &str| if list.contains(&v) { v.to_string() } else { def.to_string() };
    // muros antiguos: GIF repetido → imagen en mosaico sobre base neutra
    let (kind, legacy_img) = match b.kind.as_str() {
        "gif" => ("neutral".to_string(), sanitize::safe_url(&b.value)),
        k @ ("neutral" | "color" | "gradient") => (k.to_string(), String::new()),
        _ => ("neutral".to_string(), String::new()),
    };
    let gradient = b.gradient.and_then(|g| {
        let stops: Vec<String> = g.stops.iter().map(|s| safe_color(s)).filter(|s| !s.is_empty()).take(3).collect();
        (stops.len() >= 2).then(|| WallGradient { kind: pick(&g.kind, GRADS, "linear"), angle: fin(g.angle, 0.0, 360.0, 135.0).round(), stops })
    });
    let image = if !legacy_img.is_empty() { legacy_img.clone() } else { sanitize::safe_url(&b.image) };
    // solo https o archivos propios (nada de http en claro)
    let image = if image.starts_with("https://") || image.starts_with("/uploads/") || image.starts_with("/media/") { image } else { String::new() };
    WallBackground {
        value: if b.kind == "color" || b.kind == "gradient" { sanitize::safe_css(&b.value) } else { String::new() },
        kind,
        color: safe_color(&b.color),
        gradient,
        image,
        fit: if !legacy_img.is_empty() { "tile".into() } else { pick(&b.fit, FITS, "cover") },
        tile: fin(if b.tile == 0.0 { 160.0 } else { b.tile }, 32.0, 400.0, 160.0).round(),
        overlay: fin(b.overlay, -0.85, 0.85, 0.0),
        blur: fin(b.blur, 0.0, 20.0, 0.0),
        saturate: fin(if b.saturate == 0.0 { 100.0 } else { b.saturate }, 50.0, 180.0, 100.0).round(),
        grain: fin(b.grain, 0.0, 0.5, 0.0),
        crt: b.crt,
        pattern: pick(&b.pattern, PATTERNS, "none"),
        pattern_opacity: fin(b.pattern_opacity, 0.0, 1.0, 0.0),
        hue: b.hue.map(|v| fin(v, -180.0, 180.0, 0.0).round()).filter(|v| *v != 0.0),
        image_opacity: b.image_opacity.map(|v| fin(v, 0.0, 1.0, 1.0)).filter(|v| *v < 1.0),
        tint: safe_color(&b.tint),
        tint_opacity: b.tint_opacity.map(|v| fin(v, 0.0, 1.0, 0.0)),
    }
}

/// Acota el estilo fino de un elemento (todo lo que acaba en un `style` pasa por aquí).
pub fn clean_style(s: Option<ItemStyle>) -> Option<ItemStyle> {
    let s = s?;
    let f = |v: Option<f64>, lo: f64, hi: f64| v.filter(|x| x.is_finite()).map(|x| x.clamp(lo, hi));
    let out = ItemStyle {
        opacity: f(s.opacity, 0.0, 1.0),
        blur: f(s.blur, 0.0, 20.0),
        hue: f(s.hue, -180.0, 180.0),
        saturate: f(s.saturate, 0.0, 300.0),
        brightness: f(s.brightness, 20.0, 200.0),
        backdrop: f(s.backdrop, 0.0, 30.0),
        border_color: safe_color(&s.border_color),
        border_width: f(s.border_width, 0.0, 20.0),
        radius: f(s.radius, 0.0, 200.0),
        shadow_color: safe_color(&s.shadow_color),
        shadow_blur: f(s.shadow_blur, 0.0, 80.0),
        text_shadow: safe_color(&s.text_shadow),
        bg_opacity: f(s.bg_opacity, 0.0, 1.0),
    };
    (out != ItemStyle::default()).then_some(out)
}

/// ¿Es el muro de fábrica anterior (degradado rosa + 5 widgets retro) sin tocar?
fn is_legacy_default(w: &Wall) -> bool {
    w.background.kind == "gradient"
        && w.background.value.contains("#f72585")
        && w.css.is_empty()
        && w.top_friends.is_empty()
        && w.items.len() == 5
        && w.items.iter().map(|i| i.id.as_str()).collect::<Vec<_>>() == ["w1", "w2", "w3", "w4", "w5"]
        && w.items[0].content.contains("bienvenid@ a mi espacio")
}

pub async fn ensure_wall(state: &AppState, uid: &str) -> anyhow::Result<()> {
    let legacy = state.store.walls.get(uid).map(|w| is_legacy_default(&w));
    match legacy {
        None => state.store.save_wall(default_wall(uid)).await?,
        // muro de fábrica antiguo nunca editado → nuevo lienzo neutro (conserva visitas)
        Some(true) => {
            let mut w = default_wall(uid);
            w.visits = state.store.walls.get(uid).map(|o| o.visits).unwrap_or(0);
            state.store.save_wall(w).await?
        }
        Some(false) => {}
    }
    Ok(())
}

pub async fn get_wall(State(state): State<AppState>, a: AuthUser, Path(uid): Path<String>) -> AppResult<Json<Value>> {
    let owner = state.store.users.get(&uid).map(|u| u.clone()).ok_or(AppError::NotFound)?;
    if owner.status != UserStatus::Active || !state.can_see(&a.user, &owner) {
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
    let mut wall = state.store.walls.get(&uid).map(|w| w.clone()).unwrap();
    wall.background = clean_background(wall.background);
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
    let fin = |v: f64, lo: f64, hi: f64| fin(v, lo, hi, lo);
    it.id = util::clamp_str(&it.id.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').collect::<String>(), 40);
    it.x = fin(it.x, -2000.0, 6000.0);
    it.y = fin(it.y, -2000.0, 20000.0);
    it.w = fin(it.w, 20.0, 3000.0);
    it.h = fin(it.h, 20.0, 3000.0);
    it.rot = fin(it.rot, -45.0, 45.0);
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
    it.style = clean_style(it.style.take());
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
    let bg = clean_background(req.background);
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
        // el "Muro 2" (banner + horas de juego) se edita aparte: se conserva
        profile: prev.profile.clone(),
    };
    state.store.save_wall(wall.clone()).await?;
    Ok(Json(json!(wall)))
}

#[derive(Deserialize)]
pub struct Sign {
    pub text: String,
}

pub async fn sign_guestbook(State(state): State<AppState>, a: AuthUser, Path(uid): Path<String>, Json(req): Json<Sign>) -> AppResult<Json<Value>> {
    if !state.store.users.get(&uid).map(|u| u.status == UserStatus::Active && state.can_see(&a.user, &u)).unwrap_or(false) {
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

// ---------------- 🪪 "Muro 2": perfil (banner + mini-lienzo) y 🎮 horas de juego ----------------

/// GET /api/walls/{uid}/profile — tarjeta de perfil (no cuenta como visita al muro).
pub async fn get_profile(State(state): State<AppState>, a: AuthUser, Path(uid): Path<String>) -> AppResult<Json<Value>> {
    let owner = state.store.users.get(&uid).map(|u| u.clone()).ok_or(AppError::NotFound)?;
    if owner.status != UserStatus::Active || !state.can_see(&a.user, &owner) {
        return Err(AppError::NotFound);
    }
    let (profile, visits) = state.store.walls.get(&uid).map(|w| (w.profile.clone(), w.visits)).unwrap_or((None, 0));
    let mut profile = profile.unwrap_or_default();
    profile.banner = profile.banner.map(clean_background);
    Ok(Json(json!({ "owner": state.public_user(&owner), "profile": profile, "visits": visits })))
}

#[derive(Deserialize)]
pub struct SaveProfile {
    #[serde(default)]
    pub banner: Option<WallBackground>,
    #[serde(default)]
    pub banner_items: Option<Vec<WallItem>>,
    #[serde(default)]
    pub banner_h: Option<f64>,
    #[serde(default)]
    pub banner_opacity: Option<f64>,
    #[serde(default)]
    pub accent: Option<String>,
    /// iconos por juego (las horas solo las suma POST /api/walls/me/playtime)
    #[serde(default)]
    pub game_icons: Option<std::collections::HashMap<String, String>>,
    /// 🎵 link de YouTube de la canción del muro ("" = quitarla)
    #[serde(default)]
    pub song: Option<String>,
    #[serde(default)]
    pub song_start: Option<u32>,
}

/// "90", "90s", "1m30s", "1h2m3s" → segundos
fn parse_t(s: &str) -> Option<u32> {
    let s = s.split('#').next().unwrap_or("");
    if let Ok(n) = s.trim_end_matches('s').parse::<u32>() {
        return Some(n);
    }
    let (mut total, mut num) = (0u32, String::new());
    for c in s.chars() {
        match c {
            '0'..='9' => num.push(c),
            'h' | 'm' | 's' => {
                let n: u32 = num.parse().ok()?;
                total += n * match c { 'h' => 3600, 'm' => 60, _ => 1 };
                num.clear();
            }
            _ => return None,
        }
    }
    Some(total)
}

/// PUT /api/walls/me/profile — guarda el banner del perfil (actualización parcial).
pub async fn save_profile(State(state): State<AppState>, a: AuthUser, Json(req): Json<SaveProfile>) -> AppResult<Json<Value>> {
    ensure_wall(&state, &a.user.id).await?;
    let mut wall = state.store.walls.get(&a.user.id).map(|w| w.clone()).unwrap_or_else(|| default_wall(&a.user.id));
    let mut p = wall.profile.take().unwrap_or_default();
    if let Some(b) = req.banner {
        p.banner = Some(clean_background(b));
    }
    if let Some(items) = req.banner_items {
        if items.len() > 40 {
            return Err(bad("máximo 40 elementos en el banner"));
        }
        p.banner_items = items.into_iter().filter(|i| !matches!(i.kind.as_str(), "guestbook" | "topfriends" | "counter" | "identity")).filter_map(clean_item).collect();
    }
    if let Some(h) = req.banner_h {
        p.banner_h = fin(h, 120.0, 360.0, 220.0).round();
    }
    if let Some(o) = req.banner_opacity {
        p.banner_opacity = Some(fin(o, 0.0, 1.0, 1.0)).filter(|v| *v < 1.0);
    }
    if let Some(c) = req.accent {
        p.accent = safe_color(&c);
    }
    if let Some(link) = req.song {
        let link = link.trim();
        if link.is_empty() {
            p.song = None;
        } else {
            let yt = crate::routes::cinema::youtube_id(link).ok_or_else(|| bad("pega un link de YouTube para la canción"))?;
            // ?t=90 / &t=1m30s en el link → segundo de inicio
            let from_link = link.split(['?', '&']).find_map(|kv| kv.strip_prefix("t=").or_else(|| kv.strip_prefix("start="))).and_then(parse_t);
            let (title, author) = crate::routes::disco::youtube_meta(&state, &yt).await.unwrap_or_else(|| ("Canción de YouTube".into(), String::new()));
            p.song = Some(crate::models::WallSong { yt, title, author, start: req.song_start.or(from_link).unwrap_or(0).min(36_000) });
        }
    } else if let (Some(s), Some(song)) = (req.song_start, p.song.as_mut()) {
        song.start = s.min(36_000);
    }
    if let Some(icons) = req.game_icons {
        for g in p.games.iter_mut() {
            if let Some(ic) = icons.get(&g.name) {
                g.icon = game_icon(ic);
            }
        }
    }
    wall.profile = Some(p.clone());
    wall.updated_at = util::now_ms();
    state.store.save_wall(wall).await?;
    Ok(Json(json!({ "profile": p })))
}

/// Icono de un juego: emoji/texto corto o URL https / archivo propio.
fn game_icon(s: &str) -> String {
    let s = s.trim();
    if s.starts_with("https://") || s.starts_with("/uploads/") || s.starts_with("/media/") {
        return sanitize::safe_url(s);
    }
    sanitize::plain(s, 16)
}

#[derive(Deserialize)]
pub struct Playtime {
    pub name: String,
    #[serde(default)]
    pub icon: Option<String>,
    pub start: i64,
    pub end: i64,
}

/// POST /api/walls/me/playtime — suma una sesión (o un tramo de la sesión en curso) al
/// acumulado del juego. Idempotente por `start`: reenviar el mismo tramo no duplica horas.
pub async fn add_playtime(State(state): State<AppState>, a: AuthUser, Json(req): Json<Playtime>) -> AppResult<Json<Value>> {
    let now = util::now_ms();
    let name = sanitize::plain(req.name.trim(), 80);
    if name.is_empty() || req.start <= 0 || req.end < req.start || req.end > now + 120_000 || req.end - req.start > 48 * 3_600_000 {
        return Err(bad("sesión de juego inválida"));
    }
    ensure_wall(&state, &a.user.id).await?;
    let mut wall = state.store.walls.get(&a.user.id).map(|w| w.clone()).unwrap_or_else(|| default_wall(&a.user.id));
    let mut p = wall.profile.take().unwrap_or_default();
    let idx = match p.games.iter().position(|g| g.name.eq_ignore_ascii_case(&name)) {
        Some(i) => i,
        None => {
            if p.games.len() >= 60 {
                // se descarta el juego menos jugado
                if let Some((i, _)) = p.games.iter().enumerate().min_by_key(|(_, g)| g.ms) {
                    p.games.remove(i);
                }
            }
            p.games.push(GameStat { name: name.clone(), ..Default::default() });
            p.games.len() - 1
        }
    };
    let g = &mut p.games[idx];
    if let Some(ic) = req.icon.as_deref().filter(|s| !s.trim().is_empty()) {
        g.icon = game_icon(ic);
    }
    let delta = match g.sessions.iter_mut().find(|s| s.start == req.start) {
        Some(s) => {
            let d = (req.end - s.end).max(0);
            s.end = s.end.max(req.end);
            d
        }
        None => {
            g.sessions.push(GameSession { start: req.start, end: req.end });
            req.end - req.start
        }
    };
    g.sessions.sort_by_key(|s| -s.start);
    g.sessions.truncate(20);
    g.ms += delta;
    g.last = g.last.max(req.end);
    let out = g.clone();
    p.games.sort_by_key(|g| -g.last);
    wall.profile = Some(p);
    state.store.save_wall(wall).await?;
    Ok(Json(json!({ "game": out })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn background_whitelist() {
        let evil = WallBackground {
            kind: "gradient".into(),
            color: "red;background:url(javascript:alert(1))".into(),
            gradient: Some(WallGradient { kind: "conic".into(), angle: 999.0, stops: vec!["#112233".into(), "url(x)".into(), "hsl(200, 30%, 20%)".into()] }),
            image: "http://insecure.example/a.gif".into(),
            fit: "evil".into(),
            tile: 9999.0,
            overlay: 5.0,
            blur: f64::NAN,
            pattern: "x".into(),
            ..Default::default()
        };
        let b = clean_background(evil);
        assert_eq!(b.color, "");
        let g = b.gradient.unwrap();
        assert_eq!((g.kind.as_str(), g.angle, g.stops.len()), ("linear", 360.0, 2));
        assert_eq!(b.image, "");
        assert_eq!((b.fit.as_str(), b.tile, b.overlay, b.blur, b.pattern.as_str()), ("cover", 400.0, 0.85, 0.0, "none"));
        // migración del formato antiguo
        let old = clean_background(WallBackground { kind: "gif".into(), value: "https://res.cloudinary.com/x/a.gif".into(), ..Default::default() });
        assert_eq!((old.kind.as_str(), old.image.as_str(), old.fit.as_str()), ("neutral", "https://res.cloudinary.com/x/a.gif", "tile"));
    }

    #[test]
    fn item_style_clamped() {
        let s = clean_style(Some(ItemStyle {
            opacity: Some(5.0),
            blur: Some(f64::NAN),
            border_color: "red;x:url(a)".into(),
            shadow_color: "#ff00ff80".into(),
            ..Default::default()
        }))
        .unwrap();
        assert_eq!((s.opacity, s.blur, s.border_color.as_str(), s.shadow_color.as_str()), (Some(1.0), None, "", "#ff00ff80"));
        assert!(clean_style(Some(ItemStyle::default())).is_none());
    }
}
