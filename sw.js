"use strict";
/* সহজ কুরআন শিক্ষা — service worker (installable app / offline reading)
   - App shell + Bangla narration are precached on install (~15 MB total),
     so the whole book works offline after the first visit.
   - Her own Arabic recordings (Supabase storage) are cached the first
     time they are played online, then replay offline from inside the app
     (never in the phone gallery). Recording URLs carry ?v=<updated_at>,
     so a re-recorded item is a new URL and is fetched fresh.
   - Page + code (html/js/css): network-first, so reopening online
     always gets the newest version at once (stale-while-revalidate
     showed the old page on the first reopen after an update);
     offline it falls back to the cached copy.
   - Other same-origin assets: stale-while-revalidate.
   - Supabase REST/auth: network only, never cached. */
const VERSION = "2026-12-15-12";
const SHELL_CACHE = "sqk-shell-" + VERSION;
const NARRATION_CACHE = "sqk-narration-" + VERSION;
const RECORDING_CACHE = "sqk-recordings-v1";   /* kept across updates */
const FONT_CACHE = "sqk-fonts-v1";

const SHELL = [
  "./",
  "index.html",
  "css/style.css",
  "fonts/DigitalKhattIndoPak.woff2",
  "js/data.js",
  "js/audio-map.js",
  "js/quizzes.js",
  "js/app.js",
  "manifest.webmanifest",
  "images/logo.svg",
  "images/icon-192.png",
  "images/icon-512.png",
  "images/icon-maskable-512.png",
  "images/apple-touch-icon.png",
  "images/author-photo.jpg",
  /* আইফোনের জন্য পুরোনো webm রেকর্ডিংয়ের mp3 কপি — অফলাইনেও বাজবে */
  "audio/recorded/ar-1107.mp3",
  "audio/recorded/ar-1109.mp3",
  "audio/recorded/ar-1110.mp3"
];
const NARRATION = ["audio/intro.mp3"].concat(
  Array.from({length: 14}, (_, i) => "audio/chapter-" + String(i + 1).padStart(2, "0") + ".mp3"));

async function precache(cacheName, urls){
  const cache = await caches.open(cacheName);
  /* one failed file must not block the whole install */
  await Promise.allSettled(urls.map(async u => {
    const res = await fetch(u, {cache: "reload"});
    if (res.ok) await cache.put(u, res);
  }));
}

self.addEventListener("install", e => {
  e.waitUntil((async () => {
    await precache(SHELL_CACHE, SHELL);
    await precache(NARRATION_CACHE, NARRATION);
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", e => {
  e.waitUntil((async () => {
    const keep = new Set([SHELL_CACHE, NARRATION_CACHE, RECORDING_CACHE, FONT_CACHE]);
    for (const name of await caches.keys())
      if (!keep.has(name)) await caches.delete(name);
    await self.clients.claim();
  })());
});

/* cache-first; on a miss fetch the FULL file (no Range header) so the
   cached copy is complete and can replay offline from the start */
async function cacheFirst(request, cacheName){
  const cache = await caches.open(cacheName);
  const hit = await cache.match(request.url);
  if (hit) return hit;
  const res = await fetch(request.url);
  if (res.ok && res.status === 200) cache.put(request.url, res.clone());
  return res;
}

/* stale-while-revalidate for our own files */
async function staleWhileRevalidate(request, cacheName, event){
  const cache = await caches.open(cacheName);
  const hit = await cache.match(request, {ignoreSearch: true});
  const network = fetch(request).then(res => {
    if (res.ok && res.status === 200) cache.put(request, res.clone());
    return res;
  }).catch(() => null);
  if (hit){ event.waitUntil(network); return hit; }
  const res = await network;
  if (res) return res;
  if (request.mode === "navigate"){
    const shell = await caches.open(SHELL_CACHE);
    return (await shell.match("index.html")) || Response.error();
  }
  return Response.error();
}

/* network-first for page/code: fresh online, cached copy offline */
async function networkFirst(request, cacheName){
  const cache = await caches.open(cacheName);
  try {
    const res = await fetch(request);
    if (res.ok && res.status === 200) cache.put(request, res.clone());
    return res;
  } catch (_) {
    const hit = await cache.match(request, {ignoreSearch: true});
    if (hit) return hit;
    if (request.mode === "navigate")
      return (await cache.match("index.html")) || Response.error();
    return Response.error();
  }
}

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  /* her recordings: play once online -> saved inside the app for offline */
  if (url.hostname.endsWith(".supabase.co") &&
      url.pathname.includes("/storage/v1/object/public/quran-audio/")){
    e.respondWith(cacheFirst(req, RECORDING_CACHE));
    return;
  }
  /* Supabase API/auth: always live, never cached */
  if (url.hostname.endsWith(".supabase.co")) return;

  /* Google Fonts: cache so offline pages keep their typeface */
  if (url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com"){
    e.respondWith(cacheFirst(req, FONT_CACHE));
    return;
  }

  if (url.origin !== self.location.origin) return;

  /* Bangla narration: serve cached instantly, refresh quietly behind */
  if (/\/audio\/[^/]+\.mp3$/.test(url.pathname)){
    e.respondWith(staleWhileRevalidate(req, NARRATION_CACHE, e));
    return;
  }
  if (req.mode === "navigate" || /\.(?:html|js|css|webmanifest)$/.test(url.pathname)){
    e.respondWith(networkFirst(req, SHELL_CACHE));
    return;
  }
  e.respondWith(staleWhileRevalidate(req, SHELL_CACHE, e));
});
