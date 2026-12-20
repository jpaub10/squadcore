mod auth;
mod config;
mod css;
mod sig;
mod error;
mod media;
mod media_store;
mod native;
mod models;
mod push;
mod routes;
mod sanitize;
mod share;
mod state;
mod store;
mod theme;
mod util;
mod voice;
mod worker;
mod ws;

use axum::http::{header, HeaderValue, Method};
use config::Config;
use models::*;
use state::{AppState, Inner};
use std::{net::SocketAddr, sync::Arc, time::Duration};
use store::{Backend, Store};
use tower_http::{
    compression::CompressionLayer,
    cors::{AllowOrigin, CorsLayer},
    services::{ServeDir, ServeFile},
    set_header::SetResponseHeaderLayer,
    trace::TraceLayer,
};

const DEFAULT_ROOMS: &[(&str, &str, &str)] = &[
    ("general", "💬", "Todo lo que pase en el squad"),
    ("música-studio", "🎧", "Beats, demos y playlists"),
    ("gaming", "🎮", "¿Quién se conecta hoy?"),
    ("off-topic", "🌀", "Memes, random y caos"),
];

async fn open_backend(cfg: &Config) -> anyhow::Result<Backend> {
    if cfg.firestore_enabled() {
        let json = match (&cfg.service_account_json, &cfg.service_account_path) {
            (Some(j), _) => j.clone(),
            (None, Some(p)) => std::fs::read_to_string(p)
                .map_err(|e| anyhow::anyhow!("no se pudo leer {}: {e}", p.display()))?,
            _ => unreachable!(),
        };
        let fs = store::firestore::Firestore::new(cfg.firebase_project_id.clone(), &json)?;
        fs.access_token().await?; // falla rápido si la credencial es inválida
        tracing::info!("Firestore conectado (proyecto {})", fs.project_id);
        Ok(Backend::Firestore(fs))
    } else {
        tracing::warn!("Firestore no configurado: usando almacenamiento local en {}", cfg.data_dir.display());
        Ok(Backend::Local(store::local::LocalStore::new(cfg.data_dir.join("db"))?))
    }
}

