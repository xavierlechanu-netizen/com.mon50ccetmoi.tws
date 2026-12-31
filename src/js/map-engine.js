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
 * y sont interdites. En mode BICYCLING, profil vélo (mon50cc-velo, fait dans brouter/Dockerfile) : pistes cyclables et
 * petites rues, jamais à contresens ni sur un trottoir. Consignes tirées des virages de BRouter [index, code, sortie, distance, angle].
 */
export async function computeSafeRoute(o, d, opts, fetchFn = globalThis.fetch) {
  try {
    return await demanderBrouter(o, d, opts, fetchFn);
  } catch (e) {
    if (!e.isole) throw e;
    // Rue isolée pour un 50 cc (centre piéton de Lyon ou Nantes, pont de Genève) : la même demande à 80 m passe (essais du 30/12/2026).
    // shortcut: un seul bout décalé ; départ ET arrivée isolés vont au repli, à revoir si ça se voit sur la route
    for (const [nord, est] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const decale = (p) => ({ lat: p.lat + nord * 0.00072, lng: p.lng + (est * 0.00072) / Math.cos((p.lat * Math.PI) / 180) });
      try {
        return await (e.isole === "arrivee" ? demanderBrouter(o, decale(d), opts, fetchFn) : demanderBrouter(decale(o), d, opts, fetchFn));
      } catch (e2) {
        if (!e2.isole) throw e2;
      }
    }
    throw e;
  }
}

