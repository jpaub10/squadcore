//! Saneamiento XSS con ammonia. Todo texto de usuario se escapa primero y luego
//! se aplica un "markdown-lite" seguro; ammonia actúa como segunda barrera.
use once_cell::sync::Lazy;
use regex::Regex;
use std::collections::HashSet;

static AMMONIA: Lazy<ammonia::Builder<'static>> = Lazy::new(|| {
    let mut b = ammonia::Builder::empty();
    b.add_tags(["b", "strong", "i", "em", "u", "s", "code", "br", "a", "span"])
        .add_tag_attributes("a", ["href"])
        .add_tag_attributes("span", ["class"])
        .url_schemes(HashSet::from(["http", "https"]))
        .link_rel(Some("noopener noreferrer nofollow"))
        .set_tag_attribute_value("a", "target", "_blank");
    b
});

static RE_BOLD: Lazy<Regex> = Lazy::new(|| Regex::new(r"\*\*([^*\n]+)\*\*").unwrap());
static RE_ITAL: Lazy<Regex> = Lazy::new(|| Regex::new(r"(^|[\s(])_([^_\n]+)_").unwrap());
static RE_STRIKE: Lazy<Regex> = Lazy::new(|| Regex::new(r"~~([^~\n]+)~~").unwrap());
static RE_CODE: Lazy<Regex> = Lazy::new(|| Regex::new(r"`([^`\n]+)`").unwrap());
static RE_URL: Lazy<Regex> = Lazy::new(|| Regex::new(r#"(^|\s)(https?://[^\s<>"']{2,300})"#).unwrap());
static RE_MENTION: Lazy<Regex> = Lazy::new(|| Regex::new(r"(^|\s)@([A-Za-z0-9_.]{3,20})").unwrap());

pub fn escape(s: &str) -> String {
    let mut o = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => o.push_str("&amp;"),
            '<' => o.push_str("&lt;"),
            '>' => o.push_str("&gt;"),
            '"' => o.push_str("&quot;"),
            '\'' => o.push_str("&#39;"),
            _ => o.push(c),
        }
    }
    o
}

/// Texto plano de usuario -> HTML seguro con formato básico.
pub fn rich(input: &str, max_chars: usize) -> String {
    let clipped: String = input.chars().take(max_chars).collect();
    let mut s = escape(clipped.trim());
    s = RE_CODE.replace_all(&s, "<code>$1</code>").into_owned();
    s = RE_BOLD.replace_all(&s, "<b>$1</b>").into_owned();
    s = RE_STRIKE.replace_all(&s, "<s>$1</s>").into_owned();
    s = RE_ITAL.replace_all(&s, "$1<i>$2</i>").into_owned();
    s = RE_URL.replace_all(&s, "$1<a href=\"$2\">$2</a>").into_owned();
    s = RE_MENTION.replace_all(&s, "$1<span class=\"mention\">@$2</span>").into_owned();
    s = s.replace('\n', "<br>");
    AMMONIA.clean(&s).to_string()
}

/// Solo texto, sin etiquetas.
pub fn plain(input: &str, max_chars: usize) -> String {
    let clipped: String = input.chars().take(max_chars).collect();
    ammonia::Builder::empty().clean(&clipped).to_string()
}

/// Quita HTML de un mensaje ya saneado (para previews, búsqueda y el clon).
pub fn strip_tags(html: &str) -> String {
    static RE_TAG: Lazy<Regex> = Lazy::new(|| Regex::new(r"<[^>]*>").unwrap());
    let s = html.replace("<br>", " ");
    RE_TAG
        .replace_all(&s, "")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&amp;", "&")
}

/// URL http(s) válida o cadena vacía (fondos, GIFs, imágenes del muro).
pub fn safe_url(u: &str) -> String {
    let u = u.trim();
    if u.len() > 1000 || u.chars().any(|c| c.is_whitespace() || matches!(c, '"' | '\'' | '<' | '>' | '(' | ')' | '\\')) {
        return String::new();
    }
    if u.starts_with("https://") || u.starts_with("http://") || u.starts_with("/uploads/") || u.starts_with("/media/") {
        u.to_string()
    } else {
        String::new()
    }
}

/// Valores CSS acotados (colores/degradados) para evitar inyección en estilos.
pub fn safe_css(v: &str) -> String {
    let v = v.trim();
    if v.len() <= 300 && v.chars().all(|c| c.is_ascii_alphanumeric() || " #%,.()-".contains(c)) {
        v.to_string()
    } else {
        String::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn xss_blocked() {
        let out = rich("<script>alert(1)</script> **hola** <img src=x onerror=alert(1)>", 1000);
        assert!(!out.contains("<script"));
        assert!(!out.contains("<img"));
        assert!(out.contains("<b>hola</b>"));
        let l = rich("mira https://example.com/a?b=1 y javascript:alert(1)", 1000);
        assert!(l.contains("href=\"https://example.com/a?b=1\""));
        assert!(!l.contains("href=\"javascript"));
    }
    #[test]
    fn urls() {
        assert_eq!(safe_url("javascript:alert(1)"), "");
        assert_eq!(safe_url("https://x.com/a.gif"), "https://x.com/a.gif");
        assert_eq!(safe_css("linear-gradient(90deg, #ff0 0%, #f0f 100%)"), "linear-gradient(90deg, #ff0 0%, #f0f 100%)");
        assert_eq!(safe_css("url(javascript:x)"), "");
    }
}