async fn seed(state: &AppState) -> anyhow::Result<()> {
    let st = &state.store;
    let cfg = &state.cfg;
    // Admin único desde .env
    let admin = st.users.iter().find(|u| u.role == Role::Admin).map(|u| u.clone());
    match (admin, &cfg.admin_username, &cfg.admin_password) {
        (None, Some(user), Some(pw)) => {
            let handle = user.trim().to_lowercase();
            anyhow::ensure!(util::valid_handle(&handle), "ADMIN_USERNAME inválido (3-20: letras, números, _ .)");
            anyhow::ensure!(pw.chars().count() >= 8, "ADMIN_PASSWORD debe tener al menos 8 caracteres");
            let id = util::new_id();
            let u = User {
                id: id.clone(),
                handle: handle.clone(),
                display_name: user.trim().to_string(),
                // el cliente envía PBKDF2(contraseña); el servidor guarda Argon2id de eso
                password_hash: Some(auth::hash_password(&auth::client_auth_key(pw, &handle))?),
                role: Role::Admin,
                status: UserStatus::Active,
                friend_code: routes::admin::unique_code(state),
                avatar_url: None,
                bio: "Admin del squad 👑".into(),
                mood: String::new(),
                clone_enabled: false,
                friends: vec![],
                prefs: serde_json::Value::Null,
                admin_note: String::new(),
                created_at: util::now_ms(),
                last_seen: 0,
                auth_v: 1,
                keys: None,
                key_history: vec![],
                restricted: false,
                pending_links: None,
                clone_ghost: false,
                presence: Default::default(),
                lock: None,
            };
            st.save_user(u).await?;
            routes::walls::ensure_wall(state, &id).await?;
            tracing::info!("cuenta ADMIN '{handle}' creada");
        }
        (Some(mut a), _, Some(pw)) if cfg.admin_reset => {
            a.password_hash = Some(auth::hash_password(&auth::client_auth_key(pw, &a.handle))?);
            a.auth_v = 1;
            a.status = UserStatus::Active;
            st.save_user(a.clone()).await?;
            auth::revoke_user_sessions(state, &a.id, None).await?;
            tracing::warn!("contraseña ADMIN restablecida desde .env (quita ADMIN_RESET_PASSWORD)");
        }
        // migración: admin anterior al pre-hash de cliente (el servidor conoce su contraseña por .env)
        (Some(mut a), _, Some(pw)) if a.auth_v == 0 && a.password_hash.as_deref().map(|h| auth::verify_password(pw, h)).unwrap_or(false) => {
            a.password_hash = Some(auth::hash_password(&auth::client_auth_key(pw, &a.handle))?);
            a.auth_v = 1;
            st.save_user(a).await?;
            tracing::info!("admin migrado a pre-hash de cliente (E2EE)");
        }
        (None, _, _) => tracing::warn!("no hay ADMIN: define ADMIN_USERNAME y ADMIN_PASSWORD en .env"),
        _ => {}
    }
    // migración E2EE: el perfil del clon antiguo guardaba texto en claro en el servidor → se borra
    match st.purge_collection(store::LEGACY_CLONES).await {
        Ok(n) if n > 0 => tracing::info!("migración: {n} perfiles de clon en claro eliminados"),
        Err(e) => tracing::warn!("no se pudo purgar {}: {e:#}", store::LEGACY_CLONES),
        _ => {}
    }
    if !st.system.read().seeded {
        for (i, (name, icon, topic)) in DEFAULT_ROOMS.iter().enumerate() {
            if st.rooms.iter().any(|r| r.kind == RoomKind::Group && r.name == *name) {
                continue;
            }
            st.save_room(Room {
                id: util::new_id(),
                kind: RoomKind::Group,
                name: name.to_string(),
                icon: icon.to_string(),
                topic: topic.to_string(),
                members: vec![],
                owner: None,
                created_at: util::now_ms(),
                last_msg_at: 0,
                last_preview: String::new(),
                seq: 0,
                reads: Default::default(),
                position: i as i32,
                e2ee: false,
                key_epoch: 0,
                rekey: false,
                private: false,
                voice: false,
                last_msg: None,
            })
            .await?;
        }
        st.system.write().seeded = true;
        st.save_system().await?;
        tracing::info!("salas por defecto creadas");
    }
    // v1.6: canales de voz por defecto (estilo Discord). Ids fijos: si una versión anterior del
    // servidor reescribió la sala sin el campo `voice`, aquí se vuelve a marcar.
    const VOICE_DEFAULTS: [(&str, &str, &str, &str); 2] = [("voice-sala", "Sala de voz", "🔊", "Entra y habla"), ("voice-gaming", "Gaming", "🎮", "Voz para jugar")];
    for (id, ..) in VOICE_DEFAULTS {
        let fix = st.rooms.get(id).filter(|r| !r.voice).map(|r| r.clone());
        if let Some(mut r) = fix {
            r.voice = true;
            st.save_room(r).await?;
        }
    }
    if !st.system.read().voice_seeded {
        let base = st.rooms.iter().filter(|r| r.kind == RoomKind::Group).count() as i32;
        for (i, (id, name, icon, topic)) in VOICE_DEFAULTS.iter().enumerate() {
            if st.rooms.contains_key(*id) {
                continue;
            }
            st.save_room(Room {
                id: id.to_string(),
                kind: RoomKind::Group,
                name: name.to_string(),
                icon: icon.to_string(),
                topic: topic.to_string(),
                members: vec![],
                owner: None,
                created_at: util::now_ms(),
                last_msg_at: 0,
                last_preview: String::new(),
                seq: 0,
                reads: Default::default(),
                position: base + i as i32,
                e2ee: false,
                key_epoch: 0,
                rekey: false,
                private: false,
                voice: true,
                last_msg: None,
            })
            .await?;
        }
        st.system.write().voice_seeded = true;
        st.save_system().await?;
        tracing::info!("canales de voz por defecto creados");
    }
    Ok(())
}

