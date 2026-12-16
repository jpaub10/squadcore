//! 🎮🎵 Actividad automática (solo escritorio): a qué juegas y qué suena en Spotify.
//!
//! - Juegos: lista de procesos (sysinfo). Se reconocen por carpeta de instalación
//!   (steamapps/common/<Juego>, Epic Games/<Juego>, Riot Games/<Juego>, XboxGames/<Juego>…),
//!   por una lista de ejecutables conocidos y por los que el usuario agregue a mano.
//! - Spotify: Windows → título de la ventana ("Artista - Canción"); macOS → AppleScript;
//!   Linux → MPRIS (playerctl). Nada sale del equipo salvo el nombre del juego/canción, y solo si
//!   el usuario lo tiene activado.
use serde::Serialize;
use std::{path::Path, sync::Mutex};
use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};

#[derive(Serialize, Default)]
pub struct Detected {
  pub game: Option<String>,
  pub game_since: Option<u64>,
  pub music: Option<Music>,
}

#[derive(Serialize)]
pub struct Music {
  pub title: String,
  pub artist: String,
}

static SYS: Mutex<Option<System>> = Mutex::new(None);

/// Ejecutables conocidos fuera de las carpetas típicas → nombre a mostrar.
const KNOWN: &[(&str, &str)] = &[
  ("valorant-win64-shipping", "VALORANT"),
  ("league of legends", "League of Legends"),
  ("cs2", "Counter-Strike 2"),
  ("fortniteclient-win64-shipping", "Fortnite"),
  ("robloxplayerbeta", "Roblox"),
  ("minecraft.windows", "Minecraft"),
  ("javaw", ""), // se resuelve abajo si es Minecraft
  ("gta5", "Grand Theft Auto V"),
  ("gta5_enhanced", "Grand Theft Auto V"),
  ("rocketleague", "Rocket League"),
  ("overwatch", "Overwatch 2"),
  ("r5apex", "Apex Legends"),
  ("r5apex_dx12", "Apex Legends"),
  ("dota2", "Dota 2"),
  ("eldenring", "ELDEN RING"),
  ("cyberpunk2077", "Cyberpunk 2077"),
  ("among us", "Among Us"),
  ("fallguys_client_game", "Fall Guys"),
  ("cod", "Call of Duty"),
  ("blackops6", "Call of Duty: Black Ops 6"),
  ("modernwarfare", "Call of Duty: Modern Warfare"),
  ("pubg", "PUBG: BATTLEGROUNDS"),
  ("tslgame", "PUBG: BATTLEGROUNDS"),
  ("rainbowsix", "Rainbow Six Siege"),
  ("rainbowsix_vulkan", "Rainbow Six Siege"),
  ("destiny2", "Destiny 2"),
  ("wow", "World of Warcraft"),
  ("hearthstone", "Hearthstone"),
  ("diablo iv", "Diablo IV"),
  ("genshinimpact", "Genshin Impact"),
  ("starrail", "Honkai: Star Rail"),
  ("zenlesszonezero", "Zenless Zone Zero"),
  ("osu!", "osu!"),
  ("terraria", "Terraria"),
  ("stardew valley", "Stardew Valley"),
  ("helldivers2", "HELLDIVERS 2"),
  ("palworld-win64-shipping", "Palworld"),
  ("marvel-win64-shipping", "Marvel Rivals"),
  ("deadlock", "Deadlock"),
  ("fc25", "EA SPORTS FC 25"),
  ("fc26", "EA SPORTS FC 26"),
  ("thefinals", "THE FINALS"),
  ("sotgame", "Sea of Thieves"),
  ("witcher3", "The Witcher 3"),
  ("bg3", "Baldur's Gate 3"),
  ("bg3_dx11", "Baldur's Gate 3"),
];

/// Procesos que viven en carpetas de juegos pero no son el juego.
fn helper(name: &str) -> bool {
  const H: &[&str] = &[
    "launcher", "crash", "helper", "updater", "update", "easyanticheat", "beservice", "battleye", "unitycrashhandler", "redist", "setup", "install",
    "steamwebhelper", "steamservice", "steam", "epicgameslauncher", "epicwebhelper", "riotclient", "vanguard", "vgc", "vgtray", "overlay", "cefprocess",
    "bootstrapper", "reporter", "service", "agent", "unins", "dxsetup", "vcredist", "ue4prereq", "prereq", "socialclub",
  ];
  H.iter().any(|h| name.contains(h))
}

/// "...\steamapps\common\Hollow Knight\hollow_knight.exe" → "Hollow Knight"
fn from_path(p: &Path) -> Option<String> {
  let parts: Vec<String> = p.components().map(|c| c.as_os_str().to_string_lossy().to_string()).collect();
  let lower: Vec<String> = parts.iter().map(|s| s.to_lowercase()).collect();
  for (i, seg) in lower.iter().enumerate() {
    let next = || parts.get(i + 1).filter(|_| i + 2 < parts.len()).cloned();
    match seg.as_str() {
      "common" if i > 0 && lower[i - 1] == "steamapps" => return next(),
      "epic games" | "riot games" | "xboxgames" | "gog galaxy" => {
        let n = next()?;
        if n.to_lowercase().contains("launcher") {
          return None;
        }
        return Some(if seg == "gog galaxy" { parts.get(i + 2).cloned()? } else { n });
      }
      "games" if i > 0 && (lower[i - 1].contains("ubisoft") || lower[i - 1].contains("gog")) => return next(),
      _ => {}
    }
  }
  None
}

