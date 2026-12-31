/**
 * route-planner.js — Itinéraire sans autoroute : recherche de la destination, calcul (IGN, par le
 * DirectionsService souverain de gmaps-compat.js), tracé sur la carte, bandeau de guidage, annonces
 * vocales et ouverture dans l'application GPS du téléphone.
 *
 * Sorti de app-map.js (étape 5 du plan de dette technique, tranche 5, 14/11/2026). Corrigé au passage :
 * - deux recherches rapprochées dessinaient deux itinéraires, et une recherche annulée pouvait encore
 *   s'afficher (ou annoncer « Guidage interne démarré ») après « Arrêter » : seul le dernier calcul
 *   demandé est affiché, et les annonces en attente tombent à l'annulation ;
 * - l'alerte « ferry » continuait après l'annulation ; le bouton d'annulation de la recherche restait
 *   affiché ; la durée restait en rouge après un itinéraire sous la pluie ;
 * - l'icône de manœuvre se fiait au texte (« Rue de la Rive Gauche » donnait un virage à gauche) :
 *   elle suit maintenant la manœuvre calculée par l'IGN ;
 * - distances au format français (« 12,3 km ») et lien GPS jamais construit sans coordonnées.
 * Retiré : appel à startPremiumNavigation (définie nulle part), journaux NeuralHUD et Telemetry
 * (fichiers supprimés à l'étape 1), titre .route-title et DirectionsRenderer (absents de la page).
 */
import { registerAction } from "./actionRegistry.js";
import { readLatLng, formatDistance, formatDuration, distanceMeters } from "./map-engine.js";
import { saveRouteOffline, loadSavedRoute, clearSavedRoute } from "./offline-route.js";
import { speak } from "./voice-engine.js";
import { routeColor } from "./season-theme.js";
import { departureMessage, rerouteMessage, startGuidance, stopGuidance, isGuiding, announce } from "./route-guidance.js";
import { HapticNav, HAPTIC_PATTERNS } from "./haptic-navigation.js";

/** Vitesse moyenne réaliste d'un 50 cc, arrêts compris (32 km/h). */
export const AVG_SPEED_MS = 32 / 3.6;
/** Feux et priorités en ville : +20 % sur la durée calculée par l'IGN (déjà plafonnée à 45 km/h). */
export const CITY_FACTOR = 1.2;
/** Durée affichée quand la météo est dangereuse sur l'itinéraire : +20 %. */
export const WEATHER_FACTOR = 1.2;
/** Passager sur un deux-roues 50 cc : +10 % (accélérations et montées plus lentes). Estimation, pas une mesure. */
export const DUO_FACTOR = 1.1;

// Deux-roues 50 cc (vehicle-config-screen.html) : seuls véhicules où un passager ralentit vraiment le trajet.
// Pas la VSP (voiture), ni le vélo, ni la trottinette (passager interdit, art. R412-43-1).
const TWO_WHEEL_50CC = new Set(["2t", "4t", "moto"]);

// ---------------------------------------------------------------------------
// Fonctions pures
// ---------------------------------------------------------------------------

/** Mode de calcul : vélo pour les vélos et trottinettes, voiture (sans autoroute) sinon. */
export function travelModeFor(motor) {
  return motor === "trottinette" || motor === "velo" ? "BICYCLING" : "DRIVING";
}

/** Itinéraire calculé pour le véhicule choisi maintenant (scooter ou vélo) ? Sans mode : enregistré avant le mode vélo, scooter. */
const fitsVehicle = (route) => (route.mode || "DRIVING") === travelModeFor(window.session?.motor);

const legDistance = (route) => Number(route?.legs?.[0]?.distance?.value) || 0;

/** Itinéraire retenu : le premier, ou le plus long quand on évite les centres-villes. */
export function pickRouteIndex(routes, avoidCityCenters = false) {
  if (!avoidCityCenters || !Array.isArray(routes) || routes.length < 2) return 0;
  let best = 0;
  routes.forEach((r, i) => {
    if (legDistance(r) > legDistance(routes[best])) best = i;
  });
  return best;
}

