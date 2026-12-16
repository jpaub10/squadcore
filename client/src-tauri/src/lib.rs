// SquadCore nativo (escritorio + Android).
// - Notificaciones del sistema: tauri-plugin-notification (las dispara el frontend).
// - Escritorio: icono en la bandeja; cerrar la ventana la OCULTA (el WebSocket sigue vivo y
//   siguen llegando notificaciones). "Salir" en el menú de la bandeja la cierra de verdad.

#[cfg(desktop)]
mod activity;
#[cfg(desktop)]
mod files;
#[cfg(desktop)]
mod remote;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let builder = tauri::Builder::default();
  #[cfg(desktop)]
  let builder = builder.invoke_handler(tauri::generate_handler![activity::detect_activity, files::save_recording, files::open_recordings, remote::rd_input, remote::rd_stop]);
  builder
    .plugin(tauri_plugin_notification::init())
    .plugin(tauri_plugin_opener::init())
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      #[cfg(desktop)]
      {
        desktop::tray(app)?;
        app.handle().plugin(tauri_plugin_updater::Builder::new().build())?;
        app.handle().plugin(tauri_plugin_process::init())?;
        app.handle().plugin(tauri_plugin_global_shortcut::Builder::new().build())?;
      }
      Ok(())
    })
    .on_window_event(|_window, _event| {
      #[cfg(desktop)]
      if let tauri::WindowEvent::CloseRequested { api, .. } = _event {
        // cerrar = minimizar a la bandeja
        api.prevent_close();
        let _ = _window.hide();
      }
    })
    .run(tauri::generate_context!())
    .expect("error while building tauri application");
}

#[cfg(desktop)]
mod desktop {
  use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    App, AppHandle, Manager,
  };

  pub fn show(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
      let _ = w.unminimize();
      let _ = w.show();
      let _ = w.set_focus();
    }
  }

  pub fn tray(app: &mut App) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Abrir SquadCore", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Salir", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &quit])?;
    let mut b = TrayIconBuilder::with_id("main")
      .tooltip("SquadCore")
      .menu(&menu)
      .show_menu_on_left_click(false)
      .on_menu_event(|app, e| match e.id.as_ref() {
        "open" => show(app),
        "quit" => app.exit(0),
        _ => {}
      })
      .on_tray_icon_event(|tray, e| {
        if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
          show(tray.app_handle());
        }
      });
    if let Some(icon) = app.default_window_icon() {
      b = b.icon(icon.clone());
    }
    b.build(app)?;
    Ok(())
  }
}
