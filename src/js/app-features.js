import { db, auth, CONFIG, secureGetItem, secureSetItem } from './config.js';
import { registerAction } from './actionRegistry.js';
import { describeWeather } from './weather-advice.js';
import { distanceMeters } from './geo-math.js';
import { chargerVigilance, texteZonesRouges } from './vigilance-meteo.js';

// NOTE : secureSetItem / secureGetItem sont définis dans config.js (chargé avant ce script).

// --- 7. SERVICES (Météo, Boussole, Garage) ---
window.fetchWeather = async function (lat, lon) {
  try {
    // Météo-France AROME PI par notre serveur (clé gardée sur le serveur), depuis le 11/12/2026 ;
    // avant : Open-Meteo. Position arrondie à ~1 km : la météo n'a pas besoin de plus (RGPD).
    // La « vigilance rouge » calculée ici à partir d'Open-Meteo est retirée : seule celle de
    // Météo-France (checkVigilanceRouge) est affichée.
    const api = CONFIG.SOVEREIGN?.ACTIF && CONFIG.SOVEREIGN.API_URL;
    if (!api) return;
    const res = await fetch(`${String(api).replace(/\/+$/, "")}/meteo/point?lat=${Number(lat).toFixed(2)}&lng=${Number(lon).toFixed(2)}`);
    const data = await res.json();
    // Météo-France indisponible ou hors de son domaine : rien plutôt qu'une météo inventée
    if (!res.ok || data.fallback || data.horsZone) return;
    const temp = Number.isFinite(data.temp) ? data.temp : null;
    const rafales = Number.isFinite(data.rafales) ? data.rafales : null;
    const issues = Array.isArray(data.issues) ? data.issues : [];

    // Conseil tiré de la vraie météo (même texte que l'Assistant Trajet)
    const advice = describeWeather({ temp, rafales, issues }, new Date().getHours());
    const alertMsg = ["storm", "ice", "rain", "fog", "wind"].includes(advice.type) ? advice.message : "";

    // Météo réelle partagée avec la bulle météo et l'Assistant Trajet
    window.currentWeather = { temp, rafales, issues, at: Date.now() };

    const wHud = document.getElementById("weather-hud");
    if (wHud) {
      // On met à jour les cases (avant : innerHTML effaçait la case du vent)
      const tempEl = document.getElementById("weather-temp");
      const windEl = document.getElementById("weather-wind");
      if (tempEl) tempEl.textContent = temp === null ? "--°C" : `${temp}°C`;
      if (windEl) {
        // Rafales : AROME PI ne donne pas le vent moyen
        windEl.textContent = rafales === null ? "-- km/h" : `rafales ${rafales} km/h`;
        windEl.style.color = rafales > 40 ? "#ffb703" : "#00d2ff";
      }
      const iconEl = wHud.querySelector("i");
      if (iconEl) {
        iconEl.className = `fa-solid ${advice.icon}`;
        iconEl.style.color = advice.color;
      }
      if (alertMsg) wHud.classList.add("weather-alert");
      else wHud.classList.remove("weather-alert");
    }

    document.dispatchEvent(new CustomEvent("mon50cc:weather", { detail: window.currentWeather }));

    if (alertMsg && !window.lastWeatherAlert) {
      speak(alertMsg);
      window.lastWeatherAlert = true;
      setTimeout(() => (window.lastWeatherAlert = false), 3600000); // Reset alerte toutes les heures
    }
  } catch (e) {
    console.warn("Météo fail");
  }
};


// --- 8. GAMIFICATION ODOMETRE ---
let lastPositionForOdometer = null;
function calculateDistanceAndBadges(lat, lng) {
  if (!window.session) return;
  window.session.totalDistance = window.session.totalDistance || 0;
  window.session.rodageKm = window.session.rodageKm || 0;

  if (lastPositionForOdometer) {
    // Distance parcourue depuis la dernière position, en km
    const d = distanceMeters(lastPositionForOdometer.lat, lastPositionForOdometer.lng, lat, lng) / 1000;

    if (d > 0.005 && d < 0.2) {
      window.session.totalDistance += d;

      // CUMUL MODE RODAGE
      if (window.isRodageActive) {
        window.session.rodageKm += d;
      }

      secureSetItem("session", JSON.stringify(window.session));
    }
  }
  lastPositionForOdometer = { lat, lng };
}

// --- OFFLINE MANAGEMENT ---
window.addEventListener("online", updateOnlineStatus);
window.addEventListener("offline", updateOnlineStatus);