/** { path, leg } à partir d'un DirectionsResult (format Google, voir gmaps-compat.js), sinon null. */
export function routeFromDirections(result, { avoidCityCenters = false } = {}) {
  const routes = result?.routes;
  if (!Array.isArray(routes) || routes.length === 0) return null;
  const route = routes[pickRouteIndex(routes, avoidCityCenters)];
  const raw = route?.legs?.[0];
  if (!raw) return null;
  return {
    mode: result.request?.travelMode,
    warnings: route.warnings || [],
    path: route.overview_path || [],
    leg: {
      distance: raw.distance,
      duration: raw.duration,
      distanceMeters: Number(raw.distance?.value) || 0,
      durationSec: Number(raw.duration?.value) || 0,
      steps: (raw.steps || []).map((s) => ({
        instructions: s.instructions || "",
        maneuver: s.maneuver || "",
        distance: s.distance,
        distanceMeters: Number(s.distance?.value) || 0,
        duration: s.duration,
        durationSec: Number(s.duration?.value) || 0,
        start_location: s.start_location,
        end_location: s.end_location,
      })),
    },
  };
}

/** Trajet en duo sur un deux-roues 50 cc (profil du véhicule, vehicle-config.js) ? */
export function isDuoRide(session) {
  return session?.crewMode === "duo" && TWO_WHEEL_50CC.has(session?.motor || "2t");
}

/**
 * Durée annoncée : +20 % en ville, jamais plus rapide que 32 km/h de moyenne, puis +10 % en duo
 * (options.duo, voir isDuoRide).
 */
export function estimateDurationSec(durationSec, distanceMeters, { duo = false } = {}) {
  let sec = Math.round((Number(durationSec) || 0) * CITY_FACTOR);
  const dist = Number(distanceMeters) || 0;
  if (dist > 0 && (sec <= 0 || dist / sec > AVG_SPEED_MS)) sec = Math.round(dist / AVG_SPEED_MS);
  return duo ? Math.round(sec * DUO_FACTOR) : sec;
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'", nbsp: " " };

/** Consigne en texte brut (celles de l'IGN le sont déjà ; celles de Google contenaient du HTML). */
export function instructionText(step) {
  return String(step?.instructions ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (_m, e) => ENTITIES[e])
    .replace(/\s+/g, " ")
    .trim();
}

const ICONS = {
  left: { className: "fa-solid fa-arrow-turn-up", transform: "scaleX(-1) rotate(90deg)" },
  right: { className: "fa-solid fa-arrow-turn-up", transform: "rotate(90deg)" },
  roundabout: { className: "fa-solid fa-arrows-spin", transform: "rotate(0deg)" },
  uturn: { className: "fa-solid fa-rotate-left", transform: "rotate(0deg)" },
  straight: { className: "fa-solid fa-arrow-up", transform: "rotate(0deg)" },
};

/** Sens de la manœuvre : celui calculé par l'IGN (« turn-left »…), sinon déduit de la consigne. */
export function maneuverKind(step) {
  const m = String(step?.maneuver || "").toLowerCase();
  if (m) {
    if (m.includes("roundabout")) return "roundabout";
    if (m.startsWith("uturn")) return "uturn";
    if (m.includes("left")) return "left";
    if (m.includes("right")) return "right";
    return "straight";
  }
  const text = instructionText(step).toLowerCase();
  if (text.includes("gauche")) return "left";
  if (text.includes("droite")) return "right";
  if (text.includes("rond-point")) return "roundabout";
  return "straight";
}

/** Icône Font Awesome de la manœuvre : { className, transform }. */
export function maneuverIcon(step) {
  return ICONS[maneuverKind(step)];
}

function showManeuverIcon(step) {
  const icon = document.querySelector("#nav-instruction .nav-icon i");
  if (!icon) return;
  const { className, transform } = maneuverIcon(step);
  icon.className = className;
  icon.style.transform = transform;
}

/** Étapes qui traversent en ferry (alerte à l'approche : checkFerryProximity, app-features.js). */
export function ferrySteps(steps) {
  return (steps || []).filter((s) => instructionText(s).toLowerCase().includes("ferry"));
}

/** Heure d'arrivée « 14:35 ». */
export function arrivalTimeText(durationSec, now = Date.now()) {
  return new Date(now + (Number(durationSec) || 0) * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }); // 24 h même sur un téléphone en anglais
}

