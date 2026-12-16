use std::{env, path::PathBuf};

#[derive(Clone, Debug)]
pub struct Config {
    pub port: u16,
    pub public_url: String,
    pub jwt_secret: String,
    pub cookie_secure: bool,
    pub allowed_origins: Vec<String>,
    pub static_dir: PathBuf,
    pub data_dir: PathBuf,
    pub admin_username: Option<String>,
    pub admin_password: Option<String>,
    pub admin_reset: bool,
    pub firebase_project_id: Option<String>,
    pub service_account_path: Option<PathBuf>,
    pub service_account_json: Option<String>,
    pub cloudinary_cloud_name: Option<String>,
    pub cloudinary_api_key: Option<String>,
    pub cloudinary_api_secret: Option<String>,
    pub vapid_subject: String,
    pub session_days: i64,
    pub invite_hours: i64,
    pub max_upload_mb: usize,
    /// "Strict" (por defecto, máxima protección CSRF), "Lax" o "None" (exige Secure)
    pub cookie_samesite: String,
    /// "usuario/repo" de GitHub para la página de descargas
    pub github_repo: Option<String>,
    /// TURN opcional para llamadas/P2P en redes que bloquean la conexión directa (coma-separado)
    pub turn_urls: Option<String>,
    pub turn_username: Option<String>,
    pub turn_credential: Option<String>,
}

fn opt(name: &str) -> Option<String> {
    env::var(name).ok().map(|v| v.trim().to_string()).filter(|v| !v.is_empty())
}

fn flag(name: &str, default: bool) -> bool {
    opt(name)
        .map(|v| matches!(v.to_lowercase().as_str(), "1" | "true" | "yes" | "on"))
        .unwrap_or(default)
}

impl Config {
    pub fn from_env() -> anyhow::Result<Self> {
        let port = opt("PORT").and_then(|p| p.parse().ok()).unwrap_or(8080);
        let jwt_secret = match opt("JWT_SECRET") {
            Some(s) if s.len() >= 32 => s,
            Some(_) => anyhow::bail!("JWT_SECRET debe tener al menos 32 caracteres"),
            None => {
                tracing::warn!("JWT_SECRET no definido: usando secreto efímero (las sesiones se pierden al reiniciar)");
                crate::util::random_token(48)
            }
        };
        // Render inyecta RENDER_EXTERNAL_URL automáticamente (https://<servicio>.onrender.com)
        let public_url = opt("PUBLIC_URL")
            .or_else(|| opt("RENDER_EXTERNAL_URL"))
            .unwrap_or_else(|| format!("http://localhost:{port}"))
            .trim_end_matches('/')
            .to_string();
        let is_local = public_url.contains("://localhost") || public_url.contains("://127.0.0.1");
        let mut allowed_origins: Vec<String> = opt("ALLOWED_ORIGINS")
            .map(|v| v.split(',').map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect())
            .unwrap_or_default();
        // CORS estricto: dominio oficial + orígenes de Tauri v2 (desktop y móvil).
        // El dev server de Vite solo se permite cuando el servidor corre en local.
        let mut base = vec!["tauri://localhost", "http://tauri.localhost", "https://tauri.localhost", public_url.as_str()];
        if is_local {
            base.push("http://localhost:5173");
        }
        for o in base {
            if !allowed_origins.iter().any(|x| x == o) {
                allowed_origins.push(o.to_string());
            }
        }
        let cookie_samesite = match opt("COOKIE_SAMESITE").map(|v| v.to_lowercase()).as_deref() {
            Some("none") => "None",
            Some("lax") => "Lax",
            _ => "Strict",
        }
        .to_string();
        Ok(Self {
            port,
            cookie_secure: flag("COOKIE_SECURE", public_url.starts_with("https://")),
            public_url: public_url.clone(),
            jwt_secret,
            allowed_origins,
            static_dir: opt("STATIC_DIR").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("../client/dist")),
            data_dir: opt("DATA_DIR").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("./data")),
            admin_username: opt("ADMIN_USERNAME"),
            admin_password: opt("ADMIN_PASSWORD"),
            admin_reset: flag("ADMIN_RESET_PASSWORD", false),
            firebase_project_id: opt("FIREBASE_PROJECT_ID"),
            service_account_path: opt("GOOGLE_APPLICATION_CREDENTIALS").map(PathBuf::from),
            service_account_json: opt("FIREBASE_SERVICE_ACCOUNT_JSON"),
            cloudinary_cloud_name: opt("CLOUDINARY_CLOUD_NAME"),
            cloudinary_api_key: opt("CLOUDINARY_API_KEY"),
            cloudinary_api_secret: opt("CLOUDINARY_API_SECRET"),
            vapid_subject: opt("VAPID_SUBJECT").unwrap_or_else(|| "mailto:admin@squadcore.local".into()),
            session_days: opt("SESSION_DAYS").and_then(|v| v.parse().ok()).unwrap_or(30),
            invite_hours: opt("INVITE_HOURS").and_then(|v| v.parse().ok()).unwrap_or(72),
            max_upload_mb: opt("MAX_UPLOAD_MB").and_then(|v| v.parse().ok()).unwrap_or(10),
            cookie_samesite,
            github_repo: opt("GITHUB_REPO"),
            turn_urls: opt("TURN_URLS"),
            turn_username: opt("TURN_USERNAME"),
            turn_credential: opt("TURN_CREDENTIAL"),
        })
    }

    pub fn cloudinary_enabled(&self) -> bool {
        self.cloudinary_cloud_name.is_some() && self.cloudinary_api_key.is_some() && self.cloudinary_api_secret.is_some()
    }

    pub fn firestore_enabled(&self) -> bool {
        self.service_account_path.is_some() || self.service_account_json.is_some()
    }
}
