/* Service worker «Юного Приднестровца».
   Стратегии:
   - навигация (HTML): сеть → кэш → offline.html;
   - статика: кэш → обновление в фоне;
   - /api/* и чужие домены: не перехватываем. */

const VERSION = "yp-v7";
const SHELL = `${VERSION}-shell`;
const RUNTIME = `${VERSION}-runtime`;

const SHELL_FILES = [
  "./",
  "./index.html",
  "./Admin.html",
  "./app.js",
  "./admin.js",
  "./manifest.webmanifest",
  "./offline.html",
  "./privacy.html",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./icons/apple-touch-icon.png"
];

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    await Promise.allSettled(
      SHELL_FILES.map(url => cache.add(new Request(url, { cache: "reload" })))
    );
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => !k.startsWith(VERSION)).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener("message", event => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

function isCacheable(response) {
  return response && response.ok && response.type === "basic";
}

async function networkFirst(request, cacheName, fallbackUrl) {
  const cache = await caches.open(cacheName);
  try {
    const fresh = await fetch(request);
    if (isCacheable(fresh)) cache.put(request, fresh.clone());
    return fresh;
  } catch {
    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached) return cached;
    if (fallbackUrl) {
      const fallback = await cache.match(fallbackUrl);
      if (fallback) return fallback;
    }
    return new Response("Офлайн", { status: 503, statusText: "Offline" });
  }
}

async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  const update = fetch(request)
    .then(response => {
      if (isCacheable(response)) cache.put(request, response.clone());
      return response;
    })
    .catch(() => null);
  if (cached) {
    update.catch(() => {});
    return cached;
  }
  const fresh = await update;
  return fresh || new Response("", { status: 504, statusText: "Offline" });
}

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;

  let url;
  try { url = new URL(request.url); } catch { return; }

  if (url.origin !== self.location.origin) return;
  if (url.pathname.includes("/api/")) return;

  const scopePath = new URL(self.registration.scope).pathname;
  const relative = url.pathname.slice(scopePath.length);

  if (request.mode === "navigate") {
    const fallback = relative.startsWith("Admin.html") ? "./Admin.html" : "./index.html";
    event.respondWith(networkFirst(request, SHELL, fallback).catch(() => caches.match("./offline.html")));
    return;
  }

  if (/\.(?:css|js|png|jpg|jpeg|svg|webp|woff2?|json|webmanifest)$/i.test(relative)) {
    event.respondWith(staleWhileRevalidate(request, RUNTIME));
  }
});