/** « 14:35 J+1 » à l'écran, « 14:35 le lendemain » à la voix, si l'arrivée tombe après minuit. */
export function arrivalLabel(durationSec, { voice = false } = {}, now = Date.now()) {
  const day = (t) => { const d = new Date(t); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()); };
  const n = Math.round((day(now + (Number(durationSec) || 0) * 1000) - day(now)) / 86400000);
  const suffix = !n ? "" : voice ? (n === 1 ? " le lendemain" : `, dans ${n} jours`) : ` J+${n}`;
  return arrivalTimeText(durationSec, now) + suffix;
}

// ---------------------------------------------------------------------------
// Carte et écran
// ---------------------------------------------------------------------------

let routeLayers = []; // tracé et drapeau d'arrivée de l'itinéraire affiché
let routeTicket = 0; // numéro du dernier calcul demandé : les réponses plus anciennes sont ignorées

const byId = (id) => document.getElementById(id);
const setText = (id, text) => {
  const el = byId(id);
  if (el) el.textContent = text;
};

function clearRouteLayers() {
  routeLayers.forEach((layer) => {
    try {
      layer.setMap(null);
    } catch {
      /* déjà retiré de la carte */
    }
  });
  routeLayers = [];
}

/** Annonce différée, abandonnée si l'itinéraire a été annulé ou remplacé entre-temps. */
function later(ticket, ms, fn) {
  setTimeout(() => {
    if (ticket === routeTicket) fn();
  }, ms);
}

function requestDirections(origin, destination) {
  const g = window.google?.maps;
  if (!g?.DirectionsService) return Promise.reject(new Error("carte non chargée"));
  const request = {
    origin: new g.LatLng(origin.lat, origin.lng),
    destination: new g.LatLng(destination.lat, destination.lng),
    travelMode: g.TravelMode?.[travelModeFor(window.session?.motor)] || g.TravelMode?.DRIVING || "DRIVING",
    avoidHighways: true, // Code de la route R421-2 : autoroutes interdites aux 50 cc et VSP
    avoidTolls: true,
    provideRouteAlternatives: !!(window.isRodageActive || window.avoidCityCenters),
    duo: isDuoRide(window.session), // à deux sur le scooter : le GPS sécurité évite encore plus les côtes
  };
  return new Promise((resolve, reject) => {
    new g.DirectionsService().route(request, (res, status) => {
      if (status === g.DirectionsStatus.OK && res?.routes?.length > 0) resolve(res);
      else reject(new Error(`DirectionsService : ${status}`));
    });
  });
}

/** Météo dangereuse à l'arrivée (SafeRide, safe-ride.js) : alerte vocale et durée allongée de 20 %. */
function showWeatherDelay(ticket, durationSec, destination) {
  window.SafeRide.checkWeatherForRoute(destination.lat, destination.lng).then((weather) => {
    if (ticket !== routeTicket || !weather?.isDangerous) return;
    const issues = (weather.issues || []).join(" et ");
    later(ticket, 9000, () =>
      speak(`Alerte Safe Ride : ${issues} sur votre itinéraire. Équipez-vous et soyez très prudent avant de prendre la route.`),
    );
    const timeEl = byId("nav-time");
    const etaEl = byId("nav-eta");
    if (!timeEl || !etaEl) return;
    const slower = Math.round(durationSec * WEATHER_FACTOR);
    timeEl.textContent = `${formatDuration(slower)} (Météo)`;
    etaEl.textContent = arrivalLabel(slower);
    timeEl.style.color = "#ff4d4d";
    etaEl.style.color = "#ff4d4d";
  });
}

const ANNONCE_REPLI = "Attention, itinéraire de secours : il n'évite pas les routes dangereuses.";