fn security_headers(app: axum::Router, cfg: &Config) -> axum::Router {
    // en producción (https) no se permiten conexiones ni imágenes sin cifrar
    let insecure = if cfg.public_url.starts_with("https://") { "" } else { " ws: http:" };
    let csp = format!(
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; \
         font-src 'self' data: https://fonts.gstatic.com; img-src 'self' data: blob: https:{insecure}; media-src 'self' https: blob:; \
         connect-src 'self' wss: https:{insecure}; worker-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'self'; \
         frame-src https://www.youtube-nocookie.com https://www.youtube.com; \
         form-action 'self'; object-src 'none'"
    );
    let force_https = cfg.public_url.starts_with("https://");
    app.layer(SetResponseHeaderLayer::overriding(header::CONTENT_SECURITY_POLICY, HeaderValue::from_str(&csp).unwrap()))
        .layer(SetResponseHeaderLayer::overriding(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff")))
        .layer(SetResponseHeaderLayer::overriding(header::X_FRAME_OPTIONS, HeaderValue::from_static("DENY")))
        .layer(SetResponseHeaderLayer::overriding(header::REFERRER_POLICY, HeaderValue::from_static("no-referrer")))
        .layer(SetResponseHeaderLayer::overriding(
            header::HeaderName::from_static("cross-origin-opener-policy"),
            HeaderValue::from_static("same-origin"),
        ))
        .layer(SetResponseHeaderLayer::overriding(
            header::HeaderName::from_static("x-robots-tag"),
            HeaderValue::from_static("noindex, nofollow, noarchive"),
        ))
        .layer(SetResponseHeaderLayer::if_not_present(
            header::STRICT_TRANSPORT_SECURITY,
            HeaderValue::from_static("max-age=63072000; includeSubDomains"),
        ))
        .layer(SetResponseHeaderLayer::overriding(
            header::HeaderName::from_static("permissions-policy"),
            // llamadas: micrófono, cámara y compartir pantalla solo para la propia app (nunca para iframes ajenos)
            // 🎬 el reproductor de YouTube del Cine puede reproducir solo (autoplay) y en pantalla completa
            HeaderValue::from_static(
                "camera=(self), microphone=(self), display-capture=(self), geolocation=(), \
                 autoplay=(self \"https://www.youtube-nocookie.com\" \"https://www.youtube.com\"), \
                 encrypted-media=(self \"https://www.youtube-nocookie.com\" \"https://www.youtube.com\"), \
                 fullscreen=(self \"https://www.youtube-nocookie.com\" \"https://www.youtube.com\")",
            ),
        ))
        .layer(axum::middleware::from_fn(move |req: axum::extract::Request, next: axum::middleware::Next| async move {
            // Forzar HTTPS detrás del proxy de Render (X-Forwarded-Proto)
            let plain_http = req.headers().get("x-forwarded-proto").and_then(|v| v.to_str().ok()) == Some("http");
            if force_https && plain_http {
                let host = req.headers().get(header::HOST).and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
                let pq = req.uri().path_and_query().map(|p| p.as_str()).unwrap_or("/").to_string();
                if let Ok(loc) = HeaderValue::from_str(&format!("https://{host}{pq}")) {
                    let mut res = axum::response::Response::new(axum::body::Body::empty());
                    *res.status_mut() = axum::http::StatusCode::PERMANENT_REDIRECT;
                    res.headers_mut().insert(header::LOCATION, loc);
                    return res;
                }
            }
            next.run(req).await
        }))
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    // .env en ./ o en ../ (raíz del repo)
    let _ = dotenvy::dotenv().or_else(|_| dotenvy::from_filename("../.env"));
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info,tower_http=warn".into()))
        .init();

    let args: Vec<String> = std::env::args().collect();
    if args.get(1).map(|s| s.as_str()) == Some("gen-secret") {
        println!("{}", util::random_token(48));
        return Ok(());
    }
    let cfg = Config::from_env()?;

    match args.get(1).map(|s| s.as_str()) {
        Some("deploy-rules") => {
            let path = args.get(2).cloned().unwrap_or_else(|| "../firestore.rules".into());
            let src = std::fs::read_to_string(&path)?;
            let Backend::Firestore(fs) = open_backend(&cfg).await? else {
                anyhow::bail!("Firestore no está configurado en .env");
            };
            let rs = fs.deploy_rules(&src).await?;
            println!("✅ reglas publicadas: {rs}");
            return Ok(());
        }
        Some("check") => {
            let backend = open_backend(&cfg).await?;
            let store = Store::open(backend).await?;
            println!("✅ backend '{}' OK — {} usuarios, {} salas", store.backend.name(), store.users.len(), store.rooms.len());
            println!("   Cloudinary: {}", if cfg.cloudinary_enabled() { "configurado" } else { "NO (subidas en disco local)" });
            return Ok(());
        }
        _ => {}
    }

    let http = reqwest::Client::builder().timeout(Duration::from_secs(30)).build()?;
    let store = Store::open(open_backend(&cfg).await?).await?;
    let push = push::Push::init(&store, cfg.vapid_subject.clone(), http.clone()).await?;
    let state: AppState = Arc::new(Inner { cfg: cfg.clone(), store, hub: ws::Hub::default(), http, push });
    seed(&state).await?;
    worker::spawn(state.clone());
    routes::cinema::spawn(state.clone());
    routes::disco::spawn();

    let origins: Vec<HeaderValue> = cfg.allowed_origins.iter().filter_map(|o| o.parse().ok()).collect();
    let cors = CorsLayer::new()
        .allow_origin(AllowOrigin::list(origins))
        .allow_methods([Method::GET, Method::POST, Method::PUT, Method::PATCH, Method::DELETE])
        .allow_headers([header::CONTENT_TYPE, header::AUTHORIZATION])
        .allow_credentials(true)
        .max_age(Duration::from_secs(3600));

    let mut app = routes::api(state.clone())
        .route("/media/{file}", axum::routing::get(media_store::serve).with_state(state.clone()))
        // respaldo del Web Share Target de la PWA (si el service worker no lo atendió)
        .route("/share-target", axum::routing::post(share::post))
        .nest_service("/uploads", ServeDir::new(cfg.data_dir.join("uploads")));
    if cfg.static_dir.join("index.html").exists() {
        tracing::info!("sirviendo frontend desde {}", cfg.static_dir.display());
        app = app.fallback_service(
            ServeDir::new(&cfg.static_dir).fallback(ServeFile::new(cfg.static_dir.join("index.html"))),
        );
    } else {
        tracing::warn!("frontend no compilado ({}): solo API", cfg.static_dir.display());
    }
    let app = security_headers(app, &cfg)
        .layer(cors)
        .layer(CompressionLayer::new())
        .layer(TraceLayer::new_for_http());

    let addr = SocketAddr::from(([0, 0, 0, 0], cfg.port));
    tracing::info!("🚀 SquadCore escuchando en http://{addr}  (público: {})", cfg.public_url);
    let listener = tokio::net::TcpListener::bind(addr).await?;
    let st = state.clone();
    axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>())
        .with_graceful_shutdown(async move {
            let _ = tokio::signal::ctrl_c().await;
            tracing::info!("apagando: guardando cambios pendientes…");
            st.store.flush_dirty().await;
        })
        .await?;
    Ok(())
}
