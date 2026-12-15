//! 🤖 Auto-Clon: modelo de estilo 100% local y gratuito (sin APIs externas de pago).
//! Aprende de los mensajes reales del usuario: vocabulario, muletillas, emojis,
//! aperturas/cierres, longitud media, uso de minúsculas y una cadena de Markov.
//! Responde según el contexto (palabras clave del mensaje recibido) y la relación
//! con el interlocutor (cuánto han hablado).
use crate::{models::*, sanitize, state::AppState, store::CLONES, util};
use dashmap::DashMap;
use once_cell::sync::Lazy;
use rand::{seq::SliceRandom, Rng};
use std::collections::HashMap;

const MAX_WORDS: usize = 3000;
const MAX_NEXT: usize = 40;
const MAX_SAMPLES: usize = 200;

static LAST_REPLY: Lazy<DashMap<String, i64>> = Lazy::new(DashMap::new);

const STOP: &[&str] = &[
    "de", "la", "que", "el", "en", "y", "a", "los", "se", "del", "las", "un", "por", "con", "no", "una", "su", "para",
    "es", "al", "lo", "como", "más", "mas", "o", "pero", "sus", "le", "ha", "me", "si", "sin", "sobre", "este", "ya",
    "entre", "cuando", "todo", "esta", "ser", "son", "dos", "también", "fue", "había", "era", "muy", "años", "hasta",
    "desde", "está", "mi", "porque", "qué", "sólo", "han", "yo", "hay", "vez", "puede", "todos", "así", "nos", "ni",
    "parte", "tiene", "él", "uno", "donde", "bien", "tiempo", "mismo", "ese", "ahora", "cada", "e", "vida", "otro",
    "después", "te", "otros", "aunque", "esa", "eso", "hace", "otra", "gobierno", "tan", "durante", "siempre", "día",
    "tanto", "ella", "tres", "sí", "dijo", "sido", "gran", "país", "según", "menos", "the", "and", "to", "is", "it",
    "you", "of", "tu", "mis", "tus",
];

fn is_emoji(c: char) -> bool {
    let u = c as u32;
    (0x1F300..=0x1FAFF).contains(&u) || (0x2600..=0x27BF).contains(&u) || (0x1F000..=0x1F2FF).contains(&u)
}

fn tokenize(text: &str) -> Vec<String> {
    text.split_whitespace()
        .map(|w| {
            w.trim_matches(|c: char| !c.is_alphanumeric() && !is_emoji(c) && c != '?' && c != '!')
                .to_string()
        })
        .filter(|w| !w.is_empty() && !w.starts_with("http"))
        .collect()
}

fn bump(m: &mut HashMap<String, u32>, k: &str) {
    *m.entry(k.to_string()).or_insert(0) += 1;
}

fn prune(m: &mut HashMap<String, u32>, max: usize) {
    if m.len() > max {
        let mut v: Vec<(String, u32)> = m.drain().collect();
        v.sort_by(|a, b| b.1.cmp(&a.1));
        v.truncate(max * 3 / 4);
        m.extend(v);
    }
}

fn weighted<'a>(m: &'a HashMap<String, u32>, rng: &mut impl Rng) -> Option<&'a String> {
    let total: u32 = m.values().sum();
    if total == 0 {
        return None;
    }
    let mut r = rng.gen_range(0..total);
    for (k, v) in m {
        if r < *v {
            return Some(k);
        }
        r -= v;
    }
    None
}

pub fn learn(p: &mut CloneProfile, plain_text: &str, partner: Option<&str>) {
    let text = plain_text.trim();
    if text.is_empty() || text.len() > 2000 {
        return;
    }
    let toks = tokenize(text);
    if toks.is_empty() {
        return;
    }
    p.msg_count += 1;
    p.total_words += toks.len() as i64;
    let letters: Vec<char> = text.chars().filter(|c| c.is_alphabetic()).collect();
    if !letters.is_empty() {
        let lower = letters.iter().filter(|c| c.is_lowercase()).count() as f64 / letters.len() as f64;
        p.lowercase_ratio = (p.lowercase_ratio * (p.msg_count - 1) as f64 + lower) / p.msg_count as f64;
    }
    for c in text.chars().filter(|c| is_emoji(*c)) {
        bump(&mut p.emojis, &c.to_string());
    }
    let low: Vec<String> = toks.iter().map(|t| t.to_lowercase()).collect();
    bump(&mut p.openers, &low[0]);
    bump(&mut p.closers, low.last().unwrap());
    for w in &low {
        bump(&mut p.words, w);
    }
    for pair in low.windows(2) {
        let next = p.chain.entry(pair[0].clone()).or_default();
        bump(next, &pair[1]);
        prune(next, MAX_NEXT);
    }
    // marcador de fin de frase
    bump(p.chain.entry(low.last().unwrap().clone()).or_default(), "<end>");
    prune(&mut p.words, MAX_WORDS);
    prune(&mut p.openers, 200);
    prune(&mut p.closers, 200);
    prune(&mut p.emojis, 60);
    if p.chain.len() > MAX_WORDS {
        let keep: std::collections::HashSet<String> = p.words.keys().cloned().collect();
        p.chain.retain(|k, _| keep.contains(k));
    }
    p.samples.push(util::clamp_str(text, 280));
    if p.samples.len() > MAX_SAMPLES {
        let extra = p.samples.len() - MAX_SAMPLES;
        p.samples.drain(0..extra);
    }
    if let Some(pid) = partner {
        *p.per_partner.entry(pid.to_string()).or_insert(0) += 1;
    }
}

