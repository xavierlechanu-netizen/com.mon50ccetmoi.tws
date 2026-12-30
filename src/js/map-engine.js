/**
 * map-engine.js — Services cartographiques souverains (sans Google).
 *
 *   Itinéraires   : IGN Géoplateforme (moteur bdtopo-pgr), autoroutes interdites ; hors de France, notre Valhalla
 *   Géocodage     : IGN Géoplateforme (adresses BAN + lieux)
 *   Autocomplétion: IGN Géoplateforme
 *
 * Aucune clé API. Ce module ne touche pas au DOM : il est testé dans tests/map-engine.test.js.
 */

export const IGN_BASE = "https://data.geopf.fr";
// Plan IGN (fond de carte) ; aussi téléchargé le long de l'itinéraire pour rouler sans réseau (offline-route.js)
export const IGN_TILES =
  `${IGN_BASE}/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0` +
  "&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&STYLE=normal&TILEMATRIXSET=PM&FORMAT=image/png" +
  "&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}";

const EARTH_RADIUS_M = 6378137; // même rayon que Google Maps (computeDistanceBetween)

// Vitesse maximale par type de véhicule (m/s) : les durées IGN sont calculées pour une voiture.
export const SPEED_CAP_MS = {
  DRIVING: 45 / 3.6, // 50 cc et voitures sans permis : 45 km/h
  BICYCLING: 20 / 3.6, // vélo / trottinette
  WALKING: 5 / 3.6,
};

const toRad = (d) => (d * Math.PI) / 180;
const toDeg = (r) => (r * 180) / Math.PI;

/** Lit {lat,lng} depuis un objet Google (lat()), Leaflet/litéral (lat) ou un tableau [lat,lng]. */
export function readLatLng(p) {
  if (!p) return null;
  if (Array.isArray(p)) return { lat: Number(p[0]), lng: Number(p[1]) };
  const lat = typeof p.lat === "function" ? p.lat() : p.lat;
  const lng = typeof p.lng === "function" ? p.lng() : p.lng !== undefined ? p.lng : p.lon;
  if (typeof lat !== "number" || typeof lng !== "number" || Number.isNaN(lat) || Number.isNaN(lng)) return null;
  return { lat, lng };
}

/** Distance orthodromique en mètres. */
export function distanceMeters(a, b) {
  const p = readLatLng(a);
  const q = readLatLng(b);
  if (!p || !q) return NaN;
  const dLat = toRad(q.lat - p.lat);
  const dLng = toRad(q.lng - p.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(p.lat)) * Math.cos(toRad(q.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Cap en degrés (0 = nord, 90 = est) de a vers b. */
export function bearingDeg(a, b) {
  const p = readLatLng(a);
  const q = readLatLng(b);
  const y = Math.sin(toRad(q.lng - p.lng)) * Math.cos(toRad(q.lat));
  const x = Math.cos(toRad(p.lat)) * Math.sin(toRad(q.lat)) -
    Math.sin(toRad(p.lat)) * Math.cos(toRad(q.lat)) * Math.cos(toRad(q.lng - p.lng));
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

/** Décode une polyline encodée (format Google / OSRM, précision 5). */
export function decodePolyline(str, precision = 5) {
  const factor = 10 ** precision;
  const out = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  while (index < str.length) {
    for (const axis of [0, 1]) {
      let result = 0;
      let shift = 0;
      let byte;
      do {
        byte = str.charCodeAt(index++) - 63;
        result |= (byte & 0x1f) << shift;
        shift += 5;
      } while (byte >= 0x20);
      const delta = result & 1 ? ~(result >> 1) : result >> 1;
      if (axis === 0) lat += delta;
      else lng += delta;
    }
    out.push({ lat: lat / factor, lng: lng / factor });
  }
  return out;
}

/**
 * Équivalent de google.maps.geometry.poly.isLocationOnEdge :
 * vrai si le point est à moins de `toleranceDeg` degrés d'un segment du tracé.
 */
export function isNearPath(point, path, toleranceDeg = 1e-9) {
  const p = readLatLng(point);
  if (!p || !path || path.length === 0) return false;
  const pts = path.map(readLatLng).filter(Boolean);
  if (pts.length === 1) return Math.hypot(p.lat - pts[0].lat, p.lng - pts[0].lng) <= toleranceDeg;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const dx = b.lng - a.lng;
    const dy = b.lat - a.lat;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.lng - a.lng) * dx + (p.lat - a.lat) * dy) / len2));
    const d = Math.hypot(p.lng - (a.lng + t * dx), p.lat - (a.lat + t * dy));
    if (d <= toleranceDeg) return true;
  }
  return false;
}

export function formatDistance(m) {
  return m >= 1000 ? `${(m / 1000).toFixed(1).replace(".", ",")} km` : `${Math.round(m)} m`;
}

export function formatDuration(sec) {
  const min = Math.max(1, Math.round(sec / 60));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const rest = min % 60;
  return rest ? `${h} h ${String(rest).padStart(2, "0")}` : `${h} h`;
}

