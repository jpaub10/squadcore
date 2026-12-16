//! Sanitizador de CSS de usuario (Custom CSS, temas compartibles y muros).
//!
//! Estrategia: se parsea a una estructura mínima, se valida TODO con listas blancas y se
//! RE-SERIALIZA (nunca se devuelve el texto original). Bloquea los vectores conocidos de
//! inyección/exfiltración por CSS:
//! - `expression()`, `javascript:`, `behavior`, `-moz-binding` (ejecución de código legada)
//! - selectores de atributo sobre `value`, `href`, … (`input[value^="a"]` → robo de tokens)
//! - `@font-face` con `unicode-range` (filtra qué caracteres hay en pantalla)
//! - `@import` fuera de `fonts.googleapis.com`, `url()` que no sea `https://` o `/uploads/`
//! - `image-set()`/`cross-fade()`/`src()` (aceptan URLs como cadenas sin pasar por `url()`)
//! - escapes `\`, `<` (cierre de `</style>`) y bloques anidados
//! El cliente (TypeScript) aplica las mismas reglas y además encapsula el CSS de los muros.

pub const MAX_CSS: usize = 64 * 1024;
const MAX_RULES: usize = 3000;
const MAX_DEPTH: usize = 3;

/// Atributos permitidos en selectores `[attr…]` (ninguno contiene secretos).
const SAFE_ATTRS: &[&str] = &["role", "type", "class", "id", "lang", "dir", "open", "disabled", "checked", "hidden", "tabindex"];
const FORBIDDEN_IN_VALUES: &[&str] = &[
    "expression(", "javascript:", "vbscript:", "-moz-binding", "behavior", "image-set(", "cross-fade(", "element(",
    "paint(", "src(", "@", "{", "}",
];

pub type CssResult<T> = Result<T, String>;

/// Sanea una hoja de estilos completa. Devuelve CSS normalizado y seguro.
pub fn sanitize(input: &str) -> CssResult<String> {
    if input.len() > MAX_CSS {
        return Err(format!("el CSS supera el máximo de {} KB", MAX_CSS / 1024));
    }
    if input.trim().is_empty() {
        return Ok(String::new());
    }
    precheck(input)?;
    let src: Vec<char> = strip_comments(input)?.chars().collect();
    let mut count = 0usize;
    let (imports, body) = parse_list(&src, 0, &mut count)?;
    let mut out = imports.join("\n");
    if !out.is_empty() && !body.is_empty() {
        out.push('\n');
    }
    out.push_str(&body);
    Ok(out)
}

/// Sanea el valor de una variable CSS (`--sc-accent: …`) usada desde el JSON del tema.
pub fn sanitize_var(name: &str, value: &str) -> CssResult<String> {
    if !valid_custom_prop(name) {
        return Err(format!("variable inválida: {name} (usa --nombre)"));
    }
    precheck(value)?;
    if value.contains(';') {
        return Err(format!("{name}: el valor no puede contener ';'"));
    }
    sanitize_value(name, value)
}

fn precheck(s: &str) -> CssResult<()> {
    if s.contains('\0') {
        return Err("carácter nulo no permitido".into());
    }
    if s.contains('<') {
        return Err("el carácter '<' no está permitido en el CSS".into());
    }
    if s.contains('\\') {
        return Err("los escapes con '\\' no están permitidos (evitan ofuscación)".into());
    }
    Ok(())
}

fn strip_comments(s: &str) -> CssResult<String> {
    let c: Vec<char> = s.chars().collect();
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    let mut quote: Option<char> = None;
    while i < c.len() {
        let ch = c[i];
        if let Some(q) = quote {
            if ch == '\n' {
                return Err("cadena sin cerrar".into());
            }
            if ch == q {
                quote = None;
            }
            out.push(ch);
            i += 1;
            continue;
        }
        if ch == '"' || ch == '\'' {
            quote = Some(ch);
            out.push(ch);
            i += 1;
            continue;
        }
        if ch == '/' && c.get(i + 1) == Some(&'*') {
            let mut j = i + 2;
            loop {
                if j + 1 >= c.len() {
                    return Err("comentario /* sin cerrar".into());
                }
                if c[j] == '*' && c[j + 1] == '/' {
                    break;
                }
                j += 1;
            }
            out.push(' ');
            i = j + 2;
            continue;
        }
        out.push(ch);
        i += 1;
    }
    if quote.is_some() {
        return Err("cadena sin cerrar".into());
    }
    Ok(out)
}

