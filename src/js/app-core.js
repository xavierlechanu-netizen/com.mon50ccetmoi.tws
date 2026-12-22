import { db, auth, CONFIG, secureGetItem, secureSetItem } from './config.js';
import { registerAction } from './actionRegistry.js';
import { distanceMeters, createSpeedSmoother, isNightHour, vehicleIconFor } from './geo-math.js';
import { weatherIsStale } from './weather-advice.js';
import { speak, vibrate } from './voice-engine.js';
import {
  configureGps, hasLocationConsent, checkLegalConsent, showGpsBanner, hideGpsBanner,
  startGeolocation, activateLowAccuracyFallback, stopLowAccuracyFallback,
} from './gps-tracking.js';
import { checkHazardProximity } from './hazard-alerts.js';
import { checkZfeEntry } from './zfe-zones.js';
import { checkAccidentZone } from './accident-zones.js';
import { onGpsFix } from './route-guidance.js';
import { followsPilot } from './map-follow.js';

// Positions GPS → updatePosition ; démarrage du GPS → écran maintenu allumé
// (fonctions déclarées plus bas, disponibles dès maintenant)
configureGps({ onPosition: updatePosition, onWakeLock: requestWakeLock });

// Synchronous session hydration to prevent guest locks for admins/logged-in riders
try {
  const cachedSession = (typeof window.cacheGetItem === "function" && window.cacheGetItem("session")) ||
                        (typeof secureGetItem === "function" && secureGetItem("session")) ||
                        localStorage.getItem("session");
  if (cachedSession && !window.session) {
    window.session = typeof cachedSession === "string" ? JSON.parse(cachedSession) : cachedSession;
  }
} catch (e) {
  console.warn("[app-core] Synchronous session restore failed:", e);
}

import './lite-mode.js';
import './menu-navigation.js';
import './i18n.js';
import './pwa-install.js';
// escapeHTML est maintenant défini dans auth.js (global)

// --- BOOT (Shared Global State across ES Modules) ---

window.map = null;
window.geocoder = null;
window.trafficLayer = null;

window.userMarker = null;
window.accuracyCircle = null;
window.currentPosition = null;
window.routeFerries = [];
window.lastSpokenFerryIndex = -1;
window.hazardMarkers = [];
window.wakeLock = null;
window.isRiding = false;
window.nightModeActive = false;

window.isRodageActive = false;
window.getVehicleIcon = vehicleIconFor;

// --- SECURITY SYSTEMS STATE ---
window.currentLeanAngle = 0;
window.maxLeanAngle = 0;

// --- INITIALIZATION ---

// Style Cyberpunk Dark Neon pour Google Maps
// gmaps-compat.js n'utilise « styles » que pour activer le thème sombre de la carte (liste non vide)
const DARK_MAP_STYLE = [{ theme: "dark" }];

window.appStarted = false;