/** "R DE RIVOLI" → "Rue de Rivoli" (abréviations BD TOPO usuelles). */
export function prettyRoadName(raw) {
  if (!raw) return "";
  const abbr = { R: "Rue", AV: "Avenue", BD: "Boulevard", PL: "Place", QU: "Quai", RTE: "Route", CHE: "Chemin", IMP: "Impasse", ALL: "Allée", PONT: "Pont", CRS: "Cours", SQ: "Square", PAS: "Passage", RPT: "Rond-point" };
  const small = new Set(["DE", "DU", "DES", "LA", "LE", "LES", "D", "L", "AU", "AUX", "ET", "EN", "SUR", "SOUS"]);
  // Majuscule à chaque partie d'un mot composé : "SAINT-MARTIN" → "Saint-Martin", "L'HORLOGE" → "l'Horloge"
  const cap = (w) => w.split(/([-'’])/).map((part) => {
    if (part === "-" || part === "'" || part === "’") return part;
    if (small.has(part.toUpperCase()) && /['’]$/.test(w.slice(0, w.indexOf(part) + part.length + 1))) return part.toLowerCase();
    return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
  }).join("");
  const isUpper = raw === raw.toUpperCase();
  const words = raw.trim().split(/\s+/).map((w, i) => {
    const W = w.toUpperCase();
    if (i === 0 && abbr[W]) return abbr[W];
    if (!isUpper) return w;
    if (i > 0 && small.has(W)) return w.toLowerCase();
    return cap(w);
  });
  const out = words.join(" ").replace(/\b([dl]) (?=\S)/gi, (m, c) => `${c.toLowerCase()}'`);
  return out.charAt(0).toUpperCase() + out.slice(1);
}

/** Manœuvre au format Google ("turn-left"…) selon l'écart de cap en degrés (-180..180, positif = droite). */
export function maneuverFromTurn(delta) {
  const a = Math.abs(delta);
  const side = delta > 0 ? "right" : "left";
  if (a < 20) return "straight";
  if (a < 45) return `turn-slight-${side}`;
  if (a < 135) return `turn-${side}`;
  if (a < 165) return `turn-sharp-${side}`;
  return `uturn-${side}`;
}

const MANEUVER_TEXT = {
  straight: "Continuez tout droit",
  "turn-slight-left": "Serrez à gauche",
  "turn-slight-right": "Serrez à droite",
  "turn-left": "Tournez à gauche",
  "turn-right": "Tournez à droite",
  "turn-sharp-left": "Tournez franchement à gauche",
  "turn-sharp-right": "Tournez franchement à droite",
  "uturn-left": "Faites demi-tour",
  "uturn-right": "Faites demi-tour",
};

/**
 * Transforme les tronçons IGN (sans consignes) en étapes de navigation :
 * fusionne les tronçons d'une même rue et calcule le sens du virage à chaque changement de rue.
 * Durées plafonnées à la vitesse du véhicule (45 km/h pour un 50 cc).
 */
export function buildSteps(ignSteps, speedCapMs = SPEED_CAP_MS.DRIVING) {
  const groups = [];
  for (const s of ignSteps || []) {
    const coords = (s.geometry && s.geometry.coordinates) || [];
    if (coords.length === 0) continue;
    const attrs = s.attributes || {};
    const name = attrs.nom_1_droite || attrs.nom_1_gauche || attrs.cpx_toponyme_route_nommee || attrs.cpx_numero || "";
    const dist = Number(s.distance) || 0;
    const dur = Math.max(Number(s.duration) || 0, speedCapMs > 0 ? dist / speedCapMs : 0);
    const pts = coords.map((c) => ({ lat: c[1], lng: c[0] }));
    const last = groups[groups.length - 1];
    if (last && last.name === name) {
      last.path.push(...pts.slice(last.path.length && samePoint(last.path[last.path.length - 1], pts[0]) ? 1 : 0));
      last.distance += dist;
      last.duration += dur;
    } else {
      groups.push({ name, path: pts, distance: dist, duration: dur });
    }
  }

  return groups.map((g, i) => {
    let maneuver = i === 0 ? "depart" : "straight";
    if (i > 0) {
      const prev = groups[i - 1].path;
      const inBearing = headingAtEnd(prev);
      const outBearing = headingAtStart(g.path);
      if (inBearing !== null && outBearing !== null) {
        maneuver = maneuverFromTurn(((outBearing - inBearing + 540) % 360) - 180);
      }
    }
    const road = prettyRoadName(g.name);
    let instructions;
    if (i === 0) instructions = road ? `Partez par ${road}` : "Partez";
    else instructions = `${MANEUVER_TEXT[maneuver] || "Continuez"}${road ? ` sur ${road}` : ""}`;
    return {
      instructions,
      maneuver: maneuver === "depart" ? "straight" : maneuver,
      road,
      distanceMeters: Math.round(g.distance),
      durationSec: Math.round(g.duration),
      start: g.path[0],
      end: g.path[g.path.length - 1],
      path: g.path,
    };
  });
}

function samePoint(a, b) {
  return a && b && Math.abs(a.lat - b.lat) < 1e-7 && Math.abs(a.lng - b.lng) < 1e-7;
}

// Cap sur les ~25 derniers / premiers mètres (évite le bruit des micro-segments)
function headingAtEnd(path) {
  if (path.length < 2) return null;
  const end = path[path.length - 1];
  for (let i = path.length - 2; i >= 0; i--) {
    if (distanceMeters(path[i], end) >= 25 || i === 0) return bearingDeg(path[i], end);
  }
  return null;
}

function headingAtStart(path) {
  if (path.length < 2) return null;
  const start = path[0];
  for (let i = 1; i < path.length; i++) {
    if (distanceMeters(start, path[i]) >= 25 || i === path.length - 1) return bearingDeg(start, path[i]);
  }
  return null;
}

async function getJson(fetchFn, url) {
  const resp = await fetchFn(url, { headers: { Accept: "application/json" } });
  if (!resp.ok) throw new Error(`HTTP ${resp.status} sur ${url.split("?")[0]}`);
  return resp.json();
}

// 50 cc et VSP : ni autoroute ni voie rapide (R421-2). « waytype=autoroute » seul laissait passer l'A23 et la N88.
export const ROUTE_BANS = [
  { constraintType: "banned", key: "waytype", operator: "=", value: "autoroute" },
  { constraintType: "banned", key: "nature", operator: "=", value: "type_autoroutier" },
];
// Ne pas ajouter cpx_classement_administratif ici : l'IGN répond alors 404 sur presque tous les trajets.
const ROUTE_ATTRIBUTES = "nature|cpx_classement_administratif|cpx_numero|cpx_toponyme_route_nommee|nom_1_droite|nom_1_gauche";

/** Vrai si ce tronçon IGN est une autoroute ou une voie de type autoroutier. */
export function isForbiddenFor50cc(step) {
  const a = (step && step.attributes && (step.attributes.name || step.attributes)) || {};
  return /autorout/i.test(String(a.nature || "")) || /autorout/i.test(String(a.cpx_classement_administratif || ""));
}

/**
 * Itinéraire « 50 cc sécurité » de notre serveur BRouter (sovereign-core/brouter/mon50cc-securite.brf) :
 * évite routes rapides, fortes pentes et, la nuit, routes noires et forêts. Autoroutes et voies express
 * y sont interdites. Consignes tirées des virages de BRouter [index, code, sortie, distance, angle].
 */
export async function computeSafeRoute(o, d, { brouterUrl, nuit = false, aDeux = false, eviter = [], timeoutMs }, fetchFn = globalThis.fetch) {
  // Délai selon la distance : Aurec → Paris (400 km à vol d'oiseau) demande 10 à 19 s à BRouter ;
  // avec 10 s pour tous, les longs trajets partaient sur l'IGN. 22/12/2026 : Aurec → Bruges (680 km à vol d'oiseau, 22 à 37 s côté serveur)
  // coupé à 45 s dans l'appli, et le repli ne traverse pas les frontières. Plafond au-dessus du maxRunningTime (60 s) du serveur.
  if (timeoutMs == null) timeoutMs = Math.min(65000, 10000 + 0.12 * distanceMeters(o, d));
  // Nids-de-poule : 30 m de rayon, poids 20 = environ 1 km de détour au plus par trou. Sans poids, BRouter interdit la
  // zone : 23 km au lieu de 8 pour un trou sur un pont, et aucun trajet si l'arrivée est dessus (essais du 24/12/2026).
  // shortcut: 100 trous au plus (longueur de l'adresse), à revoir si les signalements deviennent nombreux
  const nogos = eviter.slice(0, 100).map((p) => `${p.lng.toFixed(5)},${p.lat.toFixed(5)},30,20`).join("|");
  const params = `lonlats=${o.lng},${o.lat}|${d.lng},${d.lat}&profile=mon50cc-securite&alternativeidx=0&format=geojson&timode=2` +
    `&profile:nuit=${nuit ? 1 : 0}&profile:a_deux=${aDeux ? 1 : 0}` + (nogos && `&nogos=${nogos}`);
  const ctrl = typeof AbortController === "function" ? new AbortController() : null;
  const timer = ctrl && setTimeout(() => ctrl.abort(), timeoutMs);
  let data;
  try {
    const resp = await fetchFn(`${brouterUrl}?${params}`, { signal: ctrl?.signal });
    if (!resp.ok) throw new Error(`BRouter HTTP ${resp.status}`);
    data = await resp.json();
  } finally {
    if (timer) clearTimeout(timer);
  }
  const f = data && data.features && data.features[0];
  const coords = f && f.geometry && f.geometry.coordinates;
  if (!Array.isArray(coords) || coords.length < 2) throw new Error("Aucun itinéraire");
  const path = coords.map((c) => ({ lat: c[1], lng: c[0] }));
  const cap = SPEED_CAP_MS.DRIVING;
  const hints = (f.properties.voicehints || []).filter((h) => h[0] > 0 && h[0] < path.length - 1);
  const cuts = [0, ...hints.map((h) => h[0]), path.length - 1];
  const steps = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    const part = path.slice(cuts[i], cuts[i + 1] + 1);
    let dist = 0;
    for (let k = 1; k < part.length; k++) dist += distanceMeters(part[k - 1], part[k]);
    const h = hints[i - 1];
    let maneuver = "straight";
    let instructions = i === 0 ? "Partez" : "Continuez tout droit";
    if (h && h[2] > 0) {
      maneuver = "roundabout-right";
      instructions = `Au rond-point, prenez la ${h[2] === 1 ? "1re" : `${h[2]}e`} sortie`;
    } else if (h) {
      // Sens du virage mesuré sur le tracé, comme pour l'IGN (l'angle BRouter peut dépasser ±180°)
      const inB = headingAtEnd(path.slice(cuts[i - 1], cuts[i] + 1));
      const outB = headingAtStart(part);
      if (inB !== null && outB !== null) maneuver = maneuverFromTurn(((outB - inB + 540) % 360) - 180);
      instructions = MANEUVER_TEXT[maneuver] || "Continuez";
    }
    steps.push({
      instructions,
      maneuver,
      road: "",
      distanceMeters: Math.round(dist),
      durationSec: Math.round(dist / cap),
      start: part[0],
      end: part[part.length - 1],
      path: part,
    });
  }
  const distance = Number(f.properties["track-length"]) || steps.reduce((s, x) => s + x.distanceMeters, 0);
  return { distanceMeters: Math.round(distance), durationSec: Math.round(distance / cap), path, steps, engine: "brouter" };
}

// France métropolitaine (lng, lat), contour grossier : sert à choisir le moteur, pas à faire une frontière.
// shortcut: erreur possible de quelques km à la frontière, à affiner si un trajet frontalier tombe du mauvais côté.
const FRANCE_POLYGONS = [
  [[-1.8, 43.35], [-1.3, 46.2], [-4.9, 48.4], [-1.9, 49.7], [1.6, 50.95], [2.55, 51.1], [3.2, 50.78], [3.6, 50.4], [4.2, 50.27],
    [4.8, 50.15], [4.85, 49.95], [5.4, 49.55], [5.8, 49.5], [6.4, 49.45], [7.05, 49.15], [8.2, 48.97], [7.8, 48.0], [7.55, 47.55],
    [7.0, 47.4], [6.9, 47.3], [6.1, 46.2], [6.8, 46.1], [7.1, 45.5], [7.0, 45.1], [7.2, 44.2], [7.6, 43.8], [6.0, 42.9],
    [3.1, 42.4], [1.7, 42.45], [0.7, 42.8], [-0.7, 42.9]],
  [[8.5, 41.35], [9.6, 41.9], [9.55, 43.05], [8.6, 42.4]], // Corse
];

// Suisse (lng, lat), tracée un peu au-delà de la frontière côté France pour n'oublier aucune commune suisse : les 3 187 392 adresses
// du registre swisstopo sont dedans (24/12/2026). Large côté Allemagne, Autriche et Italie, que l'appli ne sert pas.
const SUISSE_POLYGON = [
  [5.94, 46.11], [5.94, 46.24], [6.08, 46.26], [6.1, 46.37], [6.04, 46.39], [6.04, 46.48], [6.09, 46.56], [6.13, 46.62], [6.2, 46.67],
  [6.3, 46.71], [6.38, 46.76], [6.42, 46.84], [6.42, 46.99], [6.6, 47.02], [6.66, 47.07], [6.72, 47.12], [6.8, 47.16], [6.87, 47.22],
  [6.91, 47.27], [6.96, 47.31], [6.85, 47.34], [6.85, 47.39], [6.89, 47.43], [6.96, 47.52], [7.25, 47.52], [7.27, 47.46], [7.38, 47.46],
  [7.41, 47.52], [7.49, 47.58], [7.54, 47.61], [7.6, 47.62], [7.6, 47.9], [10.6, 47.9], [10.6, 45.75], [7.15, 45.75], [7.06, 45.84],
  [7.03, 45.95], [6.98, 46.0], [6.92, 46.02], [6.87, 46.05], [6.87, 46.1], [6.77, 46.12], [6.77, 46.2], [6.84, 46.26], [6.82, 46.27],
  [6.78, 46.3], [6.75, 46.35], [6.77, 46.41], [6.7, 46.43], [6.5, 46.43], [6.35, 46.41], [6.28, 46.39], [6.24, 46.34], [6.27, 46.32],
  [6.31, 46.27], [6.335, 46.25], [6.335, 46.22], [6.31, 46.19], [6.25, 46.16], [6.2, 46.13], [6.15, 46.11],
];

function dansPolygone(p, poly) {
  let dedans = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > p.lat !== yj > p.lat && p.lng < ((xj - xi) * (p.lat - yi)) / (yj - yi) + xi) dedans = !dedans;
  }
  return dedans;
}