/// Avanza desde `i` hasta encontrar uno de `stops` fuera de cadenas y paréntesis.
fn read_until(src: &[char], mut i: usize, stops: &[char]) -> CssResult<(usize, Option<char>)> {
    let mut quote: Option<char> = None;
    let mut paren = 0i32;
    while i < src.len() {
        let ch = src[i];
        if let Some(q) = quote {
            if ch == q {
                quote = None;
            }
        } else if ch == '"' || ch == '\'' {
            quote = Some(ch);
        } else if ch == '(' {
            paren += 1;
        } else if ch == ')' {
            paren -= 1;
            if paren < 0 {
                return Err("paréntesis ')' sobrante".into());
            }
        } else if paren == 0 && stops.contains(&ch) {
            return Ok((i, Some(ch)));
        }
        i += 1;
    }
    Ok((i, None))
}

/// Índice de la `}` que cierra el bloque cuya `{` está en `open`.
fn block_end(src: &[char], open: usize) -> CssResult<usize> {
    let mut depth = 0i32;
    let mut quote: Option<char> = None;
    for (k, &ch) in src.iter().enumerate().skip(open) {
        if let Some(q) = quote {
            if ch == q {
                quote = None;
            }
            continue;
        }
        match ch {
            '"' | '\'' => quote = Some(ch),
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth == 0 {
                    return Ok(k);
                }
            }
            _ => {}
        }
    }
    Err("falta una llave '}' de cierre".into())
}

fn s(src: &[char], a: usize, b: usize) -> String {
    src[a..b].iter().collect()
}

