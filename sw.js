const CACHE = 'spelling-stars-v7';
// sounds live in their own cache so an app update doesn't throw them away (bump only when audio is regenerated; keep in step with app.js)
const AUDIO = 'spelling-audio-v1';
const ASSETS = ['./', './index.html', './style.css', './app.js', './data.js',
  './manifest.webmanifest', './icon.svg', './icon-512.png', './apple-touch-icon.png'];
const NETWORK_FIRST = p => /\.(html|js|css)$/.test(p) || p.endsWith('/');

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== AUDIO).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  if (e.request.headers.has('range')) return; // let the browser handle partial media requests itself
  if (NETWORK_FIRST(url.pathname)) {
    // try for updates, but if the network is slow (China -> GitHub) open from the iPad after 3 s
    const net = fetch(e.request).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
      return res;
    });
    const slow = new Promise(r => setTimeout(r, 3000)).then(() => caches.match(e.request, { ignoreSearch: true }));
    e.respondWith(Promise.race([net.catch(() => caches.match(e.request, { ignoreSearch: true })), slow.then(hit => hit || net)])
      .then(r => r || net));
  } else {
    const store = url.pathname.includes('/audio/') ? AUDIO : CACHE;
    e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(store).then(c => c.put(e.request, copy)); }
      return res;
    })));
  }
});
