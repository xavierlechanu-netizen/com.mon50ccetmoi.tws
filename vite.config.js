import { defineConfig } from 'vite';
import { resolve } from 'path';
import fs from 'fs';

// Générer dynamiquement les entrées pour Rollup (tous les .html dans src/)
const srcDir = resolve(__dirname, 'src');
const htmlFiles = fs.readdirSync(srcDir).filter(file => file.endsWith('.html'));
const inputMap = {};
htmlFiles.forEach(file => {
    const name = file.replace('.html', '');
    inputMap[name] = resolve(srcDir, file);
});

// Content-Security-Policy injectée dans chaque page (audit 2026-11, E1).
// GitHub Pages (mon50ccetmoi.com) n'envoie pas les en-têtes de firebase.json : la balise <meta>
// est la seule protection CSP sur le domaine principal.
// Scripts : aucun script écrit dans les pages ni attribut onclick= (étape 3 du plan de dette
// technique, 7/11/2026) : 'unsafe-inline' est retiré de script-src. Les styles le gardent.
// frame-ancestors est ignoré en <meta> : il reste dans firebase.json.
// script-src (16/11/2026) : seulement les sites dont une page charge vraiment un script (Firebase
// Auth, connexion Google, Revolut). Retirés : unpkg, jsdelivr et cdnjs
// (ils servent n'importe quel paquet npm ou une vieille version d'AngularJS : une seule balise
// injectée suffisait à contourner la CSP), Facebook et Google Traduction (plus utilisés).
// Garde-fou : tests/strict-csp.test.js.
const CSP_DIRECTIVES = {
  'default-src': ["'self'"],
  'script-src': ["'self'", 'https://*.gstatic.com', 'https://apis.google.com',
    'https://accounts.google.com', 'https://merchant.revolut.com', 'https://cdn.revolut.com'],
  'style-src': ["'self'", "'unsafe-inline'", 'https://accounts.google.com'],
  'font-src': ["'self'", 'data:'],
  'img-src': ["'self'", 'data:', 'blob:', 'https:'],
  'media-src': ["'self'", 'data:', 'blob:'],
  'connect-src': ["'self'", 'https://*.googleapis.com', 'https://*.gstatic.com', 'https://*.firebaseio.com',
    'wss://*.firebaseio.com', 'https://*.cloudfunctions.net', 'https://*.a.run.app', 'https://*.mon50ccetmoi.com',
    'https://merchant.revolut.com', 'https://cdn.revolut.com', 'https://api.piste.gouv.fr', 'https://oauth.piste.gouv.fr',
    'https://apicarto.ign.fr', 'https://data.geopf.fr', 'https://nominatim.openstreetmap.org',
    'https://overpass-api.de', 'https://*.overpass-api.de', 'https://api.open-meteo.com', 'https://data.economie.gouv.fr',
    'https://recherche-entreprises.api.gouv.fr',
    // Connexion Google (Google Identity Services) : exigé par Google pour la fenêtre de choix du compte
    'https://accounts.google.com/gsi/'],
  'frame-src': ["'self'", 'https://mon50ccetmoi.firebaseapp.com', 'https://merchant.revolut.com', 'https://cdn.revolut.com',
    'https://accounts.google.com', 'https://www.google.com', 'https://www.youtube.com'],
  'worker-src': ["'self'", 'blob:'],
  'manifest-src': ["'self'"],
  'object-src': ["'none'"],
  'base-uri': ["'self'"],
  'form-action': ["'self'"],
};

const CSP_META_CONTENT = Object.entries(CSP_DIRECTIVES)
  .map(([k, v]) => `${k} ${v.join(' ')}`)
  .join('; ');

const cspMetaPlugin = {
  name: 'inject-csp-meta',
  transformIndexHtml(html) {
    if (/http-equiv=["']Content-Security-Policy["']/i.test(html)) return html;
    return html.replace(/<head([^>]*)>/i,
      `<head$1>\n    <meta http-equiv="Content-Security-Policy" content="${CSP_META_CONTENT}">`);
  },
};

export default defineConfig({
  plugins: [cspMetaPlugin],
  root: 'src',
  publicDir: 'public', // Résolu par rapport à root (donc src/public)
  server: {
    port: 5000,
    // Serveur souverain lancé sur le PC (node sovereign-core/server/index.js, port 8080) : avec
    // VITE_SOVEREIGN_API_URL=/api/v1, l'appli de développement lui parle sans souci de CORS ni de CSP.
    proxy: {
      '/api/v1': 'http://localhost:8080',
      // BRouter local (sovereign-core/brouter/) : VITE_BROUTER_URL=/brouter
      '/brouter': 'http://127.0.0.1:17777',
    },
  },
  base: '/',
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    rollupOptions: {
      input: inputMap,
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('firebase')) {
              return 'vendor-firebase';
            }
            if (id.includes('localforage')) {
              return 'vendor-storage';
            }
            // Fond de carte hors de France : chargé à la demande (import dynamique), pas avec l'appli
            if (/protomaps-leaflet|pmtiles|fflate|@mapbox|pbf/.test(id)) return 'vendor-cartes';
            return 'vendor-libs';
          }
        }
      }
    }
  }
});