function showRoute(ticket, route, destination, { reroute = false, intro = "" } = {}) {
  const { path, leg } = route;
  const g = window.google.maps;
  const map = window.map;

  routeLayers.push(new g.Polyline({ path, map, strokeColor: routeColor("#00d2ff"), strokeOpacity: 0.8, strokeWeight: 6 }));
  if (path.length > 0) {
    const bounds = new g.LatLngBounds();
    path.forEach((p) => bounds.extend(p));
    map.fitBounds(bounds);
    window.autoZoom = null; // la position suivante revient au zoom de conduite
  }

  const durationSec = estimateDurationSec(leg.durationSec, leg.distanceMeters, { duo: isDuoRide(window.session) });
  const distText = formatDistance(leg.distanceMeters);
  const etaText = arrivalLabel(durationSec, { voice: true });

  byId("nav-info-bar")?.style.setProperty("display", "flex", "important");
  byId("btn-stop-nav")?.classList.remove("hidden");
  setText("nav-dist", distText);
  setText("nav-time", formatDuration(durationSec));
  setText("nav-eta", arrivalLabel(durationSec));
  ["nav-time", "nav-eta"].forEach((id) => {
    const el = byId(id);
    if (el) el.style.color = ""; // couleur d'une éventuelle alerte météo précédente
  });

  // Bandeau de guidage : première consigne
  byId("nav-instruction")?.classList.remove("hidden");
  document.body.classList.add("guidage"); // app.html masque les bandeaux qui cachaient la carte
  const first = leg.steps[0];
  if (first) {
    const text = instructionText(first);
    const dist = formatDistance(first.distanceMeters);
    setText("next-step-name", text);
    setText("next-step-dist", dist);
    showManeuverIcon(first);
    // Après l'annonce de l'heure d'arrivée. La consigne 0 se fait au départ : « Dans … » viendra
    // avec le premier virage (route-guidance.js).
    if (!reroute) later(ticket, 6000, () => speak(`Guidage démarré. ${text}.`));
  }

  window.routeFerries = ferrySteps(leg.steps);
  window.lastSpokenFerryIndex = -1;
  if (window.routeFerries.length > 0 && !reroute) later(ticket, 4000, () => speak("ferry_detected"));

  // Recalcul : dit après « Recalcul de l'itinéraire en cours. », sans le couper
  if (reroute) announce(intro + rerouteMessage(distText, etaText) + (route.warnings?.length ? ` ${ANNONCE_REPLI}` : "")); // une seule annonce : la 2e couperait la 1re
  else speak(departureMessage(distText, etaText, { rodage: !!window.isRodageActive }));
  if (route.warnings?.length) window.showToast?.(route.warnings[0], "info");
  if (route.warnings?.length) retrySafeRoute(ticket, destination); // repli : l'itinéraire sécurité reviendra dès que possible

  // Guidage pendant le trajet : virages, temps restant, recalcul, arrivée
  startGuidance(route, {
    destination,
    durationSec,
    quietUntil: Date.now() + (reroute ? 0 : 9000), // laisse finir les annonces de départ
    textOf: instructionText,
    kindOf: maneuverKind,
    // Gauche 2 pulsations, droite 3, rond-point 2 + 1 longue… (haptic-navigation.js). Android seulement :
    // Safari sur iPhone ne sait pas faire vibrer.
    onBuzz: (dir) => HapticNav.vibratePattern(HAPTIC_PATTERNS[dir.toUpperCase()]),
    onReroute: () => rerouteFromHere(destination),
    onArrive: () => {
      cancelRoute({ silent: true });
      // 12 points par trajet arrivé, 36 par jour : annoncés seulement si le serveur les a accordés
      window.BVCManager?.add(12, "RIDE_COMPLETED").then((ok) => {
        if (ok) setTimeout(() => speak("Vous avez gagné 12 points mon50cc pour ce trajet."), 5000);
      });
    },
    onProgress: ({ stepIndex, toNextM, remainingM }) => {
      const step = stepIndex === null ? null : leg.steps[stepIndex];
      setText("next-step-name", step ? instructionText(step) : "Arrivée");
      setText("next-step-dist", formatDistance(toNextM));
      setText("nav-dist", formatDistance(remainingM));
      if (step) showManeuverIcon(step);
    },
  });

  if (window.SafeRide?.checkWeatherForRoute) showWeatherDelay(ticket, durationSec, destination);

  const Marker = window.googleLibraries?.AdvancedMarkerElement;
  if (Marker) {
    const flag = document.createElement("div");
    flag.style.color = "white";
    flag.style.fontSize = "24px";
    flag.style.textShadow = "0 0 5px black";
    const icon = document.createElement("i");
    icon.className = "fa-solid fa-flag-checkered";
    flag.appendChild(icon);
    routeLayers.push(new Marker({ position: destination, map, content: flag }));
  }
}