/** Vrai en Suisse et juste au bord de sa frontière. */
export function enSuisse(p) {
  return dansPolygone(p, SUISSE_POLYGON);
}

/** Vrai si le point est en France métropolitaine (IGN et BRouter couvrent ce territoire). */
export function enFrance(p) {
  return FRANCE_POLYGONS.some((poly) => dansPolygone(p, poly));
}

// Pays servis par nos propres serveurs (Valhalla, tuiles, Photon). bbox [sud, ouest, nord, est].
// photon : chemin Caddy du Photon de ce pays (un Photon par pays, null tant que son index n'est pas en ligne).
// shortcut: rectangles (le Luxembourg passe avant la Belgique qui le recouvre), la Belgique recouvre un peu la France, le Luxembourg l'Allemagne ; sans conséquence pour choisir un fond de carte.
export const PAYS_SERVIS = [
  { code: "lu", nom: "Luxembourg", bbox: [49.4, 5.7, 50.2, 6.55], tuiles: "luxembourg.pmtiles", photon: "photon/lu", valhalla: "valhalla/lu" },
  { code: "be", nom: "Belgique", bbox: [49.45, 2.5, 51.55, 6.45], tuiles: "belgique.pmtiles", photon: "photon/be", valhalla: "valhalla/be" },
  { code: "ch", nom: "Suisse", bbox: [45.8, 5.9, 47.9, 10.5], tuiles: "suisse.pmtiles", photon: "photon/ch", valhalla: "valhalla/ch" },
];

