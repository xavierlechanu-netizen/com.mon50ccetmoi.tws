/**
 * offline-route.js — Itinéraire en cours utilisable sans réseau (zones blanches, tunnel, forfait épuisé).
 *
 * Après chaque calcul réussi :
 *   - l'itinéraire (tracé + consignes) est gardé dans le téléphone (localStorage) ;
 *   - les tuiles du Plan IGN le long du tracé sont téléchargées une fois dans le cache « mon50cc-tuiles »,
 *     que le service worker (public/sw.js) sert ensuite sans réseau.
 * Un recalcul ne retélécharge que les tuiles qui manquent ; tout est effacé à l'arrivée ou à « Arrêter ».
 * Sans réseau, aucun recalcul n'est possible : il faut rejoindre le tracé enregistré.
 *
 * Plan IGN (Géoplateforme) : Licence Ouverte Etalab, sans clé. On télécharge peu (plafond MAX_TILES,
 * 4 requêtes à la fois) pour rester dans un usage raisonnable du service public.
 */
import { IGN_TILES, readLatLng, distanceMeters, enFrance } from "./map-engine.js";

export const TILE_CACHE = "mon50cc-tuiles";
export const ROUTE_KEY = "mon50cc_offline_route";
export const ZOOMS = [13, 14, 15]; // zoom 16 retiré : plus de la moitié du poids (tuile PNG ~65 Ko)
export const MAX_TILES = 600; // ~40 Mo de forfait au plus ; au-delà, seuls les zooms larges sont gardés
export const MAX_AGE_MS = 12 * 3600 * 1000;

/** Tuile {z,x,y} (projection Web Mercator, grille PM de l'IGN) qui contient le point. */
export function tileOf(lat, lng, z) {
  const n = 2 ** z;
  const r = (lat * Math.PI) / 180;
  const x = Math.floor(((lng + 180) / 360) * n);
  const y = Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n);
  return { z, x: Math.min(Math.max(x, 0), n - 1), y: Math.min(Math.max(y, 0), n - 1) };
}

/**
 * Tuiles couvrant le tracé plus une tuile de marge de chaque côté, du zoom le plus large au plus fin.
 * Si le plafond est dépassé, les zooms les plus fins sont abandonnés (trajet très long).
 */
export function tilesForPath(path, { zooms = ZOOMS, max = MAX_TILES } = {}) {
  const pts = (path || []).map(readLatLng).filter(Boolean);
  const out = [];
  for (const z of zooms) {
    const seen = new Set();
    const level = [];
    const stepM = (40075016 / 2 ** z) * Math.cos(((pts[0]?.lat || 45) * Math.PI) / 180) / 2; // demi-tuile
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[i + 1] || a;
      const n = Math.max(1, Math.ceil(distanceMeters(a, b) / stepM));
      for (let k = 0; k < n; k++) {
        const t = tileOf(a.lat + ((b.lat - a.lat) * k) / n, a.lng + ((b.lng - a.lng) * k) / n, z);
        for (let dx = -1; dx <= 1; dx++) {
          for (let dy = -1; dy <= 1; dy++) {
            const key = `${t.x + dx}/${t.y + dy}`;
            if (seen.has(key)) continue;
            seen.add(key);
            level.push({ z, x: t.x + dx, y: t.y + dy });
          }
        }
      }
    }
    if (out.length + level.length > max) break;
    out.push(...level);
  }
  return out;
}

export function tileUrl({ z, x, y }) {
  return IGN_TILES.replace("{z}", z).replace("{x}", x).replace("{y}", y);
}

/** Itinéraire { path, leg } → texte JSON (les LatLng de gmaps-compat ont un toJSON). */
export function serializeRoute(route, destination, now = Date.now()) {
  return JSON.stringify({ savedAt: now, destination: readLatLng(destination), path: route.path, leg: route.leg, warnings: route.warnings, mode: route.mode });
}

/** Itinéraire gardé s'il a moins de MAX_AGE_MS, sinon null. */
export function parseSavedRoute(text, now = Date.now()) {
  try {
    const s = JSON.parse(text);
    if (!s || !Array.isArray(s.path) || !s.leg || now - s.savedAt > MAX_AGE_MS) return null;
    return s;
  } catch {
    return null;
  }
}

export function loadSavedRoute(storage = globalThis.localStorage) {
  try {
    return parseSavedRoute(storage?.getItem(ROUTE_KEY));
  } catch {
    return null;
  }
}

async function fetchTiles(tiles) {
  if (!globalThis.caches) return 0;
  const cache = await caches.open(TILE_CACHE);
  let ok = 0;
  let next = 0;
  const worker = async () => {
    while (next < tiles.length) {
      const url = tileUrl(tiles[next++]);
      try {
        if (await cache.match(url)) continue; // recalcul en route : seules les tuiles nouvelles (forfait data)
        const res = await fetch(url, { mode: "cors" });
        if (res.ok) {
          await cache.put(url, res);
          ok++;
        }
      } catch {
        /* réseau perdu en cours : on garde ce qui est déjà téléchargé */
      }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  return ok;
}

let saving = 0;

/** À appeler après un calcul réussi. Ne bloque pas l'affichage ; n'échoue jamais. */
export async function saveRouteOffline(route, destination) {
  const ticket = ++saving;
  try {
    globalThis.localStorage?.setItem(ROUTE_KEY, serializeRoute(route, destination));
  } catch {
    /* stockage plein ou interdit : le guidage continue quand même */
  }
  if (globalThis.navigator?.connection?.saveData) return 0; // l'utilisateur économise ses données
  await new Promise((r) => setTimeout(r, 5000)); // laisse d'abord la carte et les annonces se charger
  if (ticket !== saving) return 0; // un autre itinéraire a été demandé entre-temps
  cacheAppItself();
  // Tuiles IGN : la carte ne les affiche qu'en France (gmaps-compat.js)
  return fetchTiles(tilesForPath(route.path.map(readLatLng).filter((p) => p && enFrance(p))));
}

/**
 * Première ouverture : la page et ses fichiers ont été chargés avant que le service worker prenne la
 * main, ils ne sont donc pas en mémoire. On les redemande une fois à travers lui (public/sw.js les garde).
 */
function cacheAppItself() {
  if (!globalThis.navigator?.serviceWorker?.controller || !globalThis.performance) return;
  const urls = new Set([location.href.split("#")[0]]);
  for (const e of performance.getEntriesByType("resource")) {
    if (e.name.startsWith(location.origin)) urls.add(e.name);
  }
  urls.forEach((u) => fetch(u).catch(() => {}));
}

/** Arrivée ou « Arrêter » : itinéraire et tuiles effacés (place limitée sur le téléphone). */
export function clearSavedRoute() {
  saving++;
  globalThis.caches?.delete(TILE_CACHE).catch(() => {});
  try {
    globalThis.localStorage?.removeItem(ROUTE_KEY);
  } catch {
    /* rien à effacer */
  }
}
