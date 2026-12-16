//! 🖥️ Escritorio remoto: aplica en ESTE equipo los eventos de ratón/teclado que envía quien lo
//! controla. Solo se usa después de que el dueño del equipo aceptó explícitamente "dar el control"
//! (la web lleva ese estado y muestra un aviso permanente con botón para cortar).
//! Las coordenadas llegan normalizadas (0..1) sobre la pantalla principal.
use enigo::{Axis, Button, Coordinate, Direction, Enigo, Key, Keyboard, Mouse, Settings};
use serde::Deserialize;
use std::sync::{mpsc, Mutex, OnceLock};

#[derive(Deserialize, Debug)]
#[serde(tag = "t")]
pub enum Ev {
  /// mover (x, y en 0..1)
  #[serde(rename = "m")]
  Move { x: f64, y: f64 },
  /// botón: b = 0 izq, 1 medio, 2 der; down
  #[serde(rename = "b")]
  Btn { b: u8, down: bool },
  /// rueda
  #[serde(rename = "w")]
  Wheel { dx: i32, dy: i32 },
  /// tecla: code = KeyboardEvent.code, key = KeyboardEvent.key
  #[serde(rename = "k")]
  Key { code: String, key: String, down: bool },
}

fn worker() -> &'static Mutex<Option<mpsc::Sender<Vec<Ev>>>> {
  static W: OnceLock<Mutex<Option<mpsc::Sender<Vec<Ev>>>>> = OnceLock::new();
  W.get_or_init(|| Mutex::new(None))
}

fn spawn() -> mpsc::Sender<Vec<Ev>> {
  let (tx, rx) = mpsc::channel::<Vec<Ev>>();
  std::thread::spawn(move || {
    let Ok(mut en) = Enigo::new(&Settings::default()) else { return };
    let (w, h) = en.main_display().unwrap_or((1920, 1080));
    let mut held: Vec<Key> = vec![];
    while let Ok(batch) = rx.recv() {
      for ev in batch {
        let _ = match ev {
          Ev::Move { x, y } => en.move_mouse((x.clamp(0.0, 1.0) * (w - 1) as f64) as i32, (y.clamp(0.0, 1.0) * (h - 1) as f64) as i32, Coordinate::Abs),
          Ev::Btn { b, down } => en.button(
            match b {
              1 => Button::Middle,
              2 => Button::Right,
              _ => Button::Left,
            },
            if down { Direction::Press } else { Direction::Release },
          ),
          Ev::Wheel { dx, dy } => {
            if dy != 0 {
              let _ = en.scroll(dy.signum() * (dy.abs() / 40).max(1), Axis::Vertical);
            }
            if dx != 0 {
              let _ = en.scroll(dx.signum() * (dx.abs() / 40).max(1), Axis::Horizontal);
            }
            Ok(())
          }
          Ev::Key { code, key, down } => match map_key(&code, &key) {
            Some(k) => {
              if down {
                held.push(k);
              } else {
                held.retain(|x| *x != k);
              }
              en.key(k, if down { Direction::Press } else { Direction::Release })
            }
            None => Ok(()),
          },
        };
      }
    }
    // al cortar: soltar todo lo que quedó apretado
    for k in held {
      let _ = en.key(k, Direction::Release);
    }
    for b in [Button::Left, Button::Right, Button::Middle] {
      let _ = en.button(b, Direction::Release);
    }
  });
  tx
}

fn map_key(code: &str, key: &str) -> Option<Key> {
  Some(match code {
    "Enter" | "NumpadEnter" => Key::Return,
    "Backspace" => Key::Backspace,
    "Tab" => Key::Tab,
    "Escape" => Key::Escape,
    "Space" => Key::Space,
    "ArrowUp" => Key::UpArrow,
    "ArrowDown" => Key::DownArrow,
    "ArrowLeft" => Key::LeftArrow,
    "ArrowRight" => Key::RightArrow,
    "ShiftLeft" | "ShiftRight" => Key::Shift,
    "ControlLeft" | "ControlRight" => Key::Control,
    "AltLeft" | "AltRight" => Key::Alt,
    "MetaLeft" | "MetaRight" => Key::Meta,
    "Delete" => Key::Delete,
    "Home" => Key::Home,
    "End" => Key::End,
    "PageUp" => Key::PageUp,
    "PageDown" => Key::PageDown,
    "CapsLock" => Key::CapsLock,
    "F1" => Key::F1,
    "F2" => Key::F2,
    "F3" => Key::F3,
    "F4" => Key::F4,
    "F5" => Key::F5,
    "F6" => Key::F6,
    "F7" => Key::F7,
    "F8" => Key::F8,
    "F9" => Key::F9,
    "F10" => Key::F10,
    "F11" => Key::F11,
    "F12" => Key::F12,
    _ => {
      let mut cs = key.chars();
      let c = cs.next()?;
      if cs.next().is_some() {
        return None; // "Dead", "Unidentified"…
      }
      Key::Unicode(c.to_lowercase().next().unwrap_or(c))
    }
  })
}

/// Aplica un lote de eventos (la web los agrupa por cuadro).
#[tauri::command]
pub fn rd_input(events: Vec<Ev>) -> Result<(), String> {
  let mut g = worker().lock().map_err(|e| e.to_string())?;
  let tx = g.get_or_insert_with(spawn);
  if tx.send(events).is_err() {
    *g = Some(spawn());
  }
  Ok(())
}

/// Corta el control: suelta teclas/botones y detiene el hilo.
#[tauri::command]
pub fn rd_stop() {
  if let Ok(mut g) = worker().lock() {
    *g = None;
  }
}
