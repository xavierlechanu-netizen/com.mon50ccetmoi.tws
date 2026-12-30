const CACHE_NAME = 'mon50cc-cache-v1120262';
// Tuiles du Plan IGN gardées le long de l'itinéraire en cours (js/offline-route.js) : à garder entre deux versions
const TILE_CACHE = 'mon50cc-tuiles';
const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/css/design-system.css',
  // Polices hébergées sur le site (plus de Google Fonts) : disponibles hors ligne
  '/fonts/fonts.css',
  '/fonts/inter-latin-wght-normal.woff2',
  '/fonts/outfit-latin-wght-normal.woff2',
  '/vendor/fontawesome/webfonts/fa-solid-900.woff2',
  '/manifest.json',
  '/store_icon.png'
];

// Le GPS, l'écran SOS et la page hors ligne doivent s'ouvrir sans réseau dès l'installation : chaque page et tous
// ses scripts et styles.
// Un seul échec annule l'installation : l'ancienne version, complète, reste en place jusqu'au prochain essai.
async function cachePage(cache, url) {
  const page = await fetch(url, { cache: 'no-cache' });
  if (!page.ok) throw new Error(url + ' : ' + page.status);
  const html = await page.clone().text();
  await cache.addAll(new Set([...html.matchAll(/(?:src|href)="(\/[^"]+\.(?:js|css)(?:\?[^"]*)?)"/g)].map(m => m[1])));
  await cache.put(url, page);
}

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => {
        // Cache initial des ressources critiques
        return Promise.all([cachePage(cache, '/app.html'), cachePage(cache, '/offline.html'), ...STATIC_ASSETS.map(url => cache.add(url).catch(err => {
          console.warn('[SW] Failed to cache:', url, err);
        }))]);
      })
  );
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(cacheNames => {
      return Promise.all(
        cacheNames.filter(name => name !== CACHE_NAME && name !== TILE_CACHE)
                   .map(name => caches.delete(name))
      );
    })
  );
  self.clients.claim();
});

self.addEventListener('fetch', event => {
  // Ignorer les requêtes non-GET et les requêtes cross-origin non prévues
  if (event.request.method !== 'GET') return;

  // Carte IGN : la tuile gardée pour l'itinéraire en cours d'abord (marche sans réseau), sinon le réseau
  if (event.request.url.startsWith('https://data.geopf.fr/wmts') && event.request.url.includes('REQUEST=GetTile')) {
    event.respondWith(
      caches.open(TILE_CACHE)
        .then(cache => cache.match(event.request, { ignoreVary: true }))
        .then(hit => hit || fetch(event.request))
    );
    return;
  }

  if (!event.request.url.startsWith(self.location.origin)) return;

  const url = new URL(event.request.url);

  // Stratégie 1 : Network-First pour les pages HTML (Navigation)
  if (event.request.mode === 'navigate' || url.pathname.endsWith('.html')) {
    // (ignoreSearch : les raccourcis ouvrent /app.html?action=sos)
    const pageGardee = () => caches.match(event.request, { ignoreVary: true, ignoreSearch: true });
    event.respondWith(Promise.race([
      // Réseau qui capte sans répondre : au bout de 4 s, la page gardée dans le téléphone, s'il y en a une
      new Promise(ouvrir => setTimeout(() => pageGardee().then(page => page && ouvrir(page)), 4000)),
      fetch(event.request)
        .then(networkResponse => {
          // Si le réseau répond, on met à jour le cache et on retourne la réponse.
          // Jamais une page d'erreur : elle remplacerait la bonne page gardée pour le hors ligne.
          if (networkResponse.ok) {
            const responseToCache = networkResponse.clone();
            caches.open(CACHE_NAME).then(cache => {
              cache.put(event.request, responseToCache);
            });
          }
          return networkResponse;
        })
        // Si le réseau échoue (hors ligne) : la page gardée, sinon la page hors ligne
        .catch(() => pageGardee().then(page => page || caches.match('/offline.html')))
    ]));
    return;
  }

  // Stratégie 2 : Cache-First pour les assets statiques (CSS, JS, Images, Fonts) et les
  // périmètres ZFE (.geojson) : disponibles hors ligne, renouvelés à chaque version (CACHE_NAME)
  const isStaticAsset = url.pathname.match(/\.(css|js|png|jpg|jpeg|svg|woff2|webp|geojson)$/i);
  if (isStaticAsset) {
    event.respondWith(
      caches.match(event.request, { ignoreVary: true }).then(cachedResponse => {
        if (cachedResponse) return cachedResponse;

        // Si absent du cache, on va le chercher sur le réseau et on le cache
        return fetch(event.request).then(networkResponse => {
          if (networkResponse && networkResponse.status === 200 && networkResponse.type === 'basic') {
            const responseToCache = networkResponse.clone();
            caches.open(CACHE_NAME).then(cache => {
              cache.put(event.request, responseToCache);
            });
          }
          return networkResponse;
        }).catch(err => {
          console.warn('[SW] Fetch statique échoué en mode hors-ligne:', event.request.url);
          throw err;
        });
      })
    );
    return;
  }

  // Fallback global : Stale-While-Revalidate
  event.respondWith(
    caches.match(event.request, { ignoreVary: true }).then(cachedResponse => {
      const fetchPromise = fetch(event.request).then(networkResponse => {
        if (networkResponse && networkResponse.status === 200 && networkResponse.type === 'basic') {
          const responseToCache = networkResponse.clone();
          caches.open(CACHE_NAME).then(cache => {
            cache.put(event.request, responseToCache);
          });
        }
        return networkResponse;
      }).catch(err => {
        if (cachedResponse) return cachedResponse;
        throw err;
      });
      return cachedResponse || fetchPromise;
    })
  );
});