/// Muletillas: palabras frecuentes que no son stopwords y aparecen como apertura/cierre.
pub fn fillers(p: &CloneProfile) -> Vec<String> {
    let mut v: Vec<(&String, &u32)> = p
        .openers
        .iter()
        .chain(p.closers.iter())
        .filter(|(k, c)| **c >= 2 && k.chars().count() <= 10 && !STOP.contains(&k.as_str()))
        .collect();
    v.sort_by(|a, b| b.1.cmp(a.1));
    let mut out: Vec<String> = Vec::new();
    for (k, _) in v {
        if !out.contains(k) {
            out.push(k.clone());
        }
        if out.len() >= 8 {
            break;
        }
    }
    out
}

pub fn top_emojis(p: &CloneProfile, n: usize) -> Vec<String> {
    let mut v: Vec<(&String, &u32)> = p.emojis.iter().collect();
    v.sort_by(|a, b| b.1.cmp(a.1));
    v.into_iter().take(n).map(|(k, _)| k.clone()).collect()
}

pub fn generate(p: &CloneProfile, context: &str, partner: &str) -> String {
    let mut rng = rand::thread_rng();
    if p.msg_count < 8 {
        let base = ["ahora no estoy, te respondo en un rato", "ando ocupado, ahorita te leo", "luego te escribo!"];
        return base.choose(&mut rng).unwrap().to_string();
    }
    let avg = (p.total_words as f64 / p.msg_count as f64).clamp(2.0, 30.0);
    // relación: con quien más habla, respuestas más largas y cercanas
    let closeness = *p.per_partner.get(partner).unwrap_or(&0) as f64;
    let target = ((avg * if closeness > 30.0 { 1.2 } else { 0.9 }) + rng.gen_range(-1.5..1.5)).round().max(2.0) as usize;

    let ctx: Vec<String> = tokenize(context)
        .into_iter()
        .map(|t| t.to_lowercase())
        .filter(|t| !STOP.contains(&t.as_str()) && t.len() > 2)
        .collect();

    // 1) si una frase propia encaja muy bien con el contexto, reutilizarla (suena 100% al usuario)
    if !ctx.is_empty() && rng.gen_bool(0.35) {
        let best = p
            .samples
            .iter()
            .map(|s| {
                let low = s.to_lowercase();
                (ctx.iter().filter(|w| low.contains(w.as_str())).count(), s)
            })
            .filter(|(score, _)| *score >= 1)
            .max_by_key(|(score, _)| *score);
        if let Some((_, s)) = best {
            if s.chars().count() > 3 {
                return s.clone();
            }
        }
    }

    // 2) Markov sembrado con palabra del contexto que el usuario conozca, o con una apertura típica
    let seed = ctx
        .iter()
        .find(|w| p.chain.contains_key(*w))
        .cloned()
        .or_else(|| weighted(&p.openers, &mut rng).cloned())
        .unwrap_or_else(|| "jaja".into());
    let mut words = vec![seed.clone()];
    let fills = fillers(p);
    if !fills.is_empty() && rng.gen_bool(0.4) && !fills.contains(&seed) {
        words.insert(0, fills.choose(&mut rng).unwrap().clone());
    }
    let mut cur = seed;
    for _ in 0..target * 2 {
        let Some(next) = p.chain.get(&cur).and_then(|m| weighted(m, &mut rng)).cloned() else { break };
        if next == "<end>" {
            if words.len() >= target.min(3) {
                break;
            }
            continue;
        }
        words.push(next.clone());
        cur = next;
        if words.len() >= target + 3 {
            break;
        }
    }
    let mut out = words.join(" ");
    if context.trim_end().ends_with('?') && !out.ends_with('?') && rng.gen_bool(0.3) {
        out = format!("{out}?");
    }
    if p.lowercase_ratio < 0.85 {
        let mut c = out.chars();
        if let Some(f) = c.next() {
            out = f.to_uppercase().collect::<String>() + c.as_str();
        }
    }
    let emo = top_emojis(p, 5);
    let emoji_rate = (p.emojis.values().sum::<u32>() as f64 / p.msg_count as f64).min(0.9);
    if !emo.is_empty() && rng.gen_bool(emoji_rate.max(0.1)) {
        out.push(' ');
        out.push_str(emo.choose(&mut rng).unwrap());
    }
    out
}