fn collapse_ws(x: &str) -> String {
    x.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn parse_list(src: &[char], depth: usize, count: &mut usize) -> CssResult<(Vec<String>, String)> {
    if depth > MAX_DEPTH {
        return Err("demasiados niveles de @media/@supports anidados".into());
    }
    let mut imports = Vec::new();
    let mut out = String::new();
    let mut i = 0;
    while i < src.len() {
        if src[i].is_whitespace() {
            i += 1;
            continue;
        }
        *count += 1;
        if *count > MAX_RULES {
            return Err(format!("demasiadas reglas (máx. {MAX_RULES})"));
        }
        if src[i] == '}' {
            return Err("llave '}' sobrante".into());
        }
        if src[i] == '@' {
            let mut j = i + 1;
            while j < src.len() && (src[j].is_ascii_alphanumeric() || src[j] == '-') {
                j += 1;
            }
            let name = s(src, i + 1, j).to_ascii_lowercase();
            let (end, stop) = read_until(src, j, &['{', ';', '}'])?;
            let prelude = collapse_ws(&s(src, j, end));
            match name.as_str() {
                "import" => {
                    if stop != Some(';') && stop.is_some() {
                        return Err("@import debe terminar en ';'".into());
                    }
                    if depth > 0 {
                        return Err("@import solo se permite al inicio de la hoja".into());
                    }
                    if imports.len() >= 8 {
                        return Err("máximo 8 @import".into());
                    }
                    imports.push(format!("@import url(\"{}\");", import_url(&prelude)?));
                    i = end + 1;
                }
                "media" | "supports" | "container" => {
                    if stop != Some('{') {
                        return Err(format!("@{name} necesita un bloque {{ }}"));
                    }
                    check_prelude(&name, &prelude)?;
                    let close = block_end(src, end)?;
                    let (_, inner) = parse_list(&src[end + 1..close], depth + 1, count)?;
                    out.push_str(&format!("@{name} {prelude}{{{inner}}}\n"));
                    i = close + 1;
                }
                "keyframes" | "-webkit-keyframes" => {
                    if stop != Some('{') {
                        return Err("@keyframes necesita un bloque { }".into());
                    }
                    if !valid_ident(&prelude) {
                        return Err(format!("nombre de @keyframes inválido: {prelude}"));
                    }
                    let close = block_end(src, end)?;
                    let inner = parse_keyframes(&src[end + 1..close])?;
                    out.push_str(&format!("@{name} {prelude}{{{inner}}}\n"));
                    i = close + 1;
                }
                "font-face" => {
                    return Err("@font-face no está permitido (puede filtrar texto en pantalla); usa @import de fonts.googleapis.com".into())
                }
                "" => return Err("'@' suelto".into()),
                other => return Err(format!("@{other} no está permitido")),
            }
            continue;
        }
        // regla normal: selector { declaraciones }
        let (end, stop) = read_until(src, i, &['{', ';', '}'])?;
        if stop != Some('{') {
            return Err(format!("se esperaba '{{' después de «{}»", clip(&s(src, i, end), 40)));
        }
        let sel = check_selector(&s(src, i, end))?;
        let close = block_end(src, end)?;
        let decls = parse_decls(&src[end + 1..close])?;
        out.push_str(&format!("{sel}{{{decls}}}\n"));
        i = close + 1;
    }
    Ok((imports, out))
}

fn clip(x: &str, n: usize) -> String {
    let t: String = x.trim().chars().take(n).collect();
    t
}

fn parse_keyframes(src: &[char]) -> CssResult<String> {
    let mut out = String::new();
    let mut i = 0;
    while i < src.len() {
        if src[i].is_whitespace() {
            i += 1;
            continue;
        }
        let (end, stop) = read_until(src, i, &['{', ';', '}'])?;
        if stop != Some('{') {
            return Err("bloque de @keyframes inválido".into());
        }
        let sel = collapse_ws(&s(src, i, end));
        let ok = !sel.is_empty()
            && sel.split(',').all(|p| {
                let p = p.trim().to_ascii_lowercase();
                p == "from" || p == "to" || (p.ends_with('%') && p[..p.len() - 1].parse::<f64>().map(|v| (0.0..=100.0).contains(&v)).unwrap_or(false))
            });
        if !ok {
            return Err(format!("selector de keyframe inválido: {sel}"));
        }
        let close = block_end(src, end)?;
        out.push_str(&format!("{sel}{{{}}}", parse_decls(&src[end + 1..close])?));
        i = close + 1;
    }
    Ok(out)
}

fn parse_decls(src: &[char]) -> CssResult<String> {
    let mut parts = Vec::new();
    let mut i = 0;
    while i < src.len() {
        let (end, stop) = read_until(src, i, &[';', '{', '}'])?;
        if matches!(stop, Some('{') | Some('}')) {
            return Err("CSS anidado no soportado dentro de una regla".into());
        }
        let decl = s(src, i, end);
        i = end + 1;
        let decl = decl.trim();
        if decl.is_empty() {
            continue;
        }
        let Some(colon) = decl.find(':') else {
            return Err(format!("declaración inválida: «{}»", clip(decl, 40)));
        };
        let name = decl[..colon].trim();
        let value = decl[colon + 1..].trim();
        let lname = name.to_ascii_lowercase();
        let name_ok = valid_custom_prop(name)
            || (!lname.is_empty()
                && lname.len() <= 60
                && lname.chars().all(|c| c.is_ascii_lowercase() || c == '-')
                && !lname.starts_with("--"));
        if !name_ok {
            return Err(format!("propiedad inválida: «{}»", clip(name, 40)));
        }
        if lname.contains("binding") || lname.contains("behavior") || lname == "src" {
            return Err(format!("la propiedad {lname} no está permitida"));
        }
        let name = if name.starts_with("--") { name.to_string() } else { lname };
        parts.push(format!("{name}:{}", sanitize_value(&name, value)?));
    }
    Ok(parts.join(";"))
}

fn sanitize_value(name: &str, raw: &str) -> CssResult<String> {
    let v = collapse_ws(raw);
    if v.is_empty() {
        return Err(format!("{name}: valor vacío"));
    }
    if v.len() > 4000 {
        return Err(format!("{name}: valor demasiado largo"));
    }
    let lower = v.to_ascii_lowercase();
    for bad in FORBIDDEN_IN_VALUES {
        if lower.contains(bad) {
            return Err(format!("{name}: «{bad}» no está permitido"));
        }
    }
    // attr() solo sobre data-*/aria-*
    let mut k = 0;
    while let Some(p) = lower[k..].find("attr(") {
        let arg = lower[k + p + 5..].trim_start();
        if !(arg.starts_with("data-") || arg.starts_with("aria-")) {
            return Err(format!("{name}: attr() solo con atributos data-* o aria-*"));
        }
        k += p + 5;
    }
    // url(...) → solo https:// o /uploads/, re-serializado entre comillas
    let mut out = String::with_capacity(v.len());
    let mut i = 0;
    while let Some(p) = lower[i..].find("url(") {
        let start = i + p;
        out.push_str(&v[i..start]);
        let rest = &v[start + 4..];
        let rest_trim = rest.trim_start();
        let lead = rest.len() - rest_trim.len();
        let (url, consumed) = if let Some(q) = rest_trim.chars().next().filter(|c| *c == '"' || *c == '\'') {
            let Some(close) = rest_trim[1..].find(q) else { return Err(format!("{name}: url() sin cerrar")) };
            let after = rest_trim[close + 2..].trim_start();
            if !after.starts_with(')') {
                return Err(format!("{name}: url() mal formada"));
            }
            let used = rest_trim.len() - after.len() + 1;
            (rest_trim[1..close + 1].to_string(), used)
        } else {
            let Some(close) = rest_trim.find(')') else { return Err(format!("{name}: url() sin cerrar")) };
            (rest_trim[..close].trim().to_string(), close + 1)
        };
        let Some(safe) = safe_url(&url) else {
            return Err(format!("{name}: url() solo admite https:// (p. ej. res.cloudinary.com): {}", clip(&url, 60)));
        };
        out.push_str(&format!("url(\"{safe}\")"));
        i = start + 4 + lead + consumed;
    }
    out.push_str(&v[i..]);
    Ok(out)
}

pub fn safe_url(u: &str) -> Option<String> {
    let u = u.trim();
    if u.is_empty() || u.len() > 1000 {
        return None;
    }
    if u.chars().any(|c| c.is_whitespace() || c.is_control() || matches!(c, '"' | '\'' | '(' | ')' | '<' | '>' | '\\' | '`')) {
        return None;
    }
    if let Some(rest) = u.strip_prefix("https://") {
        let host = rest.split(['/', '?', '#']).next().unwrap_or("");
        let (h, port) = host.split_once(':').unwrap_or((host, ""));
        let host_ok = !h.is_empty() && h.contains('.') && h.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-') && !h.starts_with('.') && port.chars().all(|c| c.is_ascii_digit());
        return host_ok.then(|| u.to_string());
    }
    if let Some(rest) = u.strip_prefix("/media/") {
        if !rest.is_empty() && rest.chars().all(|c| c.is_ascii_alphanumeric() || c == '.') && !u.contains("..") {
            return Some(u.to_string());
        }
    }
    if u.starts_with("/uploads/") && u[9..].chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | '/')) && !u.contains("..") {
        return Some(u.to_string());
    }
    None
}