function updateOnlineStatus() {
  const condition = navigator.onLine ? "online" : "offline";
  if (condition === "offline") {
    const toast = document.createElement("div");
    toast.id = "offline-toast";
    toast.style =
      "position:fixed; bottom:80px; left:50%; transform:translateX(-50%); background:rgba(231,76,60,0.9); color:white; padding:10px 20px; border-radius:30px; z-index:10000; font-size:0.8rem; display:flex; align-items:center; gap:10px; box-shadow:0 4px 15px rgba(0,0,0,0.5);";
    // eslint-disable-next-line no-restricted-syntax
toast.innerHTML = '<i class="fa-solid fa-plane"></i> Mode hors-ligne - Navigation limitée';
    document.body.appendChild(toast);
    speak("Mode hors connexion activé.");
  } else {
    const toast = document.getElementById("offline-toast");
    if (toast) {
      toast.style.background = "rgba(46,204,113,0.9)";
      // eslint-disable-next-line no-restricted-syntax
toast.innerHTML = '<i class="fa-solid fa-wifi"></i> Connexion rétablie';
      setTimeout(() => toast.remove(), 3000);
      speak("Connexion rétablie.");
    }
  }
}

// --- SECURITY LOGIC ENGINE ---

function checkFerryProximity(lat, lng) {
  if (!window.routeFerries || window.routeFerries.length === 0) return;

  const p1 = new google.maps.LatLng(lat, lng);

  window.routeFerries.forEach((ferryStep, index) => {
    const p2 = ferryStep.start_location;
    const dist = google.maps.geometry.spherical.computeDistanceBetween(p1, p2);

    // Alerte à 1km (1000 mètres)
    if (dist < 1000 && lastSpokenFerryIndex !== index) {
      speak("ferry_ahead");
      lastSpokenFerryIndex = index;

    }
  });
}

// --- AUTO-BOOT & FAIL-SAFE ---
// On s'assure que le mode holographique n'est pas actif au démarrage (Correction Bug Web)
document.body.classList.remove("holographic-mode");

// Si le SDK Maps est déjà là, on lance manuellement
if (typeof google !== "undefined" && google.maps) {
  window.mapsSDKLoaded = true;
  if (typeof window.initMapController === "function") {
    window.initMapController();
  }
}

// --- ORACLE: MESSAGES RÉGIONAUX MULTILINGUES ---
window.hasWelcomed = false;

const REGION_MESSAGES = {
  bretagne:
    "Bienvenue en Bretagne. Prudence sur les routes potentiellement humides.",
  normandie:
    "Bienvenue en Normandie. Restez vigilant face au vent et aux averses.",
  "île-de-france":
    "Bienvenue en Île-de-France. Densité de trafic élevée, gardez vos distances.",
  "provence-alpes-côte d'azur":
    "Bienvenue dans le Sud. La route est dégagée. Pensez à vous hydrater.",
  "auvergne-rhône-alpes":
    "Bienvenue en région Rhône-Alpes. Attention aux routes sinueuses en montagne.",
  "nouvelle-aquitaine":
    "Bienvenue en Nouvelle-Aquitaine. De belles balades en perspective.",
  occitanie: "Bienvenue en Occitanie. Soleil et belles routes vous attendent.",
  "hauts-de-france": "Bienvenue dans les Hauts-de-France. Gardez le contrôle.",
  "grand est": "Bienvenue dans le Grand Est. Excellente balade.",
  "bourgogne-franche-comté":
    "Bienvenue en Bourgogne. Conduite souple recommandée.",
  "pays de la loire": "Bienvenue. L'Oracle est connecté pour votre balade.",
  default: "Oracle connecté. Position GPS établie, prêt pour le départ.",
};

window.triggerRegionalWelcome = function (lat, lng) {
  // Seule la région compte : position arrondie à ~1 km et réponse au niveau région (zoom=5)
  const url = `https://nominatim.openstreetmap.org/reverse?format=json&zoom=5&lat=${Number(lat).toFixed(2)}&lon=${Number(lng).toFixed(2)}&accept-language=fr`;
  fetch(url)
    .then((response) => response.json())
    .then((data) => {
      let regionKey = "default";
      if (data && data.address) {
        let regionName = data.address.state || data.address.region || "";
        regionName = regionName.toLowerCase();
        for (let key in REGION_MESSAGES) {
          if (key !== "default" && regionName.includes(key)) {
            regionKey = key;
            break;
          }
        }
      }
      if (window.OracleEngine) {
        window.OracleEngine.currentRegion = regionKey;
        window.OracleEngine._regionSetByNominatim = regionKey !== "default";
      }
      speak(REGION_MESSAGES[regionKey], { greet: true });
    })
    .catch((err) => {
      console.error("Erreur Geocoding Inverse pour Oracle:", err);
      speak(REGION_MESSAGES["default"], { greet: true });
    });
};