window.initMapController = async function () {
  if (map) return;

  const mapElement = document.getElementById("map");
  const statusEl = document.getElementById("loader-status");
  if (!mapElement) {
    console.error("mon50cc Maps : Élément #map introuvable !");
    return;
  }

  try {
    if (typeof google === "undefined" || !google.maps) {
      throw new Error("SDK_NOT_LOADED");
    }

    // Modern Library Imports
    const { Map } = await google.maps.importLibrary("maps");
    const { AdvancedMarkerElement, PinElement } =
      await google.maps.importLibrary("marker");
    // Suppression de l'import "routes" qui bloque le chargement de la carte (API non activée)

    // PlaceAutocompleteElement (New API)
    let PlaceAutocompleteElement = null;
    try {
      const placesLib = await google.maps.importLibrary("places");
      PlaceAutocompleteElement = placesLib.PlaceAutocompleteElement;
    } catch (e) {
      console.warn(
        "mon50cc Maps : PlaceAutocompleteElement non disponible (plan API).",
        e.message,
      );
    }

    window.googleLibraries = {
      Map,
      AdvancedMarkerElement,
      PinElement,
      PlaceAutocompleteElement,
    };

    map = new Map(mapElement, {
      center: { lat: 48.8566, lng: 2.3522 },
      zoom: 16,
      mapId: (typeof CONFIG !== 'undefined' && CONFIG?.MAPS?.MAP_ID) ? CONFIG.MAPS.MAP_ID : "DEMO_MAP_ID",
      styles: window.isLiteMode ? [] : DARK_MAP_STYLE, // Retirer style lourd en lite
      disableDefaultUI: true,
      zoomControl: false,
      tilt: window.isLiteMode ? 0 : 45, // Pas de 3D en lite
      mapTypeId: window.isLiteMode ? "roadmap" : undefined,
      gestureHandling: "greedy",
    });

    // NEXUS ATLAS : Requêtes Spatiales - Recharger les hazards visibles lors du déplacement
    map.addListener("idle", () => {
      // Si la carte a bougé et est immobile on requête dynamiquement
      // On s'assure que la fonction est accessible via window. 
      // Puisque loadHazards() a été exporté / géré par registerAction, elle devrait être appelable 
      if (typeof loadHazards === "function") {
         loadHazards();
      }
    });

    geocoder = new google.maps.Geocoder();
    trafficLayer = new google.maps.TrafficLayer();
    trafficLayer.setMap(map);
    if (google.maps.DirectionsService) {
      window.directionsService = new google.maps.DirectionsService();
    }
    try {
      const routesLib = await google.maps.importLibrary("routes");
      window.googleLibraries.routes = routesLib;
    } catch (e) {
      console.info("mon50cc Maps : Routes API moderne non disponible, fallback vers DirectionsService/OSRM activé.");
    }

    // Autocomplete Classique pour le Départ
    const startInputOld = document.getElementById("route-start");
    let autocompleteStart = null;
    if (startInputOld && google.maps.places) {
      autocompleteStart = new google.maps.places.Autocomplete(startInputOld, {
        fields: ["geometry", "name"],
      });

      autocompleteStart.addListener("place_changed", () => {
        const searchEl = document.getElementById("route-search");
        if (searchEl && searchEl.value.trim() !== "") {
          window.searchDestination();
        }
      });
    }

    // Autocomplete Classique pour la Recherche (Destination)
    const inputOld = document.getElementById("route-search");
    if (inputOld && google.maps.places) {
      const autocompleteSearch = new google.maps.places.Autocomplete(inputOld, {
        fields: ["geometry", "name"],
      });

      autocompleteSearch.addListener("place_changed", () => {
        const place = autocompleteSearch.getPlace();
        if (!place || !place.geometry || !place.geometry.location) {
          window.searchDestination();
          return;
        }

        const destLocation = place.geometry.location;
        map.panTo(destLocation);
        map.setZoom(17);

        // Vérifier si un départ manuel a été saisi
        const manualStartEl = document.getElementById("route-start");
        const manualStartQuery = manualStartEl
          ? manualStartEl.value.trim()
          : "";

        if (manualStartQuery !== "") {
          // Si départ manuel renseigné, on lance l'itinéraire de départ manuel à destination
          geocoder.geocode(
            { address: manualStartQuery },
            (resStart, statusStart) => {
              if (statusStart === "OK") {
                const startPos = resStart[0].geometry.location;
                calculateRouteSansAutoroute(startPos, destLocation);
                const btnCancel = document.getElementById("btn-cancel-route");
                if (btnCancel) btnCancel.classList.remove("hidden");
              } else {
                speak("Lieu de départ introuvable.");
              }
            },
          );
          return;
        }

        // Sinon, utilisation du GPS
        if (!currentPosition) {
          speak(
            "Recherche de votre position GPS. L'itinéraire démarrera automatiquement dès que possible.",
          );
          window.pendingDestinationName = inputOld.value;
          return;
        }

        calculateRouteSansAutoroute(currentPosition, destLocation);
        const btnCancel = document.getElementById("btn-cancel-route");
        if (btnCancel) btnCancel.classList.remove("hidden");
      });
    }

    if (statusEl) statusEl.textContent = "Systèmes opérationnels.";
  } catch (e) {
    console.error("mon50cc Maps : Échec critique de l'initialisation :", e);
    // FALLBACK: TACTICAL RADAR MODE (Visuel plus fort)
    // eslint-disable-next-line no-restricted-syntax
mapElement.innerHTML = `
            <div class="radar-fallback" style="height:100%; width:100%; display:flex; flex-direction:column; align-items:center; justify-content:center; background:#000; color:#ffb703; font-family:monospace; border:2px solid #333;">
                <div class="radar-scanner" style="width:200px; height:200px; border-radius:50%; border:2px solid #ffb703; position:relative; margin-bottom:20px; box-shadow:0 0 20px #ffb70355;">
                    <div style="position:absolute; top:50%; left:50%; width:100px; height:2px; background:linear-gradient(90deg, #ffb703, transparent); transform-origin:left center; animation: radar-spin 2s linear infinite;"></div>
                </div>
                <div style="font-weight:900; letter-spacing:3px;">MODE_RADAR_TACTIQUE</div>
                <div style="font-size:0.7rem; color:#666; margin-top:5px;">SDK_OFFLINE | GPS_LOCKING</div>
            </div>
            <style>@keyframes radar-spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }</style>
        `;
    if (statusEl) statusEl.textContent = "Mode Radar (Fail-safe)...";
  } finally {
    if (typeof initDatabase === "function") initDatabase();
    setTimeout(() => window.startApp(), 500);
  }
};