/**
 * Calcule et affiche l'itinéraire sans autoroute de start à end ({lat, lng}, LatLng ou {lat, lon}).
 * Renvoie l'itinéraire affiché ({ path, leg }) ou null.
 */
export async function calculateRouteSansAutoroute(start, end, { reroute = false } = {}) {
  const origin = readLatLng(start);
  const destination = readLatLng(end);
  if (!origin || !destination) {
    console.error("[Itinéraire] Départ ou arrivée invalide.", { start, end });
    if (!origin) speak("Signal GPS insuffisant pour démarrer l'itinéraire.");
    return null;
  }

  window.currentRouteDestination = end;
  byId("resume-route")?.remove(); // un itinéraire est demandé : plus rien à reprendre
  const ticket = ++routeTicket;
  if (!reroute) {
    stopGuidance(); // nouvel itinéraire demandé : l'ancien guidage s'arrête
    clearRouteLayers();
  }

  if (!reroute && distanceMeters(origin, destination) > 200000) window.showToast?.("Long trajet : le calcul peut prendre une minute.", "info");

  let route = null;
  try {
    route = routeFromDirections(await requestDirections(origin, destination), {
      avoidCityCenters: !!window.avoidCityCenters,
    });
  } catch (err) {
    console.warn("[Itinéraire] Aucun itinéraire :", err.message);
  }
  if (ticket !== routeTicket) return null; // annulé ou remplacé pendant le calcul
  // Scooter ou vélo changé pendant le calcul : jamais une piste cyclable pour un scooter
  if (route?.mode && !fitsVehicle(route)) return calculateRouteSansAutoroute(start, end, { reroute });

  // Pas de repli OSRM : le serveur public ne sait pas exclure les autoroutes, interdites aux 50 cc.
  // Calcul impossible (pas de réseau, ou réseau sans données : navigator.onLine reste alors à true) :
  // l'itinéraire gardé vers la même destination (offline-route.js). Jamais pour un recalcul.
  const failed = !route;
  if (failed && reroute && globalThis.navigator?.onLine === false) {
    speak("Pas de réseau. Rejoignez le tracé affiché.");
    return null;
  }
  if (failed && !reroute) {
    const saved = loadSavedRoute();
    if (saved && fitsVehicle(saved) && distanceMeters(saved.destination, destination) < 300) {
      route = { path: saved.path, leg: saved.leg, warnings: saved.warnings, mode: saved.mode };
      speak("Pas de réseau. J'utilise l'itinéraire enregistré.");
    }
  }
  if (!route) {
    speak("Impossible de calculer l'itinéraire pour le moment. Vérifiez votre connexion.");
    return null;
  }
  if (!failed) saveRouteOffline(route, destination);

  try {
    clearRouteLayers(); // recalcul : l'ancien tracé restait affiché jusqu'ici
    showRoute(ticket, route, destination, { reroute });
  } catch (err) {
    console.error("[Itinéraire] Affichage impossible :", err);
    speak("Erreur de calcul d'itinéraire.");
  }
  return route;
}

let rerouting = false;

const RETOUR_SECURITE_MS = 2 * 60 * 1000; // assez espacé pour ne pas charger BRouter déjà en difficulté

/**
 * Itinéraire de repli affiché (BRouter indisponible) : nouvel essai toutes les 2 minutes depuis la
 * position actuelle ; l'itinéraire sécurité remplace le repli dès qu'il revient. S'arrête avec le
 * trajet (annulé, arrivé ou recalculé : le ticket change).
 */