// --- 2. GRIP INDEX & 6. IA WINGMAN ---
window.rideStartTime = null;

setInterval(() => {
  // Calcul du Grip Index
  const tempEl = document.getElementById("weather-hud");
  let grip = 100;
  if (tempEl) {
    const tempText = tempEl.innerText;
    const temp = parseInt(tempText);
    if (!isNaN(temp)) {
      if (temp < 10) grip -= 10;
      if (temp < 5) grip -= 20;
      if (window.precipRate && window.precipRate > 0) grip -= 30; // Si precip
    }
  }
  const gripHud = document.getElementById("grip-hud");
  if (gripHud) {
    gripHud.innerText = grip + "%";
    gripHud.style.color =
      grip > 70 ? "#00ffff" : grip > 40 ? "#f1c40f" : "#ff4d4d";
  }

  if (grip <= 50 && !window.blackIceAlerted) {
    speak(
      "Alerte Verglas et adhérence réduite détectée. Grip en dessous de 50 pour cent.",
    );
    window.blackIceAlerted = true;
  }

  // IA Wingman (Temps de conduite et rappels réguliers)
  if (window.isRiding) {
    if (!window.rideStartTime) window.rideStartTime = Date.now();
    const rideDuration = (Date.now() - window.rideStartTime) / 60000; // minutes

    window.wingmanAlertCount = window.wingmanAlertCount || 0;
    const currentPeriod = Math.floor(rideDuration / 45); // Vérifie chaque tranche de 45 min

    if (currentPeriod > window.wingmanAlertCount) {
      speak(
        "Vous roulez depuis 45 minutes. Attention à la fatigue, envisagez une pause bientôt.",
      );
      window.wingmanAlertCount = currentPeriod;
    }
  } else {
    window.rideStartTime = null;
    window.wingmanAlertCount = 0;
    window.blackIceAlerted = false;
  }
}, 30000); // Check toutes les 30s

// ============================================================
// --- 6. VIGILANCE ROUGE MÉTÉO-FRANCE ---
// ============================================================
window.checkVigilanceRouge = async function () {
  try {
    // Par le serveur souverain (clé Météo-France gardée sur le serveur, jamais dans l'appli)
    const vigilance = await chargerVigilance(CONFIG.SOVEREIGN);
    // Serveur pas encore en ligne ou Météo-France indisponible : on ne change rien à l'affichage
    if (!vigilance) return;

    const banner = document.getElementById("vigilance-rouge-banner");
    const textEl = document.getElementById("vigilance-rouge-text");

    if (vigilance.zonesRouges.length > 0 && banner && textEl) {
      const titre = document.createElement("strong");
      titre.textContent = "VIGILANCE ROUGE MÉTÉO-FRANCE :";
      textEl.replaceChildren(
        "🚨 ",
        titre,
        ` ${texteZonesRouges(vigilance.zonesRouges)}. Soyez extrêmement prudents, limitez vos déplacements en 2-roues.`,
      );
      banner.style.display = "block";

      // Notification vocale (uniquement si ce n'est pas déjà affiché pour éviter le spam)
      if (banner.dataset.alerted !== "true" && typeof speak === "function") {
        speak(
          "Alerte de sécurité absolue. Vigilance Rouge Météo France en cours.",
        );
        banner.dataset.alerted = "true";
      }
    } else if (banner) {
      banner.style.display = "none";
      banner.dataset.alerted = "false";
    }
  } catch (err) {
    console.warn("[Vigilance] Erreur de récupération :", err);
  }
};

// Initialisation et Polling (Toutes les 5 minutes)
setTimeout(() => {
  if (typeof window.checkVigilanceRouge === "function") {
    window.checkVigilanceRouge();
    setInterval(window.checkVigilanceRouge, 300000); // 5 minutes
  }
}, 5000); // Lancement 5 secondes après le chargement de l'app

// --- Action Registry (ESM) ---
registerAction('calculateDistanceAndBadges', calculateDistanceAndBadges);
registerAction('updateOnlineStatus', updateOnlineStatus);
registerAction('checkFerryProximity', checkFerryProximity);