/** Pays servi par nos serveurs où se trouve ce point (hors de France), sinon null. */
export function paysServi(p) {
  return paysCandidats(p)[0] || null;
}

/** Tous les pays servis dont le rectangle contient ce point (Arlon est dans celui du Luxembourg et dans celui de la Belgique). */
export function paysCandidats(p) {
  if (!p || enFrance(p)) return [];
  return PAYS_SERVIS.filter((x) => p.lat >= x.bbox[0] && p.lat <= x.bbox[2] && p.lng >= x.bbox[1] && p.lng <= x.bbox[3]);
}

function photonToPlace(f) {
  const [lng, lat] = f.geometry.coordinates;
  const p = f.properties || {};
  const rue = [p.street, p.housenumber].filter(Boolean).join(" ");
  const ville = [p.postcode, p.city].filter(Boolean).join(" ");
  const label = [p.name && p.name !== p.street ? p.name : "", rue, ville, p.country].filter(Boolean).join(", ");
  const components = [];
  if (p.housenumber) components.push({ long_name: p.housenumber, short_name: p.housenumber, types: ["street_number"] });
  if (p.street || p.name) components.push({ long_name: p.street || p.name, short_name: p.street || p.name, types: ["route"] });
  if (p.city) components.push({ long_name: p.city, short_name: p.city, types: ["locality", "political"] });
  if (p.postcode) components.push({ long_name: p.postcode, short_name: p.postcode, types: ["postal_code"] });
  if (p.country) components.push({ long_name: p.country, short_name: p.countrycode || p.country, types: ["country", "political"] });
  // adresse : rue, ou numéro sans nom de lieu (adresse pure) ; un lieu nommé (musée, garage…) reste un lieu même avec un numéro.
  // Les registres officiels remplacent les adresses quand ils répondent (osm_id peut être « be:123 »).
  const adresse = p.osm_key === "highway" || Boolean(p.housenumber && (!p.name || p.name === p.street || p.osm_key === "place"));
  return { lat, lng, label, name: p.name || label, placeId: String(p.osm_id || `${lat},${lng}`), type: p.type || "", adresse, addressComponents: components,
    ...((p.osm_value === "station" || p.osm_value === "halt") && { gare: true }) };
}

/**
 * Adresses des registres officiels (notre serveur, même format que Photon) : dans un pays servi, ceux des pays candidats de `near` en parallèle ;
 * depuis la France, un seul registre à la fois (be, lu, ch), on s'arrête au premier qui répond.
 * Ne rejette jamais : réponse non 200, délai dépassé, JSON invalide ou vide = « registres indisponibles » (on renvoie []).
 * Ni la saisie ni la position ne sont écrites nulle part.
 */
