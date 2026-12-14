/**
 * hazard-alerts.js — Alertes de danger pendant la conduite : à chaque position GPS, on regarde
 * les dangers signalés autour du pilote et on prévient (voix, écran rouge, « Toujours là ? »).
 *
 * Sorti de app-core.js (étape 5 du plan de dette technique, 7/11/2026). Corrigé au passage :
 * - un danger était reconnu par la somme latitude + longitude : deux dangers différents ayant
 *   la même somme se masquaient l'un l'autre. Il est maintenant reconnu par ses coordonnées ;
 * - le type de danger (texte saisi par un utilisateur) était inséré comme du HTML.
 */
import { secureGetItem, secureSetItem } from "./config.js";
import { distanceMeters } from "./geo-math.js";
import { hazardLabel, isAnimalType } from "./points-core.js";
import { pointsSouverains } from "./points.js";
import { speak, vibrate } from "./voice-engine.js";

/** Distances et durée des alertes */
export const HAZARD_RULES = {
  RED_ALERT_RADIUS_M: 1000, // « danger immédiat »
  RED_ALERT_MAX_AGE_MIN: 15, // au-delà, le signalement est trop ancien
  ANIMAL_RADIUS_M: 500, // animaux : on prévient plus tôt
  STANDARD_RADIUS_M: 100, // autres dangers (trou, gravillons…)
};

/** Identifiant d'un danger : ses coordonnées */
export function hazardKey(h) {
  return `${h.lat},${h.lon}`;
}

/**
 * Quelle alerte donner pour ce danger, à cette distance ? (fonction pure, testée)
 * @returns {"red"|"animal"|"standard"|null}
 */
export function hazardAlertFor(h, distance, now = Date.now()) {
  if (!h || !Number.isFinite(distance)) return null;
  if (h.type === "danger_immediat") {
    const ageMin = (now - new Date(h.date).getTime()) / 60000;
    return distance < HAZARD_RULES.RED_ALERT_RADIUS_M && ageMin <= HAZARD_RULES.RED_ALERT_MAX_AGE_MIN ? "red" : null;
  }
  if (isAnimalType(h.type)) {
    return distance < HAZARD_RULES.ANIMAL_RADIUS_M ? "animal" : null;
  }
  return distance < HAZARD_RULES.STANDARD_RADIUS_M ? "standard" : null;
}

function readHazards() {
  try {
    const raw = secureGetItem("hazards");
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch (_) {
    return []; // stockage illisible : aucune alerte plutôt qu'un plantage en pleine route
  }
}

// Dangers déjà annoncés. Avant, seul le dernier était retenu : avec deux dangers proches,
// l'app les répétait en boucle à chaque position GPS.
const announced = new Set();
// Un danger annoncé peut l'être de nouveau quand on s'en est éloigné (prochain passage)
const FORGET_DISTANCE_M = 2000;

/** Appelée à chaque position GPS (app-core.js, updatePosition) */
export function checkHazardProximity(lat, lng) {
  readHazards().forEach((h) => {
    const dist = distanceMeters(lat, lng, h.lat, h.lon);
    const key = hazardKey(h);
    if (dist > FORGET_DISTANCE_M) announced.delete(key);

    const alert = hazardAlertFor(h, dist);
    if (!alert || announced.has(key)) return;
    announced.add(key);

    if (alert === "red") {
      triggerRedAlert(Math.round(dist));
      return;
    }
    speak(
      alert === "animal"
        ? `Attention, ${hazardLabel(h.type)} signalé à environ 500 mètres. Restez vigilant.`
        : `Attention, signalé à proximité : ${hazardLabel(h.type)}.`,
    );
    if (h.id) showHazardConfirmation(h); // sans identifiant : notre propre signalement, pas encore relu du serveur
  });
}

/**
 * Danger immédiat signalé tout près : annonce vocale + bord de l'écran rouge clignotant.
 * La description n'est jamais lue : c'est le texte libre d'un inconnu, et le pilote roule.
 */
export function triggerRedAlert(distance) {
  speak(`Attention, danger immédiat signalé à ${distance} mètres. Restez vigilant.`);

  const overlay = document.createElement("div");
  overlay.style =
    "position:fixed; top:0; left:0; width:100%; height:100%; box-shadow: inset 0 0 50px 20px rgba(255, 0, 0, 0.8); z-index:999999; pointer-events:none; transition: opacity 0.5s;";
  document.body.appendChild(overlay);

  let count = 0;
  const interval = setInterval(() => {
    overlay.style.opacity = count % 2 === 0 ? "0" : "1";
    count++;
    if (count > 10) {
      clearInterval(interval);
      overlay.remove();
    }
  }, 500);
}

/** Petite fenêtre « Toujours là : <danger> ? » (8 secondes) */
export function showHazardConfirmation(h) {
  const toast = document.createElement("div");
  toast.className = "hazard-toast glassmorphism";

  const question = document.createElement("p");
  const label = document.createElement("strong");
  label.textContent = hazardLabel(h.type);
  question.append("Toujours là : ", label, " ?");

  const buttons = document.createElement("div");
  buttons.style.cssText = "display:flex; gap:10px;";
  const yes = document.createElement("button");
  yes.addEventListener("click", () => { toast.remove(); confirmHazard(h, true); });
  yes.textContent = "✅ Oui";
  const no = document.createElement("button");
  no.addEventListener("click", () => { toast.remove(); confirmHazard(h, false); });
  no.textContent = "❌ Non";
  buttons.append(yes, no);

  toast.append(question, buttons);
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), 8000);
}

/**
 * Réponse à « Toujours là ? » : votée sur le serveur, qui masque le danger quand assez de pilotes le
 * disent disparu. « Non » le retire aussi de ce téléphone, retrouvé par son identifiant : la liste a pu
 * être relue entre la question et la réponse.
 */
export async function confirmHazard(h, exists) {
  vibrate(30);
  if (!exists) {
    secureSetItem("hazards", JSON.stringify(readHazards().filter((x) => x.id !== h.id)));
  }
  try {
    await pointsSouverains.voterDanger(h.id, exists ? "confirm" : "resolve");
    speak(exists ? "Merci de votre vigilance." : "Merci, votre réponse est envoyée.");
  } catch (e) {
    console.warn("[Dangers] Réponse non envoyée :", e && e.message);
    speak("Votre réponse n'a pas pu être envoyée.");
  }
  if (typeof window.loadHazards === "function") window.loadHazards();
}

window.triggerRedAlert = triggerRedAlert;