fn detect_game(extra: &[(String, String)]) -> (Option<String>, Option<u64>) {
  let mut guard = SYS.lock().unwrap_or_else(|e| e.into_inner());
  let sys = guard.get_or_insert_with(System::new);
  sys.refresh_processes_specifics(
    ProcessesToUpdate::All,
    true,
    ProcessRefreshKind::nothing().with_exe(UpdateKind::OnlyIfNotSet).with_cmd(UpdateKind::OnlyIfNotSet),
  );
  let mut best: Option<(String, u64)> = None;
  for p in sys.processes().values() {
    let raw = p.name().to_string_lossy().to_lowercase();
    let name = raw.trim_end_matches(".exe").to_string();
    if name.is_empty() {
      continue;
    }
    // 1) los que agregó el usuario
    let mut found = extra.iter().find(|(exe, _)| exe.trim_end_matches(".exe") == name).map(|(_, n)| n.clone());
    // 2) conocidos
    if found.is_none() {
      if let Some((_, n)) = KNOWN.iter().find(|(e, _)| *e == name) {
        found = if n.is_empty() {
          // javaw: solo si es Minecraft
          let cmd = p.cmd().iter().map(|s| s.to_string_lossy().to_lowercase()).collect::<Vec<_>>().join(" ");
          cmd.contains("minecraft").then(|| "Minecraft".to_string())
        } else {
          Some(n.to_string())
        };
      }
    }
    // 3) carpeta de instalación de una tienda de juegos
    if found.is_none() && !helper(&name) {
      found = p.exe().and_then(from_path);
    }
    if let Some(n) = found {
      let since = p.start_time() * 1000;
      // si hay varios, el más reciente
      if best.as_ref().map(|(_, s)| since > *s).unwrap_or(true) {
        best = Some((n, since));
      }
    }
  }
  match best {
    Some((n, s)) => (Some(n), Some(s)),
    None => (None, None),
  }
}

#[cfg(target_os = "windows")]
fn detect_music() -> Option<Music> {
  use std::os::windows::process::CommandExt;
  // título de la ventana de Spotify: "Artista - Canción" mientras suena ("Spotify Premium" en pausa)
  let out = std::process::Command::new("tasklist")
    .args(["/v", "/fo", "csv", "/nh", "/fi", "imagename eq Spotify.exe"])
    .creation_flags(0x0800_0000) // CREATE_NO_WINDOW: sin parpadeo de consola
    .output()
    .ok()?;
  let text = String::from_utf8_lossy(&out.stdout);
  for line in text.lines() {
    let cols: Vec<&str> = line.split("\",\"").map(|c| c.trim_matches('"')).collect();
    let title = cols.last()?.trim();
    if let Some((artist, song)) = title.split_once(" - ") {
      if !title.starts_with("Spotify") && title != "N/A" {
        return Some(Music { title: song.trim().to_string(), artist: artist.trim().to_string() });
      }
    }
  }
  None
}

#[cfg(target_os = "macos")]
fn detect_music() -> Option<Music> {
  let script = r#"if application "Spotify" is running then
tell application "Spotify"
if player state is playing then return (artist of current track) & "|||" & (name of current track)
end tell
end if
return """#;
  let out = std::process::Command::new("osascript").args(["-e", script]).output().ok()?;
  let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
  let (artist, title) = s.split_once("|||")?;
  Some(Music { title: title.to_string(), artist: artist.to_string() })
}

#[cfg(target_os = "linux")]
fn detect_music() -> Option<Music> {
  let status = std::process::Command::new("playerctl").args(["-p", "spotify", "status"]).output().ok()?;
  if String::from_utf8_lossy(&status.stdout).trim() != "Playing" {
    return None;
  }
  let out = std::process::Command::new("playerctl").args(["-p", "spotify", "metadata", "--format", "{{artist}}|||{{title}}"]).output().ok()?;
  let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
  let (artist, title) = s.split_once("|||")?;
  Some(Music { title: title.to_string(), artist: artist.to_string() })
}

#[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
fn detect_music() -> Option<Music> {
  None
}

/// Comando para el frontend. `games`: juegos extra del usuario [[ejecutable, nombre], …].
#[tauri::command]
pub async fn detect_activity(games: bool, music: bool, extra: Vec<(String, String)>) -> Detected {
  tauri::async_runtime::spawn_blocking(move || {
    let (game, game_since) = if games { detect_game(&extra) } else { (None, None) };
    Detected { game, game_since, music: if music { detect_music() } else { None } }
  })
  .await
  .unwrap_or_default()
}