async function adressesOfficielles(opts, q, limit, fetchFn, timeoutMs = 5000) {
  if (!opts.photonUrl) return [];
  const near = readLatLng(opts.near);
  const params = new URLSearchParams({ q, limit: String(limit) });
  if (near) { params.set("lat", String(near.lat)); params.set("lon", String(near.lng)); }
  const pays = paysCandidats(near);
  const fin = Date.now() + timeoutMs; // un seul budget de temps, même pays après pays
  const un = async (x) => {
    const ctrl = typeof AbortController === "function" ? new AbortController() : null;
    const timer = ctrl && setTimeout(() => ctrl.abort(), Math.max(1, fin - Date.now()));
    try {
      const resp = await fetchFn(`${opts.photonUrl}/api/v1/adresses/${x.code}?${params}`, { headers: { Accept: "application/json" }, signal: ctrl?.signal });
      if (!resp.ok) return [];
      const data = await resp.json();
      return (data.features || []).filter((f) => f && f.geometry && Array.isArray(f.geometry.coordinates)).map(photonToPlace);
    } catch {
      return [];
    } finally {
      if (timer) clearTimeout(timer);
    }
  };
  if (pays.length) return (await Promise.all(pays.map(un))).flat();
  // Hors pays servi (depuis la France) : une requête à la fois, on s'arrête au premier pays qui répond (le serveur n'admet que 4 recherches en même temps)
  for (const x of PAYS_SERVIS) {
    if (Date.now() >= fin) break;
    const r = await un(x);
    if (r.length) return r;
  }
  return [];
}

/** Villes de Photon portant le nom tapé, puis adresses officielles, puis autres lieux de Photon sans rue ni numéro. Registres vides : Photon tel quel. */
function fusionner(q, photon, officielles) {
  if (!officielles.length) return photon;
  return [...photon.filter((x) => estVille(x, q)), ...officielles, ...photon.filter((x) => !estVille(x, q) && !x.adresse)];
}

/** Dans un pays servi : Photon et registres en parallèle. null si `near` n'est pas dans un pays servi. Photon en panne : les registres seuls. */
async function rechercheLocale(opts, q, limit, fetchFn) {
  const near = readLatLng(opts.near);
  if (!opts.photonUrl || !paysCandidats(near).some((x) => x.photon)) return null;
  const [ph, off] = await Promise.allSettled([
    photonSearch(opts, new URLSearchParams({ q, limit: String(limit) }), false, fetchFn),
    adressesOfficielles(opts, q, limit, fetchFn),
  ]);
  const officielles = off.status === "fulfilled" ? off.value : [];
  if (ph.status === "rejected" && !officielles.length) throw ph.reason;
  return fusionner(q, ph.status === "fulfilled" ? ph.value || [] : [], officielles).slice(0, limit);
}

/** Un appel à un Photon. « Bruxelles 1000 » : les grandes villes n'y ont pas de code postal ; si aucune ville ne sort, on redemande sans lui. */
async function lieuxPhoton(url, params, fetchFn) {
  const chercher = async (p) => ((await getJson(fetchFn, `${url}?${p}`)).features || []).map(photonToPlace);
  const q = params.get("q") || "";
  const nom = sansCodeEtranger(q);
  const lieux = await chercher(params);
  if (nom === q || !nomDeLieu(q) || lieux.some((x) => estVille(x, q))) return lieux;
  const sansCode = new URLSearchParams(params);
  sansCode.set("q", nom);
  return [...(await chercher(sansCode).catch(() => [])).filter((x) => estVille(x, q)), ...lieux];
}

/** Recherche (ou adresse la plus proche si `reverse`) chez notre Photon, si `near` est dans un pays qu'il sert. Sinon null. */
async function photonSearch(opts, params, reverse, fetchFn) {
  const near = readLatLng(opts.near);
  const candidats = paysCandidats(near).filter((x) => x.photon);
  if (!opts.photonUrl || !candidats.length) return null;
  params.set("lang", "fr");
  if (!reverse) { params.set("lat", String(near.lat)); params.set("lon", String(near.lng)); }
  // Pays qui se recouvrent : le premier qui trouve quelque chose gagne
  for (const pays of candidats) {
    const lieux = await lieuxPhoton(`${opts.photonUrl}/${pays.photon}/${reverse ? "reverse" : "api"}`, params, fetchFn);
    if (lieux.length) return lieux;
  }
  return [];
}

/**
 * Depuis la France (ou partout ailleurs), quand l'IGN ne trouve rien de convaincant : on demande aux Photon de
 * Belgique, Luxembourg et Suisse en parallèle, sans biais de position. Une panne de l'un laisse les autres.
 */
async function photonPartout(opts, q, limit, fetchFn) {
  if (!opts.photonUrl) return [];
  const params = new URLSearchParams({ q, limit: String(limit), lang: "fr" });
  const parts = await Promise.all(PAYS_SERVIS.filter((x) => x.photon).map((x) =>
    lieuxPhoton(`${opts.photonUrl}/${x.photon}/api`, params, fetchFn).catch(() => [])));
  return parts.flat();
}

/**
 * Depuis la France : Photon des trois pays interrogé en parallèle. Si l'IGN est faible, les registres sont aussi appelés (un à la fois, arrêt au premier
 * qui répond) ; sinon seulement si Photon trouve une vraie ville de ce nom. Si les registres répondent, les rues de Photon sont écartées.
 */
async function ailleursPartout(opts, q, limit, fetchFn, faible) {
  let photon;
  let off = [];
  if (faible) [photon, off] = await Promise.all([photonPartout(opts, q, limit, fetchFn), adressesOfficielles(opts, q, limit, fetchFn)]);
  else { // IGN convaincant : les registres seulement si Photon trouve une vraie ville de ce nom à l'étranger (Mouscron)
    photon = await photonPartout(opts, q, limit, fetchFn);
    if (photon.some((x) => estVille(x, q))) off = await adressesOfficielles(opts, q, limit, fetchFn);
  }
  return { off, autres: off.length ? photon.filter((x) => !x.adresse) : photon };
}

