//! 💾 Guardar archivos del usuario en su equipo (grabaciones de llamadas).
//! Escritorio: Descargas/SquadCore/<nombre>. El cuerpo llega en binario (sin base64).
use tauri::{ipc::InvokeBody, AppHandle, Manager};

#[tauri::command]
pub fn save_recording(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<String, String> {
  let InvokeBody::Raw(data) = request.body() else { return Err("cuerpo inválido".into()) };
  let raw = request.headers().get("x-name").and_then(|v| v.to_str().ok()).unwrap_or("grabacion.webm");
  let name = percent_decode(raw);
  // solo un nombre de archivo simple (nada de rutas)
  let safe: String = name.chars().map(|c| if c.is_alphanumeric() || " -_.()".contains(c) { c } else { '_' }).collect();
  let safe = safe.trim_start_matches('.').to_string();
  if safe.is_empty() {
    return Err("nombre inválido".into());
  }
  let dir = app.path().download_dir().map_err(|e| e.to_string())?.join("SquadCore");
  std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
  let mut path = dir.join(&safe);
  let mut n = 1;
  while path.exists() {
    let (stem, ext) = safe.rsplit_once('.').unwrap_or((&safe, ""));
    path = dir.join(format!("{stem} ({n}).{ext}"));
    n += 1;
  }
  std::fs::write(&path, data).map_err(|e| e.to_string())?;
  Ok(path.to_string_lossy().to_string())
}

/// Abre la carpeta de grabaciones en el explorador de archivos.
#[tauri::command]
pub fn open_recordings(app: AppHandle) -> Result<(), String> {
  let dir = app.path().download_dir().map_err(|e| e.to_string())?.join("SquadCore");
  std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
  #[cfg(target_os = "windows")]
  let cmd = "explorer";
  #[cfg(target_os = "macos")]
  let cmd = "open";
  #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
  let cmd = "xdg-open";
  std::process::Command::new(cmd).arg(&dir).spawn().map_err(|e| e.to_string())?;
  Ok(())
}

fn percent_decode(s: &str) -> String {
  let b = s.as_bytes();
  let mut out = Vec::with_capacity(b.len());
  let mut i = 0;
  while i < b.len() {
    if b[i] == b'%' && i + 2 < b.len() {
      if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
        out.push(v);
        i += 3;
        continue;
      }
    }
    out.push(b[i]);
    i += 1;
  }
  String::from_utf8_lossy(&out).to_string()
}
