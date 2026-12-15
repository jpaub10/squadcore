import { generateKeyPairSync, pbkdf2Sync, randomBytes, sign as cSign } from "node:crypto";
// Pruebas de humo end-to-end de SquadCore.
// Uso: node scripts/smoke.mjs [baseUrl]    (lee ADMIN_USERNAME/ADMIN_PASSWORD de .env)
// Crea un usuario temporal, prueba el flujo completo y lo elimina al final.
import { readFileSync } from "node:fs";

const BASE = (process.argv[2] || "http://localhost:8080").replace(/\/$/, "");
const env = Object.fromEntries(
  (() => {
    try {
      return readFileSync(new URL("../.env", import.meta.url), "utf8")
        .split(/\r?\n/)
        .filter((l) => /^[A-Z_]+=/.test(l))
        .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim().replace(/^(['"])(.*)\1$/, "$2")]);
    } catch {
      return [];
    }
  })(),
);
const ADMIN_USER = process.env.ADMIN_USERNAME || env.ADMIN_USERNAME;
const ADMIN_PASS = process.env.ADMIN_PASSWORD || env.ADMIN_PASSWORD;

let passed = 0;
let failed = 0;
const ok = (name, cond, extra = "") => {
  if (cond) {
    passed++;
    console.log(`  ✅ ${name}`);
  } else {
    failed++;
    console.log(`  ❌ ${name} ${extra}`);
  }
};

async function call(path, { token, method, body, form, attempt } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(BASE + path, {
    method: method || (body !== undefined || form ? "POST" : "GET"),
    headers,
    body: form || (body !== undefined ? JSON.stringify(body) : undefined),
  });
  // el limitador anti-fuerza-bruta de /api/auth es intencionado: se respeta su Retry-After
  if (res.status === 429 && (attempt || 0) < 4) {
    const wait = Math.min(15, Number(res.headers.get("retry-after")) || 6);
    await new Promise((r) => setTimeout(r, wait * 1000 + 200));
    return call(path, { token, method, body, form, attempt: (attempt || 0) + 1 });
  }
  let data = null;
  try {
    data = await res.json();
  } catch {}
  return { status: res.status, data, headers: res.headers };
}

function openWs(token) {
  return new Promise((resolve, reject) => {
    const url = BASE.replace(/^http/, "ws") + "/ws?token=" + encodeURIComponent(token);
    const ws = new WebSocket(url);
    const events = [];
    const waiters = [];
    ws.onmessage = (e) => {
      const ev = JSON.parse(e.data);
      events.push(ev);
      for (const w of [...waiters]) if (w.pred(ev)) (waiters.splice(waiters.indexOf(w), 1), w.res(ev));
    };
    ws.onerror = (e) => reject(e);
    ws.onopen = () =>
      resolve({
        ws,
        events,
        closed: new Promise((r) => ws.addEventListener("close", () => r(true))),
        wait: (pred, ms = 5000) =>
          new Promise((res, rej) => {
            const hit = events.find(pred);
            if (hit) return res(hit);
            waiters.push({ pred, res });
            setTimeout(() => rej(new Error("timeout esperando evento WS")), ms);
          }),
      });
  });
}

let cleanup = null; // borra el usuario temporal aunque una prueba falle a mitad
// pre-hash de contraseña idéntico al del cliente (el servidor nunca ve la contraseña)
const authOf = (pw, handle) => pbkdf2Sync(pw, "squadcore-auth-v1:" + handle.trim().toLowerCase(), 210000, 32, "sha256").toString("base64url");
const rb = (n) => randomBytes(n).toString("base64url");
// identidad Ed25519 real del usuario temporal: el servidor ahora verifica las firmas
const edKeys = () => {
  const k = generateKeyPairSync("ed25519");
  return { priv: k.privateKey, pub: k.publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("base64url") };
};
const ID = edKeys();
const ID2 = edKeys();
const edSign = (msg, k = ID) => cSign(null, Buffer.from(msg), k.priv).toString("base64url");
const fakeEnc = (e = 1, sig = null) => ({ v: 1, e, n: rb(12), c: rb(80), s: sig ?? rb(64) });
const msgEnc = (room, author, id, e = 1, k = ID) => {
  const x = fakeEnc(e);
  x.s = edSign(`sc-msg-v1|${room}|${author}|${id}|${e}|${x.n}|${x.c}`, k);
  return x;
};
const remEnc = (room, owner, e = 1) => {
  const x = fakeEnc(e);
  x.s = edSign(`sc-rem-v1|${room}|${owner}|${e}|${x.n}|${x.c}`);
  return x;
};
const fakeWrap = (by, room = "", epoch = 0, to = by, k = ID) => {
  const w = { by, epk: rb(32), n: rb(12), c: rb(48) };
  return { ...w, s: room ? edSign(`sc-wrap-v1|${room}|${epoch}|${to}|${w.epk}|${w.n}|${w.c}`, k) : rb(64) };
};
const fakeVault = () => ({ v: 1, kdf: "pbkdf2-sha256", iter: 600000, salt: rb(16), n: rb(12), c: rb(120) });

const GIF = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");

async function main() {
  console.log(`\n🔥 Smoke tests contra ${BASE}\n`);
  if (!ADMIN_USER || !ADMIN_PASS) throw new Error("Faltan ADMIN_USERNAME/ADMIN_PASSWORD");

  const h = await call("/api/health");
  ok(`health (${h.data?.backend})`, h.status === 200 && h.data?.ok);
  ok("cabecera CSP presente", !!h.headers.get("content-security-policy"));

  const bad = await call("/api/auth/login", { body: { username: ADMIN_USER, auth: authOf("incorrecta-123", ADMIN_USER) } });
  ok("login con contraseña errónea rechazado", bad.status === 403);

  let login = await call("/api/auth/login", { body: { username: ADMIN_USER, auth: authOf(ADMIN_PASS, ADMIN_USER) } });
  if (login.status === 409) login = await call("/api/auth/login", { body: { username: ADMIN_USER, auth: authOf(ADMIN_PASS, ADMIN_USER), password: ADMIN_PASS } });
  ok("login sin enviar la contraseña (PBKDF2 en cliente)", login.status === 200);
  ok("contraseña en claro ya no se acepta como credencial", (await call("/api/auth/login", { body: { username: ADMIN_USER, password: ADMIN_PASS } })).status !== 200);
  ok("login ADMIN", login.status === 200 && login.data?.role === "admin", JSON.stringify(login.data));
  ok("cookie HttpOnly+SameSite=Strict", /HttpOnly/.test(login.headers.get("set-cookie") || "") && /SameSite=Strict/.test(login.headers.get("set-cookie") || ""));
  const admin = login.data.token;
  const adminId = login.data.user.id;

  ok("sin token → 401", (await call("/api/rooms")).status === 401);
  ok("ruta pública de registro inexistente", [404, 405].includes((await call("/api/auth/register", { body: {} })).status));

  const tag = Date.now().toString(36).slice(-5);
  const created = await call("/api/admin/users", { token: admin, body: { display_name: `Smoke ${tag}`, note: "temporal" } });
  ok("admin crea pre-cuenta + invitación", created.status === 200 && created.data?.invite?.url);
  const invToken = created.data.invite.url.split("/invite/")[1];
  const userId = created.data.user.id;
  cleanup = () => call(`/api/admin/users/${userId}`, { token: admin, method: "DELETE" });
  ok("token de invitación criptográfico (≥43 chars)", invToken.length >= 43);

  const info = await call(`/api/invites/${invToken}`);
  ok("invitación válida", info.status === 200);

  const pass = "Sm0ke-" + Math.random().toString(36).slice(2);
  const acc = await call(`/api/invites/${invToken}/accept`, { body: { handle: `smoke_${tag}`, auth: authOf(pass, `smoke_${tag}`), display_name: `Smoke ${tag}` } });
  ok("amigo acepta invitación y define handle/contraseña", acc.status === 200 && acc.data?.user?.friend_code?.startsWith("SC#"), `HTTP ${acc.status} ${JSON.stringify(acc.data)}`);
  const user = acc.data.token;
  const reuse = await call(`/api/invites/${invToken}/accept`, { body: { handle: `smoke2_${tag}`, auth: authOf(pass, `smoke2_${tag}`) } });
  ok("token de invitación es de un solo uso", reuse.status === 403 || reuse.status === 404, `${reuse.status} ${JSON.stringify(reuse.data)}`);

  const non = await call("/api/admin/users", { token: user });
  ok("miembro no accede a /api/admin (403)", non.status === 403);

  const ws = await openWs(user);
  const hello = await ws.wait((e) => e.type === "hello");
  ok("WebSocket conectado (hello)", !!hello);
  const adminWs = await openWs(admin);
  await adminWs.wait((e) => e.type === "hello");
  await adminWs.wait((e) => e.type === "presence" || true, 500).catch(() => {});

  const dm = await call("/api/rooms/dm", { token: admin, body: { user_id: userId } });
  ok("admin abre DM con el amigo", dm.status === 200 && dm.data.kind === "dm");
  const xss = `<script>alert(1)</script><img src=x onerror=alert(1)> **hola** smoke ${tag}`;
  const sent = await call(`/api/rooms/${dm.data.id}/messages`, { token: admin, body: { text: xss } });
  ok("envío de mensaje", sent.status === 200);
  const evil = /<script|<img|<[^>]*\son\w+\s*=/i;
  ok("XSS saneado por ammonia (etiquetas escapadas)", !evil.test(sent.data.text) && sent.data.text.includes("<b>hola</b>"), sent.data.text);
  const got = await ws.wait((e) => e.type === "message.new" && e.message.id === sent.data.id).catch(() => null);
  ok("mensaje recibido en tiempo real por WebSocket", !!got);

  // typing
  adminWs.ws.send(JSON.stringify({ type: "typing", room: dm.data.id, active: true }));
  ok("evento 'escribiendo…' por WS", !!(await ws.wait((e) => e.type === "typing" && e.room === dm.data.id).catch(() => null)));

  const react = await call(`/api/rooms/${dm.data.id}/messages/${sent.data.id}/react`, { token: user, body: { emoji: "🔥" } });
  ok("reacción con emoji", react.status === 200 && react.data.reactions["🔥"]?.length === 1);
  const read = await call(`/api/rooms/${dm.data.id}/read`, { token: user, method: "POST" });
  ok("doble check (read receipt)", read.status === 200 && read.data.seq >= 1);

  const self = await call("/api/rooms/self", { token: user, body: { name: "📚 Ideas" } });
  ok("chat Yo a Yo creado", self.status === 200);
  const idor = await call(`/api/rooms/${self.data.id}/messages`, { token: admin });
  ok("anti-IDOR: nadie más lee un chat Yo a Yo (404)", idor.status === 404);

  const fr = await call("/api/friends/request", { token: user, body: { code: login.data.user.friend_code } });
  ok("solicitud de amistad por código SC#", fr.status === 200);

  const fd1 = new FormData();
  fd1.append("file", new Blob([Buffer.from('<svg onload="alert(1)"></svg>')]), "x.gif");
  ok("subida falsa (SVG renombrado) rechazada por magic bytes", (await call("/api/upload", { token: user, form: fd1 })).status === 400);
  const fd2 = new FormData();
  fd2.append("file", new Blob([GIF]), "a.gif");
  const up = await call("/api/upload?purpose=smoke", { token: user, form: fd2 });
  ok(`subida de GIF real (${up.data?.url?.startsWith("https://res.cloudinary.com") ? "Cloudinary" : "local"})`, up.status === 200 && up.data?.kind === "gif", JSON.stringify(up.data));

  const wall = await call(`/api/walls/${userId}`, { token: admin });
  ok("muro collage visible + contador de visitas", wall.status === 200 && wall.data.wall.visits >= 1);
  const kinds = (wall.data.wall.items || []).map((i) => i.kind).sort().join(",");
  ok("muro nuevo = lienzo neutro (identidad + firmas)", wall.data.wall.background.kind === "neutral" && kinds === "guestbook,identity", `${wall.data.wall.background.kind} ${kinds}`);
  const evilBg = await call("/api/walls/me", {
    token: user,
    method: "PUT",
    body: {
      items: wall.data.wall.items,
      background: {
        kind: "gradient",
        color: "red;background:url(javascript:alert(1))",
        gradient: { kind: "mesh", angle: 720, stops: ["#121316", "expression(alert(1))", "hsl(260, 30%, 20%)"] },
        image: "https://res.cloudinary.com/demo/image/upload/sample.gif",
        fit: "tile",
        tile: 9000,
        overlay: 0.4,
        blur: 3,
        saturate: 140,
        pattern: "scanlines",
        pattern_opacity: 0.3,
      },
    },
  });
  const sb = evilBg.data?.background || {};
  ok(
    "fondo del muro: capas válidas guardadas y valores maliciosos descartados",
    evilBg.status === 200 && sb.color === "" && sb.gradient?.stops?.length === 2 && sb.gradient.angle === 360 && sb.tile === 400 && sb.fit === "tile" && sb.image.startsWith("https://") && sb.pattern === "scanlines",
    JSON.stringify(sb),
  );
  ok("fondo del muro: http:// en claro rechazado", (await call("/api/walls/me", { token: user, method: "PUT", body: { items: [], background: { kind: "neutral", image: "http://evil.example/a.gif" } } })).data?.background?.image === "");
  const sign = await call(`/api/walls/${userId}/guestbook`, { token: admin, body: { text: "<b onclick=x>firmado</b> ✨" } });
  ok("guestbook firmado y saneado", sign.status === 200 && !evil.test(sign.data.text), sign.data?.text);

  // ---- E2EE (con el usuario temporal: nunca se tocan las llaves reales del admin) ----
  const ident = await call("/api/keys/identity", { token: user, method: "PUT", body: { x: rb(32), ed: ID.pub, vault: fakeVault() } });
  ok("E2EE: llaves públicas + bóveda cifrada subidas", ident.status === 200);
  ok("E2EE: reemplazar llaves exige re-autenticación", (await call("/api/keys/identity", { token: user, method: "PUT", body: { x: rb(32), ed: rb(32), vault: fakeVault() } })).status >= 400);
  const vault = await call("/api/keys/vault", { token: user });
  ok("E2EE: bóveda recuperable (multi-dispositivo)", vault.status === 200 && !!vault.data?.vault?.c);
  const ep = await call(`/api/keys/rooms/${self.data.id}`, { token: user, body: { epoch: 1, wrapped: { [userId]: fakeWrap(userId, self.data.id, 1) } } });
  ok("E2EE: sobre firmado con llave ajena rechazado", (await call(`/api/keys/rooms/${self.data.id}`, { token: user, body: { epoch: 2, wrapped: { [userId]: fakeWrap(userId, self.data.id, 2, userId, ID2) } } })).status === 409);
  ok("E2EE: llave de sala (época 1) envuelta y publicada", ep.status === 200);
  ok("E2EE: no se puede saltar épocas", (await call(`/api/keys/rooms/${self.data.id}`, { token: user, body: { epoch: 5, wrapped: { [userId]: fakeWrap(userId, self.data.id, 5) } } })).status === 409);
  ok("E2EE: nadie ajeno puede publicar llaves en la sala", (await call(`/api/keys/rooms/${self.data.id}`, { token: admin, body: { epoch: 2, wrapped: { [adminId]: fakeWrap(adminId) } } })).status >= 400);
  const mid = randomBytes(16).toString("hex");
  const encMsg = await call(`/api/rooms/${self.data.id}/messages`, { token: user, body: { id: mid, enc: msgEnc(self.data.id, userId, mid) } });
  ok("E2EE: mensaje cifrado aceptado (el servidor solo ve ciphertext)", encMsg.status === 200 && encMsg.data.text.includes("Actualiza SquadCore") && encMsg.data.enc?.c);
  const forged = randomBytes(16).toString("hex");
  const frg = await call(`/api/rooms/${self.data.id}/messages`, { token: user, body: { id: forged, enc: msgEnc(self.data.id, userId, forged, 1, ID2) } });
  ok("E2EE: firma de una identidad que no es la publicada → 409 (dispositivo desactualizado)", frg.status === 409 && frg.data?.error === "__stale_keys__");
  ok("E2EE: firma aleatoria rechazada", (await call(`/api/rooms/${self.data.id}/messages`, { token: user, body: { id: randomBytes(16).toString("hex"), enc: fakeEnc(1) } })).status === 409);
  ok("E2EE: texto en claro rechazado en sala cifrada", (await call(`/api/rooms/${self.data.id}/messages`, { token: user, body: { text: "en claro" } })).status === 400);
  ok("E2EE: id de mensaje repetido rechazado (anti-replay)", (await call(`/api/rooms/${self.data.id}/messages`, { token: user, body: { id: mid, enc: msgEnc(self.data.id, userId, mid) } })).status >= 400);
  ok("E2EE: época futura rechazada", (await call(`/api/rooms/${self.data.id}/messages`, { token: user, body: { id: randomBytes(16).toString("hex"), enc: fakeEnc(7) } })).status === 400);

  const encUp = new FormData();
  encUp.append("file", new Blob([Buffer.concat([Buffer.from("SCE1"), randomBytes(2048)])]), "blob.sce");
  const eu = await call("/api/upload/encrypted", { token: user, form: encUp });
  ok(`E2EE: adjunto cifrado subido (${eu.data?.url?.startsWith("https://") ? "Cloudinary raw" : "local"})`, eu.status === 200, JSON.stringify(eu.data));
  const plainUp = new FormData();
  plainUp.append("file", new Blob([GIF]), "blob.sce");
  ok("E2EE: archivo sin cifrar rechazado en la ruta cifrada", (await call("/api/upload/encrypted", { token: user, form: plainUp })).status === 400);

  // ---- Código Libre (CSS & JSON) ----
  const evilCss = 'input[value^="a"]{background:url(https://evil.example/a)}';
  ok("CSS: selector de exfiltración rechazado", (await call("/api/theme/validate", { token: user, body: { css: evilCss, json: "" } })).status === 400);
  ok("CSS: expression()/javascript: rechazados", (await call("/api/theme/validate", { token: user, body: { css: ".a{width:expression(1)}", json: "" } })).status === 400);
  ok("CSS: @import fuera de Google Fonts rechazado", (await call("/api/theme/validate", { token: user, body: { css: '@import url("https://evil.example/x.css");', json: "" } })).status === 400);
  const goodTheme = await call("/api/me/theme", {
    token: user,
    method: "PUT",
    body: {
      css: '@import url("https://fonts.googleapis.com/css2?family=VT323");\n@keyframes g{to{opacity:.5}}\n.sc-msg{backdrop-filter:blur(4px);clip-path:inset(0 round 8px)}',
      json: JSON.stringify({ name: "Smoke", preset: "cyber-y2k", layout: { sidebarPosition: "floating", chatDensity: "irc", avatarShape: "hex" }, overrides: [{ match: { kind: "dm" }, bubble: "terminal" }] }),
      shared: true,
    },
  });
  ok("tema CSS+JSON válido guardado", goodTheme.status === 200, JSON.stringify(goodTheme.data).slice(0, 200));
  ok("JSON con campos desconocidos rechazado", (await call("/api/theme/validate", { token: user, body: { css: "", json: '{"layout":{"evil":1}}' } })).status === 400);
  ok("tema compartido visible para el squad", (await call(`/api/users/${userId}/theme`, { token: admin })).status === 200);

  const rem = await call("/api/reminders", {
    token: user,
    body: { title: "", enc: remEnc(self.data.id, userId), room_id: self.data.id, due_at: Date.now() - 1000, lead_minutes: 0, repeat_minutes: 0, tz_offset_min: 0 },
  });
  ok("recordatorio cifrado programado", rem.status === 200);
  ok("recordatorio en claro rechazado en sala cifrada", (await call("/api/reminders", { token: user, body: { title: "x", room_id: self.data.id, due_at: Date.now() + 60000 } })).status === 400);

  // sesión aparte para probar rotación + detección de robo sin afectar a la principal
  const l2 = await call("/api/auth/login", { body: { username: `smoke_${tag}`, auth: authOf(pass, `smoke_${tag}`) } });
  const t0 = l2.data?.token;
  const ref1 = await call("/api/auth/refresh", { token: t0, method: "POST" });
  ok("rotación de token (refresh)", ref1.status === 200 && ref1.data.token && ref1.data.token !== t0);
  const ref2 = await call("/api/auth/refresh", { token: ref1.data.token, method: "POST" });
  ok("token de la generación anterior válido durante la gracia", (await call("/api/auth/me", { token: ref1.data.token })).status === 200);
  ok("token robado de 2 generaciones atrás → sesión revocada", (await call("/api/auth/me", { token: t0 })).status === 401 && (await call("/api/auth/me", { token: ref2.data.token })).status === 401);
  const fired = await ws.wait((e) => e.type === "reminder.fire" && e.reminder.id === rem.data.id, 25000).catch(() => null);
  ok("worker dispara el recordatorio por WS", !!fired);

  // ---- grupos privados, matriz de conexiones y usuarios restringidos ----
  const c2 = await call("/api/admin/users", { token: admin, body: { display_name: `Smoke R ${tag}`, note: "temporal", links: { restricted: true, dm_with: [], groups: [] } } });
  ok("invitación con visibilidad restringida", c2.status === 200 && c2.data?.user?.restricted === true, JSON.stringify(c2.data));
  const r2Id = c2.data.user.id;
  const cleanR2 = () => call(`/api/admin/users/${r2Id}`, { token: admin, method: "DELETE" });
  const prevClean = cleanup;
  cleanup = async () => (await cleanR2(), prevClean());
  const a2 = await call(`/api/invites/${c2.data.invite.url.split("/invite/")[1]}/accept`, { body: { handle: `smoker_${tag}`, auth: authOf(pass, `smoker_${tag}`), display_name: `Smoke R ${tag}` } });
  const r2 = a2.data?.token;
  ok("usuario restringido activa su cuenta", a2.status === 200 && !!r2);
  const seeList = await call("/api/users", { token: r2 });
  ok("restringido no ve a quien no le asignaron", seeList.status === 200 && !seeList.data.some((u) => u.id === userId));
  const srch = await call("/api/friends/request", { token: r2, body: { code: acc.data.user.friend_code } });
  ok("restringido no puede añadir por SC# fuera de su matriz", srch.status >= 400);
  const mx = await call("/api/admin/matrix", { token: admin });
  ok("matriz de conexiones (admin)", mx.status === 200 && mx.data.users.some((u) => u.id === r2Id && u.restricted));
  ok("matriz prohibida a miembros (403)", (await call("/api/admin/matrix", { token: user })).status === 403);
  const link = await call("/api/admin/connections", { token: admin, body: { a: userId, b: r2Id, on: true } });
  ok("admin conecta a dos usuarios", link.status === 200);
  ok("tras conectar, el restringido ve a su contacto", (await call("/api/users", { token: r2 })).data.some((u) => u.id === userId));
  const pdm = await call("/api/rooms/dm", { token: r2, body: { user_id: userId } });
  ok("tras conectar, pueden abrir DM", pdm.status === 200);
  const grp = await call("/api/admin/rooms", { token: admin, body: { name: `privado-${tag}`, icon: "🔒", private: true, members: [userId, r2Id] } });
  ok("admin crea grupo privado de terceros", grp.status === 200 && grp.data.private === true, JSON.stringify(grp.data));
  const gid = grp.data.id;
  ok("miembro incluido accede al grupo privado", (await call(`/api/rooms/${gid}/messages`, { token: r2 })).status === 200);
  const kick = await call(`/api/rooms/${gid}/group`, { token: admin, method: "PATCH", body: { members: [userId] } });
  ok("admin excluye a un miembro", kick.status === 200);
  ok("excluido ya no accede (404, sin revelar que existe)", (await call(`/api/rooms/${gid}/messages`, { token: r2 })).status === 404);
  ok("excluido ya no lo ve en su lista", !(await call("/api/rooms", { token: r2 })).data.some((r) => r.id === gid));
  const unlink = await call("/api/admin/connections", { token: admin, body: { a: userId, b: r2Id, on: false } });
  ok("admin desconecta", unlink.status === 200 && !(await call("/api/users", { token: r2 })).data.some((u) => u.id === userId));
  ok("DM entre desconectados queda en solo lectura (403)", (await call(`/api/rooms/${pdm.data.id}/messages`, { token: r2, body: { text: "hola" } })).status === 403);
  await call(`/api/admin/rooms/${gid}`, { token: admin, method: "DELETE" });
  ok("limpieza: usuario restringido eliminado", (await cleanR2()).status === 200);
  cleanup = prevClean;

  const revoke = await call(`/api/admin/users/${userId}/revoke-sessions`, { token: admin, method: "POST" });
  ok("admin revoca sesiones del amigo", revoke.status === 200 && revoke.data.revoked >= 1);
  ok("token revocado ya no sirve (401)", (await call("/api/auth/me", { token: user })).status === 401);
  ok("WebSocket del amigo notificado/cerrado al revocar", !!(await Promise.race([ws.closed, ws.wait((e) => e.type === "session.revoked", 5000).catch(() => false)])));

  const del = await cleanup();
  cleanup = null;
  ok("limpieza: usuario temporal eliminado", del.status === 200);
  adminWs.ws.close();
  void adminId;

  console.log(`\n${failed === 0 ? "🎉" : "⚠️"}  ${passed} OK · ${failed} fallidas\n`);
  process.exit(failed ? 1 : 0);
}

main().catch(async (e) => {
  console.error("💥", e);
  if (cleanup) await cleanup().catch(() => {});
  process.exit(1);
});