const norm = (s) => sans(s).replace(/[^a-z0-9]+/g, " ").trim();
/** « Liège 4000 » → « Liège » : code postal belge, suisse ou luxembourgeois (4 chiffres ; la France en a 5). */
const sansCodeEtranger = (q) => q.trim().replace(/^\d{4}\s+|\s+\d{4}$/g, "");
/** « Mouscron » : un nom de lieu court (ni chiffre, ni plus de 2 mots), pas une adresse. */
const nomDeLieu = (q) => !/\d/.test(sansCodeEtranger(q)) && sansCodeEtranger(q).split(/\s+/).length <= 2;
/** Ville d'un Photon qui porte ce nom : elle passe avant les rues françaises du même nom (Mouscron, Tourcoing). */
const estVille = (x, q) => x.type === "city" && norm(x.name).startsWith(norm(sansCodeEtranger(q)));

// Types de manœuvre Valhalla → format Google. Les autres (départ, arrivée, tout droit…) : « straight ».
const VALHALLA_MANEUVER = {
  9: "turn-slight-right", 10: "turn-right", 11: "turn-sharp-right", 12: "uturn-right",
  13: "uturn-left", 14: "turn-sharp-left", 15: "turn-left", 16: "turn-slight-left",
  26: "roundabout-right", 27: "roundabout-right",
};

/**
 * Itinéraire hors de France : notre Valhalla (sovereign-core/, tuiles BE, LU, CH), costing « motor_scooter »
 * qui exclut autoroutes et voies rapides, 45 km/h. Aucun repli : l'IGN ne couvre pas ces pays et
 * aucun serveur public ne sait exclure les autoroutes.
 */
export async function computeValhallaRoute(o, d, { valhallaUrl, timeoutMs = 20000 }, fetchFn = globalThis.fetch) {
  const json = {
    locations: [{ lat: o.lat, lon: o.lng }, { lat: d.lat, lon: d.lng }],
    costing: "motor_scooter",
    costing_options: { motor_scooter: { top_speed: 45, use_primary: 0.3 } },
    directions_options: { language: "fr-FR", units: "kilometers" },
  };
  const ctrl = typeof AbortController === "function" ? new AbortController() : null;
  const timer = ctrl && setTimeout(() => ctrl.abort(), timeoutMs);
  let data;
  try {
    const resp = await fetchFn(`${valhallaUrl}?json=${encodeURIComponent(JSON.stringify(json))}`, { signal: ctrl?.signal });
    if (!resp.ok) throw new Error(resp.status === 400 ? "Aucun itinéraire" : `Valhalla HTTP ${resp.status}`);
    data = await resp.json();
  } finally {
    if (timer) clearTimeout(timer);
  }
  const leg = data && data.trip && data.trip.legs && data.trip.legs[0];
  if (!leg || !leg.shape) throw new Error("Aucun itinéraire");
  const path = decodePolyline(leg.shape, 6);
  const cap = SPEED_CAP_MS.DRIVING;
  const steps = (leg.maneuvers || []).map((m) => {
    const part = path.slice(m.begin_shape_index, m.end_shape_index + 1);
    const dist = Math.round((m.length || 0) * 1000);
    return {
      instructions: m.instruction || "Continuez",
      maneuver: VALHALLA_MANEUVER[m.type] || "straight",
      road: (m.street_names && m.street_names[0]) || "",
      distanceMeters: dist,
      durationSec: Math.round(dist / cap),
      start: part[0],
      end: part[part.length - 1],
      path: part,
    };
  });
  const distance = Math.round(((data.trip.summary && data.trip.summary.length) || 0) * 1000);
  return { distanceMeters: distance, durationSec: Math.round(distance / cap), path, steps, engine: "valhalla" };
}

/**
 * Itinéraire. En 50 cc/VSP, d'abord le trajet le plus sûr (BRouter, si opts.brouterUrl : cartes de France, Belgique, Luxembourg, Suisse).
 * Sinon, en France l'IGN ; hors de France (opts.valhallaUrl) le Valhalla du pays, sans autre repli.
 * Hors piéton, autoroutes et voies rapides sont toujours interdites, sans option pour les rouvrir ;
 * un tronçon interdit dans la réponse IGN fait refuser tout l'itinéraire.
 * @returns {Promise<{distanceMeters:number, durationSec:number, path:{lat,lng}[], steps:object[]}>}
 */
export async function computeRoute(origin, destination, opts = {}, fetchFn = globalThis.fetch) {
  const o = readLatLng(origin);
  const d = readLatLng(destination);
  if (!o || !d) throw new Error("Départ ou arrivée invalide");
  const mode = opts.mode || "DRIVING";
  if (mode === "DRIVING" && opts.brouterUrl) {
    try {
      return await computeSafeRoute(o, d, opts, fetchFn);
    } catch (e) {
      console.warn("[Carte] Itinéraire sécurité indisponible, repli :", e.message);
      // L'écran doit le dire : l'IGN ou Valhalla évitent les autoroutes, pas les routes dangereuses.
      return { ...(await computeRoute(o, d, { ...opts, brouterUrl: null }, fetchFn)), repliSecurite: true };
    }
  }
  if (mode === "DRIVING" && opts.valhallaUrl && !(enFrance(o) && enFrance(d))) {
    // Hors de France, BRouter ayant échoué : le Valhalla du pays, seul (l'IGN ne couvre pas, aucun serveur public ne sait exclure les autoroutes).
    const dArrivee = paysCandidats(d);
    const communs = paysCandidats(o).filter((x) => dArrivee.includes(x));
    if (!communs.length) throw new Error("Aucun itinéraire : hors de France, seuls les trajets dans un même pays (Belgique, Luxembourg, Suisse) sont possibles");
    let derniere;
    for (const pays of communs) { // pays qui se recouvrent (Arlon) : le suivant prend le relais si le premier n'a pas de route
      try {
        return await computeValhallaRoute(o, d, { ...opts, valhallaUrl: `${opts.valhallaUrl}/${pays.valhalla}/route` }, fetchFn);
      } catch (e) { derniere = e; }
    }
    throw derniere;
  }
  const params = new URLSearchParams({
    resource: "bdtopo-pgr",
    start: `${o.lng},${o.lat}`,
    end: `${d.lng},${d.lat}`,
    profile: mode === "WALKING" ? "pedestrian" : "car",
    optimization: "fastest",
    getSteps: "true",
    geometryFormat: "geojson",
    waysAttributes: ROUTE_ATTRIBUTES,
  });
  const motorized = mode !== "WALKING";
  if (motorized) {
    params.set("constraints", ROUTE_BANS.map((c) => JSON.stringify(c)).join("|"));
  }
  const data = await getJson(fetchFn, `${IGN_BASE}/navigation/itineraire?${params}`);
  if (!data || !data.geometry || !Array.isArray(data.geometry.coordinates)) throw new Error("Aucun itinéraire");

  const cap = SPEED_CAP_MS[mode] || SPEED_CAP_MS.DRIVING;
  const ignSteps = (data.portions || []).flatMap((p) => p.steps || []);
  if (motorized && ignSteps.some(isForbiddenFor50cc)) throw new Error("Aucun itinéraire autorisé aux 50 cc");
  const steps = buildSteps(ignSteps, cap);
  const path = data.geometry.coordinates.map((c) => ({ lat: c[1], lng: c[0] }));
  const distance = Number(data.distance) || steps.reduce((s, x) => s + x.distanceMeters, 0);
  const duration = steps.length
    ? steps.reduce((s, x) => s + x.durationSec, 0)
    : Math.max(Number(data.duration) || 0, distance / cap);
  return { distanceMeters: Math.round(distance), durationSec: Math.round(duration), path, steps };
}