window.startApp = function () {
  if (window.appStarted) return;
  window.appStarted = true;

  if (window.BVCManager) window.BVCManager.init();

  if (typeof loadHazards === "function") loadHazards();
  // L'utilisateur devra l'activer manuellement
  
  if (window.ExchangeMarket) {
    window.ExchangeMarket.init();
  }

  // Check Parameters
  const urlParams = new URLSearchParams(window.location.search);
  if (urlParams.has("shortcut")) {
    const sc = urlParams.get("shortcut");
    setTimeout(() => {
      if (sc === "garage") window.VirtualGarage?.openUI();
      if (sc === "danger") toggleHazardMenu();
    }, 1000);
  }

  // Lancement de la géolocalisation
  checkLegalConsent();
};

// Fonctions de menu déplacées au début pour sécurité

// ─── Wake Lock résilient (se réactive automatiquement en cas de perte) ────────
let wakeLockRef = null;
async function requestWakeLock() {
  if (!("wakeLock" in navigator)) return;
  try {
    wakeLockRef = await navigator.wakeLock.request("screen");

    // Réacquérir automatiquement quand l'onglet redevient visible
    wakeLockRef.addEventListener("release", () => {
      console.warn(
        "mon50cc GPS : Wake Lock perdu, réacquisition programmée.",
      );
      wakeLockRef = null;
    });
  } catch (err) {
    console.warn("mon50cc GPS : Wake Lock refusé :", err.message);
  }
}

// Réacquérir le Wake Lock quand l'app revient au premier plan
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    if (!wakeLockRef) requestWakeLock();
    // Relancer le GPS de force car iOS/Android tuent souvent le watcher en arrière-plan
    if (hasLocationConsent()) {
      console.log("mon50cc GPS : App resume, relance du GPS pour forcer le fix.");
      window.retryGps();
    }
  }
});

// ── Garde de consentement : vérifie si l'utilisateur a accepté la divulgation ──
// Le GPS dépend uniquement de l'écran « Utilisation de vos données de localisation »
// (divulgation exigée par Google Play), pas de la bannière de cookies Axeptio.
const getSmoothedSpeed = createSpeedSmoother(5);

