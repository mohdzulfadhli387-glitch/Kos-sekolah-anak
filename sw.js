/* Pengurus Sekolah — service worker
   Tujuan: (1) benarkan app "dipasang" (Install app) di telefon,
           (2) simpan fail app dalam telefon supaya boleh dibuka tanpa internet.
   Data (Supabase) TIDAK disimpan — sentiasa ambil dari internet. */
const CACHE = 'kos-sekolah-v9';
// Mesti sama dengan URL yang diminta index.html (termasuk ?v=)
const ASET = [
  './',
  './index.html',
  './style.css?v=7',
  './config.js?v=1',
  './app.js?v=10',
  './lib/supabase.js',
  './lib/jspdf.umd.min.js',
  './manifest.json',
  './icon-192.png',
  './icon-512.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(ASET)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;   // Supabase / internet — terus ke rangkaian
  // Jangan simpan fail muat turun besar (APK, zip, PDF, CSV) dalam cache app
  if (/\.(apk|zip|pdf|csv)$/i.test(url.pathname) || req.headers.has('range')) return;

  // Rangkaian dulu (supaya kemas kini app terus dapat), simpan salinan; kalau offline guna salinan.
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok) {
          const salinan = res.clone();
          caches.open(CACHE).then((c) => c.put(req, salinan));
        }
        return res;
      })
      .catch(() =>
        caches.match(req).then((r) => r || caches.match(req, { ignoreSearch: true }))
          .then((r) => r || (req.mode === 'navigate' ? caches.match('./index.html') : Response.error()))
      )
  );
});
