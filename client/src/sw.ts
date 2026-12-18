/// <reference lib="webworker" />
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from "workbox-precaching";
import { NavigationRoute, registerRoute } from "workbox-routing";
import { clientsClaim } from "workbox-core";

declare const self: ServiceWorkerGlobalScope;

// Actualizaciones sin cortes: la versión nueva espera hasta que la app la active en un momento
// seguro (mensaje SKIP_WAITING desde lib/updates.ts) o se activa sola si no hay ventanas visibles.
self.addEventListener("install", (event) => {
  event.waitUntil(
    self.clients.matchAll({ type: "window" }).then((wins) => {
      if (!wins.some((w) => (w as WindowClient).visibilityState === "visible")) return self.skipWaiting();
    }),
  );
});
self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") self.skipWaiting();
});
// 📤 "Compartir con SquadCore" (Web Share Target, manifest share_target POST multipart):
// guarda los archivos compartidos en una caché local (nunca en el servidor) y abre la app en
// /share-target?…, que muestra «¿A qué chat o grupo de SquadCore quieres enviarlo?».
const SHARE_CACHE = "sc-share-v1";
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "POST" || url.origin !== self.location.origin || url.pathname !== "/share-target") return;
  event.respondWith(
    (async () => {
      const q = new URLSearchParams();
      try {
        const form = await event.request.formData();
        for (const k of ["title", "text", "url"]) {
          const v = form.get(k);
          if (typeof v === "string" && v.trim()) q.set(k, v.slice(0, 4000));
        }
        const files = form.getAll("files").filter((f): f is File => typeof f !== "string").slice(0, 10);
        const cache = await caches.open(SHARE_CACHE);
        for (const k of await cache.keys()) await cache.delete(k);
        const meta: { name: string; type: string }[] = [];
        for (const [i, f] of files.entries()) {
          await cache.put(`/__share/${i}`, new Response(f, { headers: { "content-type": f.type || "application/octet-stream" } }));
          meta.push({ name: f.name || `archivo-${i}`, type: f.type || "" });
        }
        await cache.put("/__share/meta", new Response(JSON.stringify(meta), { headers: { "content-type": "application/json" } }));
        if (files.length) q.set("files", String(files.length));
      } catch {
        /* formulario ilegible: se abre igual el selector con lo que haya */
      }
      return Response.redirect(`/share-target?${q.toString()}`, 303);
    })(),
  );
});

clientsClaim();
cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);
// SPA: navegación offline al index (excepto API/WS/uploads)
registerRoute(new NavigationRoute(createHandlerBoundToURL("/index.html"), { denylist: [/^\/api\//, /^\/ws/, /^\/uploads\//] }));

self.addEventListener("push", (event) => {
  let data: { title?: string; body?: string; tag?: string; url?: string; room?: string; icon?: string; test?: boolean; call?: boolean } = {};
  try {
    data = event.data?.json() ?? {};
  } catch {
    data = { body: event.data?.text() };
  }
  event.waitUntil(
    (async () => {
      // no notificar si la app está visible y enfocada
      const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      if (!data.test && wins.some((w) => (w as WindowClient).focused)) return;
      const icon = data.icon && /^(https:\/\/|\/uploads\/)/.test(data.icon) ? data.icon : "/icons/icon-192.png";
      await self.registration.showNotification(data.title || "SquadCore", {
        body: data.body || "",
        tag: data.tag,
        renotify: !!data.tag,
        icon,
        badge: "/icons/icon-192.png",
        // llamada: queda en pantalla hasta contestar/descartar y vibra como un timbre
        requireInteraction: !!data.call,
        vibrate: data.call ? [400, 200, 400, 200, 400] : undefined,
        data: { url: data.url || "/", room: data.room, call: !!data.call },
      } as NotificationOptions);
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data?.url as string) || "/";
  const room = event.notification.data?.room as string | undefined;
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const w of wins) {
        if ("focus" in w) {
          // pestaña ya abierta: enfocarla y pedirle que abra el chat (sin recargar ni perder el desbloqueo E2EE)
          await (w as WindowClient).focus().catch(() => {});
          if (room) w.postMessage({ type: "open-room", room, call: !!event.notification.data?.call });
          else await (w as WindowClient).navigate(url).catch(() => {});
          return;
        }
      }
      return self.clients.openWindow(url);
    })(),
  );
});
