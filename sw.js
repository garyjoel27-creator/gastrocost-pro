// Cache migration baseline: const CACHE_NAME = 'gastrocost-v16.8-cache'
const CACHE_NAME = 'gastrocost-v23.2-cache';
const ASSETS_TO_CACHE = [
  './',
  'index.html',
  'manifest.json',
  'icon.svg',
  'icon-180.png',
  'icon-512.png',
  'https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@600;700;800&family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&display=swap',
  'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => {
      // Intentar cachear assets por defecto
      return cache.addAll(ASSETS_TO_CACHE).catch(err => {
        console.warn('Algunos recursos no pudieron ser precacheados durante la instalacion:', err);
      });
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys => {
      return Promise.all(
        keys.map(key => {
          if (key !== CACHE_NAME) {
            return caches.delete(key);
          }
        })
      );
    })
  );
  self.clients.claim();
});

self.addEventListener('fetch', event => {
  // Solo cachear peticiones GET
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);
  const isLocal = url.origin === self.location.origin;
  const isCDN = url.hostname.includes('cdnjs.cloudflare.com') ||
                url.hostname.includes('fonts.googleapis.com') ||
                url.hostname.includes('fonts.gstatic.com');
  const isHtml = event.request.mode === 'navigate' || (isLocal && (url.pathname === '/' || url.pathname.endsWith('/index.html')));

  if (isHtml) {
    // Network-First para HTML para asegurar siempre la última versión cuando hay red
    event.respondWith(
      fetch(event.request, { cache: 'no-cache' }).then(networkResponse => {
        if (networkResponse && networkResponse.ok) {
          const copy = networkResponse.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy));
        }
        return networkResponse;
      }).catch(() => caches.match(event.request).then(r => r || caches.match('./') || caches.match('index.html')))
    );
    return;
  }

  if (isLocal || isCDN) {
    event.respondWith(
      caches.match(event.request).then(cachedResponse => {
        // Ejecutar fetch en paralelo para actualizar la caché (Stale-While-Revalidate)
        const fetchPromise = fetch(event.request).then(networkResponse => {
          if (networkResponse && networkResponse.status === 200) {
            const copy = networkResponse.clone();
            caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy));
          }
          return networkResponse;
        }).catch(() => {});

        // Retornar la respuesta cacheada si existe, de lo contrario esperar al fetch
        return cachedResponse || fetchPromise;
      })
    );
  }
});