async function demanderBrouter(o, d, { brouterUrl, mode, nuit = false, aDeux = false, eviter = [], timeoutMs }, fetchFn) {
  // Délai selon la distance : Aurec → Paris (400 km à vol d'oiseau) demande 10 à 19 s à BRouter ;
  // avec 10 s pour tous, les longs trajets partaient sur l'IGN. 22/12/2026 : Aurec → Bruges (680 km à vol d'oiseau, 22 à 37 s côté serveur)
  // coupé à 45 s dans l'appli, et le repli ne traverse pas les frontières. Plafond au-dessus du maxRunningTime (60 s) du serveur.
  if (timeoutMs == null) timeoutMs = Math.min(65000, 10000 + 0.12 * distanceMeters(o, d));
  // Nids-de-poule : 30 m de rayon, poids 20 = environ 1 km de détour au plus par trou. Sans poids, BRouter interdit la
  // zone : 23 km au lieu de 8 pour un trou sur un pont, et aucun trajet si l'arrivée est dessus (essais du 24/12/2026).
  // shortcut: 100 trous au plus (longueur de l'adresse), à revoir si les signalements deviennent nombreux
  const nogos = eviter.slice(0, 100).map((p) => `${p.lng.toFixed(5)},${p.lat.toFixed(5)},30,20`).join("|");
  const velo = mode === "BICYCLING";
  const params = `lonlats=${o.lng},${o.lat}|${d.lng},${d.lat}&profile=${velo ? "mon50cc-velo" : "mon50cc-securite"}&alternativeidx=0&format=geojson&timode=2` +
    (velo ? "" : `&profile:nuit=${nuit ? 1 : 0}&profile:a_deux=${aDeux ? 1 : 0}`) + (nogos && `&nogos=${nogos}`);
  const ctrl = typeof AbortController === "function" ? new AbortController() : null;
  const timer = ctrl && setTimeout(() => ctrl.abort(), timeoutMs);
  let data;
  const debut = Date.now();
  try {
    const resp = await fetchFn(`${brouterUrl}?${params}`, { signal: ctrl?.signal });
    if (!resp.ok) {
      const err = new Error(`BRouter HTTP ${resp.status}`);
      // Bout isolé : réponse en moins de 0,5 s. Plus long, le trajet est vraiment impossible (mer) : ne pas recommencer.
      if (resp.status === 400 && Date.now() - debut < 3000) {
        const cause = await resp.text();
        err.isole = cause.includes("target island") ? "arrivee" : cause.includes("no track found") ? "depart" : null;
      }
      throw err;
    }
    data = await resp.json();
  } finally {
    if (timer) clearTimeout(timer);
  }
  const f = data && data.features && data.features[0];
  const coords = f && f.geometry && f.geometry.coordinates;
  if (!Array.isArray(coords) || coords.length < 2) throw new Error("Aucun itinéraire");
  const path = coords.map((c) => ({ lat: c[1], lng: c[0] }));
  // À vélo, la moyenne calculée par BRouter compte les côtes (Aurec → Saint-Étienne : 13 km/h, Lille → Roubaix : 20)
  const cap = velo ? f.properties["track-length"] / f.properties["total-time"] || SPEED_CAP_MS.BICYCLING : SPEED_CAP_MS.DRIVING;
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

// France métropolitaine (lng, lat). De Dunkerque au Mont-Blanc (Belgique, Luxembourg, Allemagne, Suisse) : limites des départements de l'IGN
// (ADMINEXPRESS-COG-CARTO, data.geopf.fr, 30/12/2026), simplifiées à 500 m. Mers, Espagne et Italie : contour grossier, l'appli n'y sert aucun pays.
const FRANCE_POLYGONS = [
  [[-1.8, 43.35], [-1.3, 46.2], [-4.9, 48.4], [-1.9, 49.7], [1.6, 50.95],
    [2.545, 51.089], [2.563, 51.065], [2.574, 51.003], [2.607, 50.991], [2.633, 50.946], [2.59, 50.919], [2.608, 50.91], [2.613, 50.868], [2.599, 50.849], [2.617, 50.848],
    [2.635, 50.813], [2.656, 50.814], [2.669, 50.823], [2.679, 50.813], [2.724, 50.811], [2.73, 50.788], [2.761, 50.772], [2.757, 50.763], [2.766, 50.755], [2.783, 50.752],
    [2.79, 50.726], [2.819, 50.716], [2.848, 50.723], [2.87, 50.703], [2.885, 50.706], [2.906, 50.692], [2.91, 50.703], [2.929, 50.709], [2.931, 50.728], [2.945, 50.732],
    [2.937, 50.744], [2.951, 50.752], [2.973, 50.75], [3.015, 50.774], [3.034, 50.77], [3.055, 50.781], [3.088, 50.773], [3.113, 50.795], [3.127, 50.786], [3.15, 50.79],
    [3.2, 50.735], [3.191, 50.726], [3.21, 50.717], [3.205, 50.712], [3.245, 50.713], [3.261, 50.701], [3.253, 50.69], [3.265, 50.677], [3.241, 50.669], [3.24, 50.659],
    [3.28, 50.596], [3.278, 50.564], [3.285, 50.562], [3.276, 50.559], [3.289, 50.526], [3.321, 50.519], [3.33, 50.508], [3.362, 50.504], [3.376, 50.491], [3.438, 50.511],
    [3.449, 50.507], [3.474, 50.534], [3.52, 50.524], [3.496, 50.499], [3.501, 50.487], [3.568, 50.501], [3.585, 50.491], [3.608, 50.497], [3.643, 50.463], [3.663, 50.456],
    [3.675, 50.402], [3.657, 50.369], [3.675, 50.333], [3.694, 50.322], [3.684, 50.32], [3.71, 50.303], [3.72, 50.305], [3.71, 50.32], [3.732, 50.312], [3.734, 50.343],
    [3.747, 50.351], [3.807, 50.355], [3.815, 50.345], [3.824, 50.353], [3.847, 50.353], [3.857, 50.342], [3.887, 50.341], [3.886, 50.327], [3.901, 50.327], [3.968, 50.35],
    [3.966, 50.341], [3.973, 50.348], [3.986, 50.342], [4.024, 50.359], [4.036, 50.344], [4.078, 50.321], [4.079, 50.31], [4.097, 50.314], [4.118, 50.303], [4.124, 50.273],
    [4.136, 50.275], [4.136, 50.257], [4.168, 50.259], [4.163, 50.272], [4.149, 50.276], [4.163, 50.289], [4.176, 50.284], [4.177, 50.275], [4.208, 50.273], [4.22, 50.252],
    [4.182, 50.232], [4.173, 50.217], [4.15, 50.214], [4.16, 50.202], [4.148, 50.174], [4.155, 50.163], [4.127, 50.136], [4.154, 50.128], [4.157, 50.135], [4.2, 50.134],
    [4.197, 50.106], [4.207, 50.105], [4.202, 50.1], [4.231, 50.073], [4.194, 50.049], [4.162, 50.049], [4.136, 50.02], [4.142, 50.006], [4.163, 49.995], [4.142, 49.978],
    [4.173, 49.977], [4.197, 49.968], [4.197, 49.955], [4.31, 49.97], [4.351, 49.952], [4.381, 49.954], [4.445, 49.937], [4.481, 49.948], [4.524, 49.95], [4.541, 49.97],
    [4.565, 49.97], [4.582, 49.984], [4.693, 49.995], [4.685, 50.027], [4.7, 50.053], [4.68, 50.068], [4.702, 50.096], [4.752, 50.112], [4.748, 50.122], [4.756, 50.122],
    [4.762, 50.136], [4.807, 50.153], [4.825, 50.169], [4.832, 50.153], [4.878, 50.154], [4.881, 50.141], [4.897, 50.138], [4.867, 50.119], [4.872, 50.088], [4.85, 50.101],
    [4.837, 50.093], [4.847, 50.084], [4.838, 50.067], [4.819, 50.066], [4.842, 50.039], [4.82, 50.026], [4.819, 49.995], [4.794, 49.982], [4.79, 49.969], [4.791, 49.958],
    [4.847, 49.949], [4.89, 49.909], [4.877, 49.904], [4.887, 49.899], [4.863, 49.867], [4.847, 49.868], [4.876, 49.819], [4.852, 49.793], [4.906, 49.786], [4.943, 49.79],
    [4.957, 49.802], [4.994, 49.801], [5.009, 49.782], [5.063, 49.762], [5.094, 49.764], [5.119, 49.739], [5.126, 49.712], [5.144, 49.709], [5.154, 49.719], [5.166, 49.712],
    [5.164, 49.693], [5.206, 49.696], [5.218, 49.688], [5.232, 49.692], [5.243, 49.685], [5.27, 49.696], [5.332, 49.654], [5.305, 49.63], [5.312, 49.612], [5.34, 49.617],
    [5.352, 49.631], [5.398, 49.616], [5.428, 49.596], [5.438, 49.57], [5.457, 49.567], [5.441, 49.552], [5.465, 49.539], [5.467, 49.526], [5.447, 49.518], [5.466, 49.509],
    [5.465, 49.499], [5.541, 49.515], [5.557, 49.529], [5.591, 49.523], [5.611, 49.506], [5.621, 49.52], [5.616, 49.527], [5.643, 49.551], [5.664, 49.553], [5.705, 49.539],
    [5.734, 49.546], [5.747, 49.539], [5.758, 49.543], [5.758, 49.561], [5.774, 49.563], [5.792, 49.552], [5.816, 49.549], [5.808, 49.543], [5.817, 49.537], [5.837, 49.543],
    [5.846, 49.53], [5.836, 49.52], [5.866, 49.5], [5.943, 49.5], [5.973, 49.491], [5.974, 49.465], [5.988, 49.461], [5.98, 49.452], [6.028, 49.456], [6.027, 49.448],
    [6.042, 49.448], [6.058, 49.466], [6.101, 49.453], [6.1, 49.467], [6.123, 49.473], [6.128, 49.494], [6.141, 49.487], [6.159, 49.492], [6.154, 49.502], [6.175, 49.51],
    [6.214, 49.506], [6.236, 49.508], [6.241, 49.515], [6.28, 49.503], [6.289, 49.485], [6.299, 49.489], [6.296, 49.48], [6.313, 49.48], [6.334, 49.467], [6.369, 49.46],
    [6.368, 49.469], [6.393, 49.464], [6.428, 49.477], [6.441, 49.467], [6.465, 49.466], [6.541, 49.433], [6.557, 49.419], [6.539, 49.412], [6.541, 49.401], [6.587, 49.385],
    [6.583, 49.368], [6.602, 49.367], [6.588, 49.35], [6.574, 49.359], [6.564, 49.356], [6.566, 49.347], [6.578, 49.335], [6.591, 49.336], [6.589, 49.322], [6.615, 49.302],
    [6.639, 49.296], [6.654, 49.281], [6.67, 49.28], [6.661, 49.258], [6.69, 49.25], [6.696, 49.215], [6.723, 49.219], [6.732, 49.206], [6.711, 49.188], [6.739, 49.164],
    [6.783, 49.168], [6.834, 49.151], [6.847, 49.157], [6.844, 49.173], [6.862, 49.179], [6.838, 49.213], [6.859, 49.223], [6.893, 49.209], [6.919, 49.223], [6.938, 49.222],
    [6.96, 49.203], [6.975, 49.209], [7.011, 49.188], [7.035, 49.191], [7.028, 49.17], [7.053, 49.113], [7.09, 49.131], [7.08, 49.149], [7.101, 49.156], [7.113, 49.152],
    [7.104, 49.139], [7.126, 49.142], [7.136, 49.128], [7.159, 49.12], [7.165, 49.129], [7.184, 49.132], [7.199, 49.115], [7.206, 49.124], [7.245, 49.13], [7.282, 49.125],
    [7.294, 49.115], [7.326, 49.143], [7.363, 49.143], [7.365, 49.172], [7.446, 49.184], [7.436, 49.18], [7.442, 49.172], [7.434, 49.165], [7.494, 49.17], [7.506, 49.151],
    [7.489, 49.136], [7.516, 49.121], [7.529, 49.097], [7.564, 49.08], [7.601, 49.083], [7.63, 49.074], [7.631, 49.055], [7.675, 49.045], [7.698, 49.05], [7.696, 49.058],
    [7.722, 49.051], [7.732, 49.056], [7.732, 49.044], [7.757, 49.045], [7.794, 49.066], [7.867, 49.033], [7.889, 49.049], [7.917, 49.041], [7.934, 49.058], [7.967, 49.042],
    [7.975, 49.027], [8, 49.028], [8.049, 49.014], [8.088, 48.99], [8.149, 48.977], [8.194, 48.977], [8.199, 48.967], [8.227, 48.974], [8.232, 48.966], [8.197, 48.957],
    [8.142, 48.896], [8.091, 48.805], [8.068, 48.79], [8.031, 48.788], [8.014, 48.761], [7.972, 48.758], [7.964, 48.722], [7.892, 48.664], [7.839, 48.641], [7.801, 48.586],
    [7.805, 48.513], [7.768, 48.489], [7.764, 48.453], [7.733, 48.396], [7.744, 48.327], [7.693, 48.301], [7.667, 48.222], [7.644, 48.207], [7.601, 48.158], [7.598, 48.135],
    [7.578, 48.122], [7.569, 48.034], [7.611, 47.997], [7.622, 47.973], [7.583, 47.93], [7.581, 47.896], [7.556, 47.877], [7.563, 47.843], [7.53, 47.781], [7.548, 47.731],
    [7.512, 47.698], [7.524, 47.661], [7.563, 47.635], [7.591, 47.605], [7.585, 47.576], [7.566, 47.578], [7.557, 47.565], [7.499, 47.54], [7.502, 47.528], [7.519, 47.535],
    [7.531, 47.528], [7.522, 47.514], [7.502, 47.515], [7.498, 47.521], [7.511, 47.497], [7.488, 47.482], [7.472, 47.48], [7.433, 47.497], [7.421, 47.48], [7.429, 47.483],
    [7.456, 47.471], [7.403, 47.435], [7.386, 47.432], [7.33, 47.442], [7.282, 47.435], [7.247, 47.42], [7.233, 47.439], [7.196, 47.435], [7.17, 47.443], [7.177, 47.468],
    [7.201, 47.494], [7.162, 47.49], [7.128, 47.504], [7.075, 47.488], [7.022, 47.504], [6.983, 47.495], [7.002, 47.454], [6.97, 47.447], [6.964, 47.436], [6.94, 47.433],
    [6.938, 47.406], [6.913, 47.405], [6.914, 47.388], [6.884, 47.373], [6.879, 47.353], [6.903, 47.36], [6.924, 47.355], [6.975, 47.36], [7.016, 47.373], [7.05, 47.361],
    [7.05, 47.348], [7.062, 47.344], [7.057, 47.334], [7.046, 47.326], [7.01, 47.325], [7.016, 47.313], [6.997, 47.296], [6.941, 47.287], [6.956, 47.243], [6.881, 47.201],
    [6.874, 47.185], [6.841, 47.171], [6.858, 47.165], [6.85, 47.156], [6.806, 47.131], [6.741, 47.11], [6.742, 47.091], [6.703, 47.082], [6.706, 47.074], [6.692, 47.067],
    [6.719, 47.051], [6.659, 47.027], [6.64, 47.003], [6.618, 46.992], [6.593, 46.992], [6.505, 46.966], [6.496, 46.974], [6.433, 46.929], [6.465, 46.89], [6.46, 46.851],
    [6.431, 46.812], [6.435, 46.801], [6.458, 46.789], [6.452, 46.774], [6.43, 46.757], [6.395, 46.748], [6.385, 46.731], [6.368, 46.729], [6.372, 46.724], [6.282, 46.691],
    [6.11, 46.576], [6.157, 46.545], [6.073, 46.465], [6.086, 46.444], [6.064, 46.416], [6.098, 46.409], [6.15, 46.378], [6.159, 46.38], [6.17, 46.366], [6.138, 46.339],
    [6.12, 46.313], [6.12, 46.294], [6.102, 46.285], [6.12, 46.265], [6.121, 46.248], [6.101, 46.238], [6.088, 46.247], [6.073, 46.241], [6.063, 46.246], [6.046, 46.231],
    [6.034, 46.239], [6.002, 46.22], [5.99, 46.222], [5.993, 46.215], [5.973, 46.214], [5.964, 46.197], [5.995, 46.182], [5.957, 46.129], [5.994, 46.145], [6.035, 46.134],
    [6.052, 46.151], [6.092, 46.152], [6.099, 46.144], [6.136, 46.142], [6.185, 46.164], [6.187, 46.18], [6.222, 46.201], [6.295, 46.225], [6.31, 46.256], [6.295, 46.256],
    [6.295, 46.265], [6.267, 46.248], [6.238, 46.278], [6.253, 46.291], [6.242, 46.304], [6.256, 46.323], [6.302, 46.366], [6.345, 46.37], [6.359, 46.35], [6.39, 46.34],
    [6.413, 46.36], [6.477, 46.375], [6.484, 46.393], [6.513, 46.405], [6.545, 46.395], [6.636, 46.406], [6.724, 46.408], [6.805, 46.394], [6.805, 46.378], [6.771, 46.361],
    [6.772, 46.35], [6.785, 46.333], [6.796, 46.333], [6.8, 46.32], [6.82, 46.316], [6.83, 46.3], [6.858, 46.291], [6.865, 46.28], [6.855, 46.255], [6.821, 46.232],
    [6.804, 46.205], [6.813, 46.182], [6.792, 46.163], [6.797, 46.139], [6.815, 46.129], [6.838, 46.133], [6.9, 46.124], [6.882, 46.095], [6.892, 46.074], [6.872, 46.051],
    [6.891, 46.043], [6.925, 46.065], [6.937, 46.064], [6.935, 46.056], [6.95, 46.052], [6.981, 46.02], [6.985, 46.005], [7.006, 46.001], [7.024, 45.979], [7.008, 45.969],
    [7.037, 45.955], [7.038, 45.921],
    [7.1, 45.5], [7.0, 45.1], [7.2, 44.2], [7.6, 43.8], [6.0, 42.9], [3.1, 42.4], [1.7, 42.45], [0.7, 42.8], [-0.7, 42.9]],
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
/** « Liège 4000 », « L-4040 Esch » → « Liège », « Esch » : code postal belge, suisse ou luxembourgeois (4 chiffres ; la France en a 5). */
const sansCodeEtranger = (q) => q.trim().replace(/^(?:(?:be?|lu?|ch)-?)?\d{4}\s+|\s+(?:(?:be?|lu?|ch)-?)?\d{4}$/gi, "");
/** « Mouscron », « Esch sur Alzette » : un nom de lieu court (ni chiffre, ni plus de 2 mots sans compter sur, sous, les, la, le), pas une adresse. */
const nomDeLieu = (q) => !/\d/.test(sansCodeEtranger(q)) && sansCodeEtranger(q).split(/\s+/).filter((m) => !/^(sur|sous|l[eè]s|la|le)$/i.test(m)).length <= 2;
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
 * Itinéraire. En 50 cc/VSP et à vélo, d'abord notre serveur (BRouter, si opts.brouterUrl : cartes de France, Belgique, Luxembourg, Suisse).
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
  if (mode !== "WALKING" && opts.brouterUrl) {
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

/** Vrai si un mot long de la saisie (6 lettres ou plus) n'est dans aucun de ces libellés : ce n'est pas la bonne adresse. */
function motInconnu(q, libelles) {
  const connus = sans(libelles.join(" "));
  return sans(q).split(/[^a-z0-9]+/).some((m) => m.length >= 6 && !/\d/.test(m) && !connus.includes(m));
}

/**
 * Dans un pays servi, on ne cherche pas que tout près. Ville absente des résultats locaux (« Bruxelles » tapé à Tournai ne donne que des chaussées) :
 * demandée sans la position aux trois pays. France (« Lille » depuis Tournai, « Annemasse » depuis Genève) : communes de ce nom, et adresses de l'IGN
 * si la recherche locale ne connaît pas un mot de la saisie. Même nom des deux côtés (Lille) : la plus proche d'abord. Une panne ici laisse la liste locale.
 */
async function avecLesVoisins(opts, q, locaux, fetchFn) {
  const near = readLatLng(opts.near);
  const nom = sansCodeEtranger(q).replace(/^\d{5}\s+|\s+\d{5}$/g, "");
  const params = new URLSearchParams({ q, limit: "3" });
  const [villes, communes, adresses] = await Promise.all([
    nomDeLieu(q) && !locaux.some((x) => estVille(x, q)) ? photonPartout(opts, q, 3, fetchFn) : locaux,
    completeTowns(nom, fetchFn),
    !locaux.length || motInconnu(q, locaux.map((x) => x.label))
      ? getJson(fetchFn, `${IGN_BASE}/geocodage/search?${params}`).then((d) => (d.features || []).map(featureToPlace)
        .filter((x) => x.type !== "municipality" && !motInconnu(q, [x.label])), () => [])
      : [],
  ]);
  const memeNom = (x) => norm(x.name) === norm(nom);
  const lieux = [...villes.filter((x) => estVille(x, q)), ...communes]
    .sort((a, b) => memeNom(b) - memeNom(a) || (memeNom(a) ? distanceMeters(near, a) - distanceMeters(near, b) : 0));
  return [...lieux, ...adresses, ...locaux.filter((x) => !estVille(x, q))];
}

/** Géocodage d'une adresse ou d'un lieu. */
export async function geocodeAddress(query, opts = {}, fetchFn = globalThis.fetch) {
  const q = String(query || "").trim();
  if (q.length < 3) return [];
  const [ailleurs, gares] = await Promise.all([rechercheLocale(opts, q, opts.limit || 5, fetchFn), garesOfficielles(q, opts.near, fetchFn)]);
  if (ailleurs) return placerGares(q, gares, await avecLesVoisins(opts, q, ailleurs, fetchFn)).slice(0, opts.limit || 5);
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
  const faible = !places.length || meilleur < 0.6 || motInconnu(q, (data.features || []).map((x) => `${x.properties?.label} ${x.properties?.name}`));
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
  if (ailleurs) return placerGares(t, gares, await avecLesVoisins(opts, t, ailleurs, fetchFn)).slice(0, opts.limit || 6).map(item);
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
      .map((f) => ({ ...featureToPlace(f), label: `${f.properties.name}, ${f.properties.postcode}` }));
  } catch {
    return [];
  }
}