/// Aprende de un mensaje real (no bot) de `author`.
pub fn observe(state: &AppState, room: &Room, author_id: &str, html: &str) {
    let plain = sanitize::strip_tags(html);
    let partner = if room.kind == RoomKind::Dm { room.members.iter().find(|m| *m != author_id).cloned() } else { None };
    let mut p = state.store.clones.entry(author_id.to_string()).or_insert_with(|| CloneProfile {
        user_id: author_id.to_string(),
        ..Default::default()
    });
    learn(&mut p, &plain, partner.as_deref());
    drop(p);
    state.store.mark_dirty(CLONES, author_id);
}

/// Tras un mensaje humano, decide qué clones responden: DMs con el destinatario desconectado,
/// o menciones @handle en grupos. Máx. 1 respuesta por (sala, clon) cada 90 s.
pub fn maybe_reply(state: AppState, room: Room, msg: Message) {
    let author = msg.author_id.clone();
    let plain = sanitize::strip_tags(&msg.text);
    let candidates: Vec<User> = match room.kind {
        RoomKind::Dm => room
            .members
            .iter()
            .filter(|m| **m != author)
            .filter_map(|m| state.store.users.get(m).map(|u| u.clone()))
            .collect(),
        RoomKind::Group => state
            .store
            .users
            .iter()
            .filter(|u| u.id != author && plain.to_lowercase().contains(&format!("@{}", u.handle.to_lowercase())))
            .map(|u| u.clone())
            .collect(),
        RoomKind::SelfChat => vec![],
    };
    for u in candidates {
        if !u.clone_enabled || u.status != UserStatus::Active || state.hub.is_online(&u.id) {
            continue;
        }
        let key = format!("{}:{}", room.id, u.id);
        let now = util::now_ms();
        if LAST_REPLY.get(&key).map(|t| now - *t < 90_000).unwrap_or(false) {
            continue;
        }
        LAST_REPLY.insert(key, now);
        let state = state.clone();
        let room = room.clone();
        let plain = plain.clone();
        let author = author.clone();
        let reply_ref = ReplyRef { id: msg.id.clone(), author_id: msg.author_id.clone(), excerpt: util::clamp_str(&plain, 80) };
        tokio::spawn(async move {
            let delay = rand::thread_rng().gen_range(1500..4500);
            tokio::time::sleep(std::time::Duration::from_millis(delay)).await;
            let profile = state.store.clones.get(&u.id).map(|p| p.clone()).unwrap_or_default();
            let text = generate(&profile, &plain, &author);
            let html = sanitize::rich(&text, 1000);
            if let Err(e) = crate::routes::rooms::post_message(
                &state,
                &room,
                &u.id,
                html,
                Some(reply_ref),
                vec![],
                true,
                None,
            )
            .await
            {
                tracing::warn!("clon no pudo responder: {e}");
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn learns_and_generates() {
        let mut p = CloneProfile::default();
        for m in [
            "wena wena, qué onda bro 😂",
            "bro mañana jugamos valorant?",
            "jajaja wena bro 😂😂",
            "qué onda, jugamos hoy o mañana",
            "bro estoy con la música del studio",
            "wena, mañana subo la canción 🔥",
            "jajaja no bro",
            "dale bro, nos vemos 😂",
            "wena wena, ya llegué",
        ] {
            learn(&mut p, m, Some("x"));
        }
        assert!(fills_ok(&p));
        let r = generate(&p, "oye jugamos mañana?", "x");
        assert!(!r.is_empty());
    }
    fn fills_ok(p: &CloneProfile) -> bool {
        let f = fillers(p);
        f.contains(&"wena".to_string()) || f.contains(&"bro".to_string())
    }
}
