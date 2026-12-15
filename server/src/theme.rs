//! Validación estricta del `squadcore-theme.json` (esquema cerrado: campos desconocidos = error).
use crate::css;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub const MAX_JSON: usize = 64 * 1024;

#[derive(Serialize, Deserialize, Clone, Copy)]
#[serde(rename_all = "kebab-case")]
pub enum Preset {
    WaNight,
    DiscordNitro,
    AmberCrt,
    CyberY2k,
    Paper,
}

#[derive(Serialize, Deserialize, Clone, Copy)]
#[serde(rename_all = "lowercase")]
pub enum Bubble {
    Whatsapp,
    Discord,
    Capsule,
    Terminal,
}

#[derive(Serialize, Deserialize, Default)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Layout {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sidebar_position: Option<SidebarPos>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub chat_density: Option<Density>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub avatar_shape: Option<AvatarShape>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub show_timestamps: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message_alignment: Option<Align>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SidebarPos {
    Left,
    Right,
    Top,
    Floating,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Density {
    Compact,
    Cozy,
    Irc,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AvatarShape {
    Circle,
    Squircle,
    Hex,
    Square,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Align {
    Split,
    LeftAll,
    RightAll,
}

#[derive(Serialize, Deserialize, Default)]
#[serde(deny_unknown_fields)]
pub struct Match {
    /// "#gaming" (nombre de sala) o id de sala
    #[serde(skip_serializing_if = "Option::is_none")]
    pub room: Option<String>,
    /// "SC#ABCD", "@handle" o id de usuario (en DMs: la otra persona)
    #[serde(skip_serializing_if = "Option::is_none")]
    pub user: Option<String>,
    /// "group" | "dm" | "self"
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Override {
    #[serde(rename = "match")]
    pub matcher: Match,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preset: Option<Preset>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bubble: Option<Bubble>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub vars: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub css: String,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ThemeJson {
    #[serde(rename = "$schema", default, skip_serializing_if = "Option::is_none")]
    pub schema: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub author: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preset: Option<Preset>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bubble: Option<Bubble>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub vars: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub layout: Option<Layout>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub overrides: Vec<Override>,
}

fn clean_vars(vars: &mut BTreeMap<String, String>) -> Result<(), String> {
    if vars.len() > 200 {
        return Err("máximo 200 variables".into());
    }
    for (k, v) in vars.iter_mut() {
        if v.len() > 1000 {
            return Err(format!("{k}: valor demasiado largo"));
        }
        *v = css::sanitize_var(k, v)?;
    }
    Ok(())
}

fn plain(x: &mut Option<String>, n: usize, what: &str) -> Result<(), String> {
    if let Some(v) = x {
        if v.chars().count() > n || v.chars().any(|c| c.is_control() || c == '<' || c == '>') {
            return Err(format!("{what}: texto inválido (máx. {n} caracteres, sin < >)"));
        }
    }
    Ok(())
}

/// Valida y normaliza el JSON. Devuelve el JSON re-serializado ("" si viene vacío).
pub fn validate(raw: &str) -> Result<String, String> {
    if raw.trim().is_empty() {
        return Ok(String::new());
    }
    if raw.len() > MAX_JSON {
        return Err(format!("el JSON supera {} KB", MAX_JSON / 1024));
    }
    let mut t: ThemeJson = serde_json::from_str(raw).map_err(|e| format!("JSON inválido: {e}"))?;
    plain(&mut t.name, 60, "name")?;
    plain(&mut t.author, 60, "author")?;
    plain(&mut t.schema, 100, "$schema")?;
    clean_vars(&mut t.vars)?;
    if t.overrides.len() > 50 {
        return Err("máximo 50 overrides".into());
    }
    for (i, o) in t.overrides.iter_mut().enumerate() {
        plain(&mut o.matcher.room, 64, "match.room")?;
        plain(&mut o.matcher.user, 64, "match.user")?;
        if let Some(k) = &o.matcher.kind {
            if !["group", "dm", "self"].contains(&k.as_str()) {
                return Err(format!("overrides[{i}].match.kind debe ser group, dm o self"));
            }
        }
        if o.matcher.room.is_none() && o.matcher.user.is_none() && o.matcher.kind.is_none() {
            return Err(format!("overrides[{i}]: 'match' necesita room, user o kind"));
        }
        clean_vars(&mut o.vars).map_err(|e| format!("overrides[{i}]: {e}"))?;
        o.css = css::sanitize(&o.css).map_err(|e| format!("overrides[{i}].css: {e}"))?;
    }
    serde_json::to_string_pretty(&t).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn theme_schema() {
        let ok = r##"{
          "$schema": "squadcore-theme/v1", "name": "Neón", "preset": "cyber-y2k", "bubble": "capsule",
          "vars": { "--sc-accent": "#ff00aa", "--blur-panel": "8px" },
          "layout": { "sidebarPosition": "floating", "chatDensity": "irc", "avatarShape": "hex", "showTimestamps": false, "messageAlignment": "left-all" },
          "overrides": [ { "match": { "user": "SC#AB12" }, "preset": "amber-crt" },
                         { "match": { "room": "#gaming" }, "bubble": "terminal", "css": ".msg{letter-spacing:1px}" } ]
        }"##;
        assert!(validate(ok).is_ok());
        assert!(validate(r#"{"preset":"hacker"}"#).is_err());
        assert!(validate(r#"{"layout":{"sidebarPosition":"top","evil":1}}"#).is_err());
        assert!(validate(r#"{"vars":{"--x":"url(javascript:alert(1))"}}"#).is_err());
        assert!(validate(r##"{"overrides":[{"match":{"room":"#a"},"css":"input[value^=a]{color:red}"}]}"##).is_err());
    }
}