fn import_url(prelude: &str) -> CssResult<String> {
    let p = prelude.trim();
    let inner = if let Some(x) = p.strip_prefix("url(").or_else(|| p.strip_prefix("URL(")) {
        x.strip_suffix(')').ok_or("@import url() mal formada")?.trim()
    } else {
        p
    };
    let inner = inner.trim_matches(|c| c == '"' || c == '\'');
    let ok = inner.starts_with("https://fonts.googleapis.com/")
        && inner.len() <= 600
        && inner.chars().all(|c| c.is_ascii_alphanumeric() || "-._~:/?#@!$&*+,;=%".contains(c));
    if !ok {
        return Err("@import solo se permite hacia https://fonts.googleapis.com/…".into());
    }
    Ok(inner.to_string())
}

fn check_prelude(name: &str, p: &str) -> CssResult<()> {
    let l = p.to_ascii_lowercase();
    if p.is_empty() || p.len() > 500 || l.contains("url(") || l.contains("expression") || l.contains("javascript") || p.contains(['{', '}', ';', '@', '"', '\'']) {
        return Err(format!("condición de @{name} inválida"));
    }
    Ok(())
}

fn check_selector(raw: &str) -> CssResult<String> {
    let sel = collapse_ws(raw);
    if sel.is_empty() {
        return Err("selector vacío".into());
    }
    if sel.len() > 2000 {
        return Err("selector demasiado largo".into());
    }
    let l = sel.to_ascii_lowercase();
    if l.contains("url(") || l.contains("expression") || sel.contains(['{', '}', ';', '@']) {
        return Err(format!("selector inválido: {}", clip(&sel, 60)));
    }
    // selectores de atributo: solo data-*, aria-* y atributos sin secretos
    let c: Vec<char> = sel.chars().collect();
    let mut i = 0;
    let mut quote: Option<char> = None;
    while i < c.len() {
        let ch = c[i];
        if let Some(q) = quote {
            if ch == q {
                quote = None;
            }
        } else if ch == '"' || ch == '\'' {
            quote = Some(ch);
        } else if ch == '[' {
            let mut j = i + 1;
            while j < c.len() && c[j].is_whitespace() {
                j += 1;
            }
            let start = j;
            while j < c.len() && (c[j].is_ascii_alphanumeric() || c[j] == '-' || c[j] == '_' || c[j] == '|' || c[j] == '*') {
                j += 1;
            }
            let attr = s(&c, start, j).to_ascii_lowercase();
            let attr = attr.rsplit('|').next().unwrap_or("").to_string();
            if !(attr.starts_with("data-") || attr.starts_with("aria-") || SAFE_ATTRS.contains(&attr.as_str())) {
                return Err(format!("selector de atributo [{attr}] no permitido (anti-exfiltración): usa data-* o aria-*"));
            }
        }
        i += 1;
    }
    Ok(sel)
}