function updatePosition(position) {
  // Arrêt du mode basse précision si on récupère un signal GPS correct (< 100 m)
  stopLowAccuracyFallback(position.coords.accuracy);
  // Position sans vitesse (Wi-Fi, certains téléphones) : on ne sait pas si le pilote roule, donc une
  // chute n'est pas écartée comme « à l'arrêt » (isFallImpact, sos-alert.js : dans le doute, on alerte)
  if (Number.isFinite(position.coords.speed)) window.lastGpsFixAt = Date.now();
  const lat = position.coords.latitude;
  const lng = position.coords.longitude;
  const speed = position.coords.speed;
  const accuracy = position.coords.accuracy;

  const oldPos = currentPosition;
  // Heure du relevé : sans elle, le SOS prendrait une vieille position pour la position actuelle
  currentPosition = { lat, lng, accuracy, timestamp: position.timestamp || Date.now() };
  hideGpsBanner();

  // Premier FIX : log et welcome
  if (!oldPos) {
    if (map) {
      if (!window.hasWelcomed) {
        window.hasWelcomed = true;
        if (typeof triggerRegionalWelcome === "function") {
          triggerRegionalWelcome(lat, lng);
        }
      }

      // Si une destination attendait le GPS, on la lance maintenant
      if (window.pendingDestinationName) {
        const savedName = window.pendingDestinationName;
        window.pendingDestinationName = null;
        document.getElementById("route-search").value = savedName;
        window.searchDestination();
      }
    }
  }

  // Centrage sur chaque position, sans animation (aussi le premier centrage, au démarrage),
  // sauf si le pilote a déplacé la carte (map-follow.js)
  const follow = map ? followsPilot(map, (speed || 0) * 3.6 > 5) : false;
  if (follow) {
    map.setCenter(currentPosition);
  }

  if (window.updatePositionLeaflet) {
    window.updatePositionLeaflet(lat, lng);
  }

  if (window.OracleEngine) window.OracleEngine.updateRegion(lat, lng);

  // Sécurité: accuracy peut être null sur certains appareils
  const safeAccuracy = accuracy || 0;

  // Vitesse (HUD) avec Smoothing Neural
  const speedIsNull = speed === null;
  const rawSpeed = !speedIsNull && speed >= 0 ? speed * 3.6 : 0;
  const speedKmh = Math.round(getSmoothedSpeed(rawSpeed, speedIsNull));
  // Vitesse brute, pas la moyenne (qui reste haute quelques secondes après un arrêt brusque) : confirme une chute.
  // Heure d'arrivée du relevé, comparée à l'heure du choc sur la même horloge
  if (!speedIsNull && rawSpeed > 10) window.lastMovingFixAt = Date.now();
  const speedEl = document.getElementById("speed");
  const speedBar = document.getElementById("speed-bar");

  if (speedEl) {
    speedEl.textContent = speedKmh;
    if (speedBar) {
      const percentage = Math.min((speedKmh / 80) * 100, 100);
      speedBar.style.width = `${percentage}%`;
    }

    // Effet de vitesse sur le HUD adapté à la motorisation
    const motorType = window.session?.motor || "2t";
    const isMicroMobility = motorType === "trottinette" || motorType === "velo";
    const fastThreshold = isMicroMobility ? 24 : 40;
    const warnThreshold = isMicroMobility ? 18 : 25;

    if (speedKmh > fastThreshold) {
      speedEl.parentElement.classList.add("fast");
      speedEl.style.color = "var(--danger)";
      vibrate(50);
    } else if (speedKmh > warnThreshold) {
      speedEl.parentElement.classList.remove("fast");
      speedEl.style.color = "var(--accent)";
    } else {
      speedEl.parentElement.classList.remove("fast");
      speedEl.style.color = "var(--neon-blue)";
    }

    // Dynamic Glow based on speed
    const hud = document.getElementById("hud");
    if (hud) {
      const glow = Math.min(speedKmh / 2, 20);
      hud.style.boxShadow = `0 0 ${20 + glow}px rgba(0, 242, 255, ${0.5 + speedKmh / 200})`;
    }

    // DYNAMIC MAP INTELLIGENCE (Auto-Zoom & Tilt)
    if (map) {
      if (speedKmh > 5) {
        window.lastRidingAt = Date.now();
      }

      // Innovation: Map adapts to rider pace (Invisibly)
      let targetZoom = 17;
      let targetTilt = 30;

      if (speedKmh > 40) {
        targetZoom = 14.5; // Long range for safety
        targetTilt = 60; // High perspective
      } else if (speedKmh > 10) {
        targetZoom = 16.5;
        targetTilt = 45;
      } else if (speedKmh < 3) {
        targetTilt = 0; // Standard flat view (même zoom : le bruit du GPS le faisait changer à l'arrêt)
      }

      // Smooth adjustment to prevent jitter
      // Zoom automatique seulement quand l'allure change : sinon il annulait le zoom du pilote à chaque position
      if (window.autoZoom !== targetZoom) map.setZoom((window.autoZoom = targetZoom));
      if (map.getTilt() !== targetTilt) map.setTilt(targetTilt);
    }

    // vMax Tracking (NEW v25) — seulement avec un profil chargé. Sans ce test, un visiteur
    // non connecté provoquait une erreur qui interrompait la suite (météo, dangers proches).
    if (window.session && (!window.session.vMax || speedKmh > window.session.vMax)) {
      window.session.vMax = speedKmh;
      secureSetItem("session", JSON.stringify(window.session));
    }
  }

  const wasRiding = window.isRiding;
  window.isRiding = speedKmh > 2;
  if (wasRiding && !window.isRiding) {
    if (typeof Habits !== "undefined" && currentPosition)
      Habits.recordEnd(currentPosition);
  }
  calculateDistanceAndBadges(lat, lng);

  // Rendu Map (uniquement en ligne)
  if (map) {
    if (!userMarker) {
      const totalKm = window.session?.totalDistance || 0;
      const color = totalKm >= 10000 ? "#B9F2FF" : "#cca000"; // DIAMANT SI 10000KM
      const shadow =
        totalKm >= 10000
          ? "0 0 20px #B9F2FF"
          : "0 0 15px rgba(204, 160, 0, 0.9)";

      // Detection du type de vehicule pour l'icone
      const vehicleIcon = window.getVehicleIcon(
        window.session?.brand,
        window.session?.model,
      );

      const iconContent = document.createElement("div");
      // eslint-disable-next-line no-restricted-syntax
iconContent.innerHTML = `<div style="background-color: #1a1a1a; color: ${color}; font-size: 16px; display: flex; align-items: center; justify-content: center; width: 34px; height: 34px; border-radius: 50%; border: 2px solid white; box-shadow: ${shadow}; transition: all 0.5s ease;"><i class="fa-solid ${vehicleIcon}"></i></div>`;

      try {
        if (!window.googleLibraries || !window.googleLibraries.AdvancedMarkerElement) {
           console.warn("AdvancedMarkerElement not loaded, map might not show user marker correctly.");
        } else {
           userMarker = new window.googleLibraries.AdvancedMarkerElement({
             map: map,
             position: currentPosition,
             title: "Votre Position",
             content: iconContent,
           });
        }
      } catch (e) {
        console.error("Marker init fail", e);
      }

      accuracyCircle = new google.maps.Circle({
        map: map,
        center: currentPosition,
        radius: safeAccuracy / 2,
        fillColor: "#ffffff",
        fillOpacity: 0.1,
        strokeColor: "#ffffff",
        strokeWeight: 1,
      });

      if (follow) {
        map.setCenter(currentPosition);
        map.panBy(0, -100, { animate: false });
      }
    } else {
      const totalKm = window.session?.totalDistance || 0;
      const color = totalKm >= 10000 ? "#B9F2FF" : "#cca000";

      if (userMarker.content) {
        const innerDiv = userMarker.content.querySelector("div");
        if (innerDiv) {
          innerDiv.style.color = color;
          innerDiv.style.boxShadow =
            totalKm >= 10000
              ? "0 0 20px #B9F2FF"
              : "0 0 15px rgba(204, 160, 0, 0.9)";
        }
      }

      if (userMarker.setPosition) {
        userMarker.setPosition(currentPosition);
      } else {
        userMarker.position = currentPosition;
      }

      if (accuracyCircle && accuracyCircle.setCenter) {
        accuracyCircle.setCenter(currentPosition);
        accuracyCircle.setRadius(safeAccuracy / 2);
      }

      // On recentre et on décale pour la visibilité. Sans animation : le décalage interrompait le
      // glissement en cours et la carte dérivait de 100 px à chaque position, même à l'arrêt.
      if (follow) {
        map.setCenter(currentPosition);
        map.panBy(0, -100, { animate: false });
      }
    }
  }

  // Météo Auto : récupérée au premier fix GPS puis toutes les 15 min (avant : une seule fois
  // par session). Une tentative par minute au plus, même si la requête échoue.
  if (
    typeof window.fetchWeather === "function" &&
    weatherIsStale(window.currentWeather) &&
    Date.now() - (window.lastWeatherFetchAt || 0) > 60000
  ) {
    window.lastWeatherFetchAt = Date.now();
    window.fetchWeather(lat, lng);
  }

  // --- NEW: Hazard Proximity Verification ---
  checkHazardProximity(lat, lng);
  checkAccidentZone(lat, lng);
  checkZfeEntry(lat, lng); // entrée dans une zone à faibles émissions (vignette Crit'Air)
  // Guidage vocal en route (virages, temps restant, recalcul, arrivée), pause après 2 h, retour du GPS
  onGpsFix(lat, lng, { moving: window.isRiding, accuracy: safeAccuracy });
  checkFerryProximity(lat, lng);
}