function featureToPlace(f) {
  const [lng, lat] = f.geometry.coordinates;
  const p = f.properties || {};
  const ctx = String(p.context || "").split(",").map((s) => s.trim());
  const components = [];
  if (p.housenumber) components.push({ long_name: p.housenumber, short_name: p.housenumber, types: ["street_number"] });
  if (p.street || p.name) components.push({ long_name: p.street || p.name, short_name: p.street || p.name, types: ["route"] });
  if (p.city) components.push({ long_name: p.city, short_name: p.city, types: ["locality", "political"] });
  if (p.postcode) components.push({ long_name: p.postcode, short_name: p.postcode, types: ["postal_code"] });
  if (ctx[0]) components.push({ long_name: ctx[1] || ctx[0], short_name: ctx[0], types: ["administrative_area_level_2", "political"] });
  if (ctx[2]) components.push({ long_name: ctx[2], short_name: ctx[2], types: ["administrative_area_level_1", "political"] });
  components.push({ long_name: "France", short_name: "FR", types: ["country", "political"] });
  return {
    lat,
    lng,
    label: p.label || p.name || "",
    name: p.name || p.label || "",
    placeId: p.id || `${lat},${lng}`,
    type: p.type || "",
    addressComponents: components,
  };
}

const sans = (t) => String(t || "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const mots = (t) => sans(t).split(/[^a-z0-9]+/).filter(Boolean);

/* Gares officielles (BE, LU, CH) : fichier fabriqué par scripts/build-gares-geojson.js, cherché sur place. */
const MOT_GARE = /^(gare|station|bahnhof|halte)$/;
const PAYS_GARE = { be: "Belgique", lu: "Luxembourg", ch: "Suisse" };
let listeGares = null;

/** Les mots qui désignent la gare (« gare de Namur » → namur) ; vide si la saisie ne demande pas une gare. */
function motsDeGare(q) {
  const m = mots(q);
  return m.some((x) => MOT_GARE.test(x)) ? m.filter((x) => !MOT_GARE.test(x) && !["de", "d", "du", "la"].includes(x)) : [];
}

async function garesOfficielles(q, near, fetchFn) {
  const cherche = motsDeGare(q);
  if (!cherche.length) return [];
  // Chargé au premier besoin ; un échec n'est pas gardé, la recherche continue sans les gares
  listeGares ||= getJson(fetchFn, "/data/gares.json").then((d) => (Array.isArray(d) ? d : Promise.reject(new Error("gares"))));
  let liste;
  try { liste = await listeGares; } catch { listeGares = null; return []; }
  const p = readLatLng(near);
  const loin = (g) => (p ? distanceMeters(p, { lat: g[4], lng: g[5] }) : 0);
  // « Bern » avant « Gümligen » (commune Muri bei Bern), « Luxembourg, Gare Centrale » avant « Bruxelles-Luxembourg »
  const tape = cherche.join(" ");
  const rang = (g) => { const n = mots(g[1]).join(" "); return n === tape ? 0 : n.startsWith(`${tape} `) ? 1 : 2; };
  return liste
    .filter((g) => { const noms = mots(`${g[1]} ${g[2]} ${g[3]}`); return cherche.every((m) => noms.some((n) => n.startsWith(m))); })
    // le nom tapé d'abord, puis le plus court (« Bern » avant « Bern Wankdorf »), puis le plus proche
    .sort((a, b) => rang(a) - rang(b) || mots(a[1]).length - mots(b[1]).length || loin(a) - loin(b))
    .slice(0, 3)
    .map(([pays, nom, autre, , lat, lng], i) => ({
      lat, lng, name: nom, placeId: `gare:${pays}:${i}`, type: "gare", gare: true,
      label: `${autre ? `${nom} / ${autre}` : nom} (gare), ${PAYS_GARE[pays]}`,
      addressComponents: [{ long_name: nom, short_name: nom, types: ["route"] }, { long_name: PAYS_GARE[pays], short_name: pays.toUpperCase(), types: ["country", "political"] }],
    }));
}

/** Gares officielles devant, sauf si l'IGN (`francais`, ses libellés) connaît déjà ce lieu ; les gares de Photon sont alors écartées. */
function placerGares(q, gares, liste, francais = []) {
  if (!gares.length) return liste;
  const autres = liste.filter((x) => !x.gare);
  const connu = francais.some((l) => mots(l)[0] === "gare" && motsDeGare(q).every((m) => sans(l).includes(m)));
  return connu ? [...autres, ...gares] : [...gares, ...autres];
}

/** Géocodage d'une adresse ou d'un lieu (France). */
export async function geocodeAddress(query, opts = {}, fetchFn = globalThis.fetch) {
  const q = String(query || "").trim();
  if (q.length < 3) return [];
  const [ailleurs, gares] = await Promise.all([rechercheLocale(opts, q, opts.limit || 5, fetchFn), garesOfficielles(q, opts.near, fetchFn)]);
  if (ailleurs) return placerGares(q, gares, ailleurs).slice(0, opts.limit || 5);
  const params = new URLSearchParams({ q, limit: String(opts.limit || 5) });
  const near = readLatLng(opts.near);
  if (near) {
    params.set("lat", String(near.lat));
    params.set("lon", String(near.lng));
  }
  const data = await getJson(fetchFn, `${IGN_BASE}/geocodage/search?${params}`);
  // « Saint-Flour » : l'IGN met d'abord une rue « Saint Flour » d'Ardèche ; la commune de ce nom passe devant
  const isTown = (f) => f.properties?.type === "municipality" && norm(f.properties.name) === norm(q);
  const places = (data.features || []).sort((a, b) => isTown(b) - isTown(a)).map(featureToPlace);
  // Adresse belge ou suisse tapée depuis la France : l'IGN ne trouve rien, ou presque (score faible)
  const meilleur = Math.max(0, ...(data.features || []).map((x) => x.properties?.score || 0));
  // « Wetstraat 16 Bruxelles », « rue de Hollerich » : l'IGN répond par des « Rue de Bruxelles » ou « Rue de… » de score élevé ; un mot long de la saisie
  // qu'aucun de ses résultats ne contient (wetstraat, hollerich) montre que ce n'est pas la bonne adresse.
  const etiquettes = (data.features || []).map((x) => sans(`${x.properties?.label} ${x.properties?.name}`)).join(" ");
  const motInconnu = sans(q).split(/[^a-z0-9]+/).some((m) => m.length >= 6 && !/\d/.test(m) && !etiquettes.includes(m));
  const faible = !places.length || meilleur < 0.6 || motInconnu;
  // « Mouscron » : l'IGN ne connaît que des rues de ce nom (score 0,7), jamais la ville belge. Sans commune française de ce nom, on la cherche aussi.
  const { off, autres } = faible || (nomDeLieu(q) && !(data.features || []).some(isTown)) ? await ailleursPartout(opts, q, 3, fetchFn, faible) : { off: [], autres: [] };
  const liste = [...autres.filter((x) => estVille(x, q)), ...off, ...places, ...(faible ? autres.filter((x) => !estVille(x, q)) : [])];
  return placerGares(q, gares, liste, places.map((x) => x.label));
}

/** Adresse la plus proche d'un point. */
export async function reverseGeocode(point, fetchFn = globalThis.fetch, opts = {}) {
  const p = readLatLng(point);
  if (!p) return [];
  const ailleurs = await photonSearch({ ...opts, near: p }, new URLSearchParams({ lat: String(p.lat), lon: String(p.lng), limit: "1" }), true, fetchFn);
  if (ailleurs) return ailleurs;
  const params = new URLSearchParams({ lat: String(p.lat), lon: String(p.lng), limit: "1" });
  const data = await getJson(fetchFn, `${IGN_BASE}/geocodage/reverse?${params}`);
  return (data.features || []).map(featureToPlace);
}

/** Suggestions pendant la saisie (adresses et lieux). */
export async function completeAddress(text, opts = {}, fetchFn = globalThis.fetch) {
  const t = String(text || "").trim();
  if (t.length < 3) return [];
  const item = (x) => ({ label: x.label, lat: x.lat, lng: x.lng });
  const [ailleurs, gares] = await Promise.all([rechercheLocale(opts, t, opts.limit || 6, fetchFn), garesOfficielles(t, opts.near, fetchFn)]);
  if (ailleurs) return placerGares(t, gares, ailleurs).slice(0, opts.limit || 6).map(item);
  const params = new URLSearchParams({
    text: t,
    type: "StreetAddress,PositionOfInterest",
    maximumResponses: String(opts.limit || 6),
  });
  const near = readLatLng(opts.near);
  if (near) params.set("lonlat", `${near.lng},${near.lat}`);
  const [data, towns] = await Promise.all([
    getJson(fetchFn, `${IGN_BASE}/geocodage/completion?${params}`),
    completeTowns(t, fetchFn),
  ]);
  const items = (data.results || [])
    .filter((r) => typeof r.x === "number" && typeof r.y === "number")
    .map((r) => ({ label: r.fulltext, lat: r.y, lng: r.x }));
  const seen = new Set(towns.map((p) => p.label));
  const out = [...towns, ...items.filter((p) => !seen.has(p.label))];
  // Aucune commune française ne commence par la saisie (« Mouscron ») : la ville belge peut exister, comme dans geocodeAddress
  const { off, autres } = out.length < 3 || (nomDeLieu(t) && !towns.length) ? await ailleursPartout(opts, t, 3, fetchFn, out.length < 3) : { off: [], autres: [] };
  const final = [...autres.filter((x) => estVille(x, t)), ...off, ...out, ...(out.length < 3 ? autres.filter((x) => !estVille(x, t)) : [])];
  return placerGares(t, gares, final, out.map((x) => x.label)).slice(0, opts.limit || 6).map(item);
}

/**
 * Les 3 plus grandes communes dont le nom commence par la saisie : la complétion IGN ne donne pas
 * Clermont-Ferrand pour « Clermont ». Une panne ici laisse les suggestions ordinaires.
 */
async function completeTowns(text, fetchFn) {
  const params = new URLSearchParams({ q: text, type: "municipality", autocomplete: "1", limit: "10" });
  try {
    const data = await getJson(fetchFn, `${IGN_BASE}/geocodage/search?${params}`);
    return (data.features || [])
      .filter((f) => norm(f.properties?.name).startsWith(norm(text)))
      .sort((a, b) => (b.properties.population || 0) - (a.properties.population || 0))
      .slice(0, 3)
      .map((f) => ({
        label: `${f.properties.name}, ${f.properties.postcode}`,
        lat: f.geometry.coordinates[1],
        lng: f.geometry.coordinates[0],
      }));
  } catch {
    return [];
  }
}