function retrySafeRoute(ticket, destination) {
  later(ticket, RETOUR_SECURITE_MS, async () => {
    const here = readLatLng(window.currentPosition);
    if (!here || rerouting) return retrySafeRoute(ticket, destination);
    let route = null;
    try {
      route = routeFromDirections(await requestDirections(here, destination), {
        avoidCityCenters: !!window.avoidCityCenters,
      });
    } catch {
      /* pas de réseau : on réessaiera */
    }
    if (ticket !== routeTicket) return; // trajet annulé ou recalculé pendant la requête
    if (!route || route.warnings.length) return retrySafeRoute(ticket, destination);
    saveRouteOffline(route, destination);
    clearRouteLayers();
    showRoute(++routeTicket, route, destination, { reroute: true, intro: "Itinéraire sécurité retrouvé. " });
  });
}

/** Sorti du tracé : nouvel itinéraire depuis la position actuelle (un seul calcul à la fois). */
async function rerouteFromHere(destination) {
  if (rerouting || !window.currentPosition) return;
  rerouting = true;
  try {
    await calculateRouteSansAutoroute(window.currentPosition, destination, { reroute: true });
  } finally {
    rerouting = false;
  }
}

/** Bouton « Arrêter » : annonce « Itinéraire annulé. » ; options.silent à l'arrivée. */
export function cancelRoute(options) {
  const silent = options?.silent === true;
  const wasActive = routeLayers.length > 0 || isGuiding();
  routeTicket++; // calcul en cours et annonces en attente abandonnés
  clearSavedRoute();
  stopGuidance({ clear: !silent });
  clearRouteLayers();
  if (!silent && wasActive) speak("Itinéraire annulé.");
  window.routeFerries = [];

  byId("nav-instruction")?.classList.add("hidden");
  document.body.classList.remove("guidage");
  const navBar = byId("nav-info-bar");
  if (navBar) navBar.style.setProperty("display", "none");
  ["btn-stop-nav", "btn-reroute", "btn-cancel-route"].forEach((id) => byId(id)?.classList.add("hidden"));

  const search = byId("route-search");
  if (search) search.value = "";
}

export function toggleManualStart() {
  const box = byId("manual-start-box");
  if (!box) return;
  box.classList.toggle("hidden");
  if (!box.classList.contains("hidden")) byId("route-start")?.focus();
}

/** Viseur à côté du départ : un départ vide veut dire « ma position GPS ». */
export function useGpsStart() {
  const start = byId("route-start");
  if (start) start.value = "";
  byId("manual-start-box")?.classList.add("hidden");
}

function geocodeOne(address) {
  return new Promise((resolve) => {
    window.geocoder.geocode({ address }, (results, status) => {
      resolve(status === "OK" && results?.[0] ? results[0].geometry.location : null);
    });
  });
}

/** Bouton « Rechercher » : départ saisi ou position GPS, vers la destination saisie. */
export async function searchDestination() {
  const query = (byId("route-search")?.value || "").trim();
  const startQuery = (byId("route-start")?.value || "").trim();
  if (!query) return;

  if (!window.geocoder || !window.map) {
    speak("Carte en cours de chargement, veuillez patienter.");
    return;
  }

  // Départ saisi à la main
  if (startQuery) {
    const startPos = await geocodeOne(startQuery);
    if (!startPos) {
      speak("Lieu de départ introuvable.");
      return;
    }
    const dest = await geocodeOne(query);
    if (!dest) {
      speak("Destination introuvable. Essayez une autre adresse.");
      return;
    }
    window.currentRouteDestination = dest;
    calculateRouteSansAutoroute(startPos, dest);
    return;
  }

  // Départ à la position GPS : la recherche reprendra au premier signal (updatePosition, app-core.js)
  if (!window.currentPosition) {
    speak("Recherche de votre position GPS. L'itinéraire démarrera automatiquement dès que possible.");
    window.pendingDestinationName = query;
    return;
  }

  const dest = await geocodeOne(query);
  if (!dest) {
    speak("Destination introuvable. Essayez une autre adresse.");
    return;
  }
  window.currentRouteDestination = dest;
  calculateRouteSansAutoroute(window.currentPosition, dest);
  window.map.panTo(dest);
  byId("btn-cancel-route")?.classList.remove("hidden");
}