const getDistance = distanceMeters;

// --- NEW: Auto Night Mode ---
function checkNightMode() {
  const isNight = isNightHour(new Date().getHours());
  if (isNight && !nightModeActive) {
    document.body.classList.add("night-theme");
    nightModeActive = true;
    speak("Mode nuit activé.");
  } else if (!isNight && nightModeActive) {
    document.body.classList.remove("night-theme");
    nightModeActive = false;
  }
}
// --- NEW v25: TELEMETRY & LEAN ANGLE ---
window.addEventListener("deviceorientation", (e) => {
  if (!window.isRiding) return;

  const lean = Math.round(e.gamma); // Tilt left/right
  currentLeanAngle = Math.abs(lean);
  if (currentLeanAngle > maxLeanAngle) {
    maxLeanAngle = currentLeanAngle;
    window.maxLeanAngle = maxLeanAngle;
  }

  const horizon = document.querySelector(".horizon-line");
  if (horizon) {
    horizon.style.transform = `rotate(${-lean}deg)`;
  }

});

setInterval(checkNightMode, 60000);
checkNightMode();
// --- Action Registry (ESM) ---
registerAction('requestWakeLock', requestWakeLock);
registerAction('hasLocationConsent', hasLocationConsent);
registerAction('checkLegalConsent', checkLegalConsent);
registerAction('showGpsBanner', showGpsBanner);
registerAction('hideGpsBanner', hideGpsBanner);
registerAction('startGeolocation', startGeolocation);
registerAction('activateLowAccuracyFallback', activateLowAccuracyFallback);
registerAction('getSmoothedSpeed', getSmoothedSpeed);
registerAction('updatePosition', updatePosition);
registerAction('getDistance', getDistance);
registerAction('checkHazardProximity', checkHazardProximity);
registerAction('vibrate', vibrate);
registerAction('speak', speak);
registerAction('checkNightMode', checkNightMode);