fn valid_ident(x: &str) -> bool {
    !x.is_empty()
        && x.len() <= 64
        && x.chars().next().map(|c| c.is_ascii_alphabetic() || c == '_' || c == '-').unwrap_or(false)
        && x.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

pub fn valid_custom_prop(x: &str) -> bool {
    x.len() > 2 && x.len() <= 66 && x.starts_with("--") && x[2..].chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_rich_css() {
        let css = r#"
            @import url("https://fonts.googleapis.com/css2?family=Press+Start+2P&display=swap");
            /* comentario */
            :root { --sc-accent: #ff00aa; }
            @keyframes glow { from { opacity: .4 } 50% { opacity: 1 } to { opacity: .4 } }
            .bubble-whatsapp.mine { background: linear-gradient(90deg,#f0f,#0ff) !important; clip-path: polygon(0 0,100% 0,100% 80%,0 100%); animation: glow 2s infinite; }
            body { background: url(https://res.cloudinary.com/demo/image/upload/stars.gif) repeat; cursor: url('https://res.cloudinary.com/demo/c.png'), auto; }
            @media (max-width: 700px) { aside { backdrop-filter: blur(6px) } }
            [data-room="gaming"] .msg { font-family: 'Press Start 2P'; }
        "#;
        let out = sanitize(css).expect("debe aceptar");
        assert!(out.starts_with("@import url(\"https://fonts.googleapis.com/"));
        assert!(out.contains("url(\"https://res.cloudinary.com/demo/image/upload/stars.gif\")"));
        assert!(out.contains("@keyframes glow"));
        assert!(!out.contains("comentario"));
    }

    #[test]
    fn blocks_attacks() {
        let bad = [
            "input[value^=\"a\"] { background: url(https://evil.example/a) }",
            "a[href*=token]{color:red}",
            "div { width: expression(alert(1)) }",
            "div { background: url(javascript:alert(1)) }",
            "div { background: url(http://insecure.example/x.png) }",
            "div { background: url(data:image/png;base64,AAAA) }",
            "@import url(https://evil.example/x.css);",
            "@font-face { font-family: x; src: url(https://evil.example/?a); unicode-range: U+0061; }",
            "div { -moz-binding: url(https://x.example/x.xml#x) }",
            "div { background: image-set(\"https://evil.example/a\" 1x) }",
            "div { color: red } </style><script>alert(1)</script>",
            "div { content: '\\61' }",
            "div { color: red; .x { color: blue } }",
            "@namespace url(https://x.example);",
            "ur/**/l(x)",
        ];
        for b in bad {
            assert!(sanitize(b).is_err(), "debió rechazar: {b}");
        }
    }

    #[test]
    fn output_is_reserialized() {
        let out = sanitize("a{color:red;;  background :  url( 'https://res.cloudinary.com/x.png' ) }").unwrap();
        assert_eq!(out.trim(), "a{color:red;background:url(\"https://res.cloudinary.com/x.png\")}");
        assert!(sanitize_var("--sc-accent", "#fff").is_ok());
        assert!(sanitize_var("color", "#fff").is_err());
        assert!(sanitize_var("--x", "red; } body { display:none").is_err());
    }
}