/**
 * Application rouverte alors qu'un trajet n'était ni arrivé ni arrêté (le téléphone a fermé la page en
 * route) : l'itinéraire gardé depuis moins de 12 h reprend tout seul sans réseau, et est proposé sinon.
 */
function resumeSavedRoute(tries = 10) {
  if (routeTicket > 0) return; // un itinéraire a déjà été demandé depuis l'ouverture
  if (!window.google?.maps || !window.map) {
    if (tries > 0) setTimeout(() => resumeSavedRoute(tries - 1), 1000); // carte lente à s'afficher
    return;
  }
  const saved = loadSavedRoute();
  if (!saved?.destination) {
    clearSavedRoute(); // plus de 12 h : le trajet ne reste pas dans le téléphone
    return;
  }
  if (globalThis.navigator?.onLine !== false) {
    offerResume(saved);
    return;
  }
  if (!fitsVehicle(saved)) return; // sans réseau, impossible de le refaire pour l'autre véhicule
  window.currentRouteDestination = saved.destination;
  const ticket = ++routeTicket;
  clearRouteLayers();
  showRoute(ticket, { path: saved.path, leg: saved.leg, warnings: saved.warnings }, saved.destination);
  speak("Pas de réseau. Reprise de l'itinéraire enregistré.");
}

/** « Reprendre le trajet ? ». L'appui permet aussi à l'iPhone de garder l'écran allumé (wake-lock.js). */
function offerResume(saved) {
  const card = document.createElement("div");
  card.id = "resume-route";
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-labelledby", "resume-route-title");
  card.style.cssText =
    "position:fixed; top:50%; left:50%; transform:translate(-50%,-50%); width:min(90%,360px); box-sizing:border-box; padding:22px; z-index:20001; background:#1a1a1a; color:#fff; border:2px solid #ffb703; border-radius:16px; text-align:center;";
  const title = document.createElement("h2");
  title.id = "resume-route-title";
  title.textContent = "Reprendre le trajet ?";
  title.style.cssText = "margin:0 0 8px; font-size:1.25rem; color:#ffb703;";
  const text = document.createElement("p");
  text.textContent = `Votre itinéraire de ${arrivalTimeText(0, saved.savedAt)} n'est pas terminé. Il repartira de votre position actuelle.`;
  text.style.cssText = "margin:0 0 16px; font-size:1rem; line-height:1.4;";
  const button = (label, css, onClick) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.style.cssText = `width:100%; min-height:52px; border-radius:30px; font-weight:bold; font-size:1.05rem; cursor:pointer; ${css}`;
    b.addEventListener("click", () => {
      card.remove();
      onClick();
    });
    return b;
  };
  card.append(
    title,
    text,
    button("REPRENDRE", "background:#ffb703; color:#000; border:none; margin-bottom:10px;", () => {
      if (!window.currentPosition) speak("Recherche de votre position GPS. L'itinéraire démarrera automatiquement dès que possible.");
      resumeFromHere(routeTicket, saved.destination);
    }),
    button("Non, l'oublier", "background:transparent; color:#fff; border:1px solid #888;", clearSavedRoute),
  );
  document.body.appendChild(card);
}

/** Départ dès que le GPS a trouvé le pilote, sauf si un autre itinéraire est demandé entre-temps. */
function resumeFromHere(ticket, destination) {
  if (window.currentPosition) calculateRouteSansAutoroute(window.currentPosition, destination);
  else later(ticket, 1000, () => resumeFromHere(ticket, destination));
}
if (typeof window !== "undefined") setTimeout(resumeSavedRoute, 3000);

// Appelées par les boutons de la page (data-action) et par d'autres modules (assistant vocal,
// roadbooks, mode rodage…) à travers window.
const PUBLIC = { calculateRouteSansAutoroute, cancelRoute, toggleManualStart, useGpsStart, searchDestination };
for (const [name, fn] of Object.entries(PUBLIC)) {
  registerAction(name, fn);
  window[name] = fn;
}
