# SquadCore

Chat privado multiplataforma (WhatsApp × Discord) para un grupo cerrado. 100% en planes gratuitos.

> 📜 **¿Qué hay de nuevo?** Lee el [registro de cambios (CHANGELOG.md)](CHANGELOG.md) — explicado sin
> tecnicismos, versión por versión. También aparece dentro de la app (Descargas → Novedades) y en las
> notas de cada [versión publicada](https://github.com/jpaub10/squadcore/releases).
>
> 📲 **Descargar:** [última versión](https://github.com/jpaub10/squadcore/releases/latest) · las apps se
> actualizan solas (en Android basta con activar una vez la casilla "Permitir de esta fuente").

| Capa | Tecnología |
|---|---|
| Backend | Rust · Axum 0.8 · Tokio · WebSockets nativos |
| Datos | Firebase Firestore (Spark) vía REST + Service Account, caché en memoria (DashMap + moka) |
| Multimedia | Cloudinary Free (subida firmada desde el backend, validación de magic bytes con `infer`) |
| Push | Web Push propio en Rust puro (RFC 8291 + VAPID RFC 8292, llaves autogeneradas) |
| Cliente | React 19 · TypeScript · Vite 8 · Tailwind 4 · PWA (`vite-plugin-pwa`) |
| Nativo | Tauri v2 (Windows/macOS/Linux/Android/iOS) |

## Estructura
```
server/        API Axum (src/routes/*, ws.rs, store/, clone_ai.rs, worker.rs, push.rs)
client/        React + PWA (src/components/*, src/lib/*, src/sw.ts)
client/src-tauri/  App nativa Tauri v2
scripts/smoke.mjs  Pruebas de humo end-to-end
firestore.rules    Reglas: acceso directo denegado (todo pasa por el backend)
Dockerfile · render.yaml   Despliegue gratuito
```

## Desarrollo local
```bash
cp .env.example .env            # y rellena
cd client && npm install && npm run build
cd ../server && cargo run       # http://localhost:8080 (sirve API + PWA)
# frontend con recarga en caliente: cd client && npm run dev  → http://localhost:5173
```
Sin credenciales de Firebase/Cloudinary el servidor usa almacenamiento local en `server/data/` (solo desarrollo).

## Comandos del servidor
```bash
cargo run -- check            # verifica Firestore + Cloudinary
cargo run -- deploy-rules     # publica ../firestore.rules con la Rules API
cargo run -- gen-secret       # genera un JWT_SECRET
cargo test                    # tests unitarios (XSS, magic bytes, Web Push, DND, clon)
node scripts/smoke.mjs http://localhost:8080   # pruebas de humo E2E (crea y borra un usuario temporal)
```

## Apps nativas (Tauri v2)
```bash
cd client
npm run tauri dev             # escritorio
npm run tauri build           # instalador .msi/.exe (Windows) · .dmg (macOS) · .AppImage/.deb (Linux)
npm run tauri android init && npm run tauri android build   # requiere Android Studio + SDK/NDK
npm run tauri ios init && npm run tauri ios build           # requiere macOS + Xcode
```
En la app nativa, la pantalla de login pide la URL del servidor (p. ej. `https://squadcore.onrender.com`).

## Despliegue gratuito (Render + GitHub)
1. Render → **New → Blueprint** → elige este repo (usa `render.yaml`, plan free, Docker).
2. Rellena las variables (`FIREBASE_SERVICE_ACCOUNT_JSON` = el JSON en una línea, `GITHUB_REPO` = `usuario/repo`).
   `PUBLIC_URL` es opcional: se toma de `RENDER_EXTERNAL_URL`.
3. En GitHub → Settings → Secrets → Actions:
   - `APP_URL` = `https://<servicio>.onrender.com` (keep-alive + URL incrustada en las apps nativas)
   - `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEY_PASSWORD`, `ANDROID_KEY_ALIAS` (firma estable del APK)

### Workflows
- `keep-alive.yml`: ping a `/api/health` cada 12 min para que Render free no se duerma.
- `release-multiplatform.yml`: al empujar un tag `v*` (o a mano) compila y publica en **GitHub Releases**:
  Windows (`.exe`/`.msi`), Linux (`.AppImage`/`.deb`), macOS universal (`.dmg`) y `SquadCore-Android.apk` firmado.
  ```bash
  git tag v1.0.1 && git push origin v1.0.1
  ```
Dentro de la app, **📲 Apps** muestra los instaladores del último Release e instrucciones de PWA para iPhone.

> Repo **público** recomendado: Actions es ilimitado y gratis. En repo privado (2.000 min/mes) el keep-alive
> por sí solo consumiría ~3.600 min/mes y los runners de macOS cuentan ×10.

## Seguridad
Argon2id · JWT en cookie `HttpOnly; Secure; SameSite=Strict` (+ Bearer para Tauri) con revocación en DB ·
extractores `AuthUser`/`AdminUser` y comprobación de propiedad en cada ruta · `ammonia` + `DOMPurify` ·
rate limiting `tower_governor` (login/invitaciones/subidas/general) · CSP, HSTS, `X-Robots-Tag: noindex` y `robots.txt` · CORS estricto (dominio oficial + Tauri) ·
`firestore.rules` cerradas · tokens de invitación de 256 bits, un solo uso, con expiración y guardados como hash.

## 🔒 Cifrado de extremo a extremo (v1.1)

- **Identidad por usuario** generada en el dispositivo: X25519 (acuerdo de llaves) + Ed25519 (firmas). La llave privada solo sale del dispositivo dentro de la **bóveda** cifrada con tu contraseña (PBKDF2-SHA256 600k + AES-256-GCM), para usar varios dispositivos.
- **La contraseña nunca llega al servidor**: el cliente envía `PBKDF2(contraseña, handle)` y el servidor guarda Argon2id de eso. Cuentas antiguas se migran solas en su primer login.
- **Cada chat** (sala, DM, Yo a Yo) tiene una llave AES-256 por *época*, envuelta para cada miembro (ECIES X25519 + HKDF + AES-GCM, firmada con Ed25519). Al suspender/eliminar/restablecer a alguien, la sala **rota** de época.
- **Cada mensaje**: AES-256-GCM con nonce aleatorio, AAD = sala|autor|id|época (anti-replay) y firma Ed25519 del autor → insignia **🔒 E2EE Verificado**. Adjuntos y recordatorios también van cifrados; el Auto-Clon IA corre en tu dispositivo.
- TOFU: si la llave de un amigo cambia, el chat muestra un aviso para comparar huellas antes de compartirle llaves.
- Metadatos visibles para el servidor: quién habla con quién, cuándo, reacciones y la hora de los recordatorios.

## ⚡ Código Libre (CSS & JSON)

Ajustes → *Abrir el estudio* (o `Ctrl+K` → “Código Libre”). CSS ilimitado (saneado en cliente y servidor: sin `expression()`, `javascript:`, `@font-face`, `@import` ajeno a Google Fonts, `url()` no-https ni selectores de exfiltración) + `squadcore-theme.json` con `vars`, `layout` (`sidebarPosition`, `chatDensity`, `avatarShape`, `showTimestamps`, `messageAlignment`) y `overrides` por sala/amigo. Exporta/importa `.squadtheme.json`. El CSS de los muros queda encapsulado en `#profile-wall-<id>`. **Modo seguro**: `?safe` en la URL o `Ctrl+Shift+⌫`.

Pruebas: `cd server && cargo test` · `node scripts/smoke.mjs <url>` (58 comprobaciones) · `client/tests/crypto.test.ts` (35 comprobaciones de cripto y sanitizador).
