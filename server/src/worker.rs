//! Tareas en segundo plano: recordatorios programados + flush de escrituras diferidas.
use crate::{models::*, routes::rooms::post_message, state::AppState, util};
use serde_json::json;
use std::time::Duration;

pub fn spawn(state: AppState) {
    let s1 = state.clone();
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(15));
        loop {
            tick.tick().await;
            run_reminders(&s1).await;
            crate::routes::raffles::run_due(&s1).await;
        }
    });
    let s2 = state.clone();
    tokio::spawn(async move {
        // buzón cifrado de adjuntos: borrar lo ya entregado / caducado
        let mut tick = tokio::time::interval(Duration::from_secs(30 * 60));
        loop {
            tick.tick().await;
            crate::routes::mailbox::sweep(&s2).await;
        }
    });
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(20));
        loop {
            tick.tick().await;
            state.store.flush_dirty().await;
        }
    });
}

/// Minutos locales desde medianoche para un timestamp y offset (minutos al este de UTC).
fn local_minutes(ts: i64, tz: i64) -> i64 {
    ((ts / 60_000 + tz) % 1440 + 1440) % 1440
}

/// Si `ts` cae en la ventana No Molestar, devuelve el instante en que termina.
pub fn dnd_shift(r: &Reminder, ts: i64) -> Option<i64> {
    let (Some(start), Some(end)) = (r.dnd_start, r.dnd_end) else { return None };
    if start == end {
        return None;
    }
    let m = local_minutes(ts, r.tz_offset_min);
    let inside = if start < end { m >= start && m < end } else { m >= start || m < end };
    if !inside {
        return None;
    }
    let wait = (end - m + 1440) % 1440;
    Some(ts - (ts % 60_000) + wait * 60_000)
}

pub async fn run_reminders(state: &AppState) {
    let now = util::now_ms();
    let due: Vec<Reminder> = state
        .store
        .reminders
        .iter()
        .filter(|r| !r.done && r.sent_count < r.max_alerts && r.next_fire_at <= now)
        .map(|r| r.clone())
        .collect();
    for mut r in due {
        if let Some(until) = dnd_shift(&r, now) {
            r.next_fire_at = until;
            let _ = state.store.save_reminder(r).await;
            continue;
        }
        r.sent_count += 1;
        let room = state.store.rooms.get(&r.room_id).map(|x| x.clone());
        let card = json!({
            "type": "reminder",
            "reminder_id": r.id,
            "title": r.title,
            "notes": r.notes,
            "due_at": r.due_at,
            "alert": r.sent_count,
            "of": r.max_alerts,
            "enc": r.enc,
        });
        if let Some(room) = room.filter(|room| state.can_access(room, &r.owner_id)) {
            // cifrado: la tarjeta lleva el payload E2EE y el cliente la descifra
            let html = if r.enc.is_some() { String::new() } else { crate::sanitize::rich(&format!("⏰ **Recordatorio:** {}", r.title), 500) };
            if let Err(e) = post_message(state, &room, &r.owner_id, html, None, vec![], true, Some(card.clone()), None, None).await {
                tracing::warn!("recordatorio {} no publicado: {e}", r.id);
            }
        }
        state.hub.send_to_user(&r.owner_id, &json!({ "type": "reminder.fire", "reminder": r, "card": card }));
        state
            .push
            .notify(
                &state.store,
                &r.owner_id,
                &json!({ "title": "⏰ SquadCore", "body": if r.enc.is_some() { "🔒 Tienes un recordatorio".to_string() } else { r.title.clone() }, "tag": format!("rem-{}", r.id), "url": format!("/?room={}", r.room_id) }),
            )
            .await;
        r.next_fire_at = if r.repeat_minutes > 0 && r.sent_count < r.max_alerts {
            now + r.repeat_minutes * 60_000
        } else {
            i64::MAX
        };
        let _ = state.store.save_reminder(r).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn rem(start: i64, end: i64) -> Reminder {
        Reminder {
            id: "r".into(),
            owner_id: "u".into(),
            title: "t".into(),
            notes: String::new(),
            room_id: "x".into(),
            due_at: 0,
            lead_minutes: 0,
            repeat_minutes: 0,
            max_alerts: 1,
            sent_count: 0,
            dnd_start: Some(start),
            dnd_end: Some(end),
            tz_offset_min: 0,
            next_fire_at: 0,
            done: false,
            created_at: 0,
            enc: None,
        }
    }
    #[test]
    fn dnd_overnight() {
        let r = rem(22 * 60, 7 * 60); // 22:00 -> 07:00
        let at_23 = 23 * 3_600_000;
        assert_eq!(dnd_shift(&r, at_23), Some(24 * 3_600_000 + 7 * 3_600_000));
        let at_12 = 12 * 3_600_000;
        assert_eq!(dnd_shift(&r, at_12), None);
    }
}
