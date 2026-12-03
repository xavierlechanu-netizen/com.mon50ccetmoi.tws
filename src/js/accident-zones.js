/**
 * accident-zones.js — Alerte à l'approche d'un endroit où des cyclomoteurs ou voiturettes ont eu
 * plusieurs accidents (scripts/build-accidents-zones.js, données hébergées chez nous : rien n'est envoyé).
 */
import { speak, vibrate } from "./voice-engine.js";
import { secureGetItem } from "./config.js";

const ALERT_M = 150; // environ 12 s à 45 km/h
const REARM_M = 400; // marge pour que le GPS qui hésite ne fasse pas répéter
export const ACCIDENT_MESSAGE = "Plusieurs accidents ici ces dernières années, prudence.";
export const REINFORCED_MESSAGE = "Accidents recensés ici et danger signalé par des pilotes. Ralentissez.";
const NOT_A_DANGER = /police|radar/i; // un contrôle n'est pas un danger de la route

const meters = (lat, lng, [zLat, zLng]) =>
  Math.hypot((lat - zLat) * 111320, (lng - zLng) * 111320 * Math.cos((lat * Math.PI) / 180));

/** Zone à annoncer à cette position, sinon null. `announced` : zones déjà dites, tenu à jour ici. */
export function nextAccidentZone(zones, lat, lng, announced) {
  for (const z of announced) if (meters(lat, lng, z) > REARM_M) announced.delete(z);
  const found = zones.filter((z) => meters(lat, lng, z) <= ALERT_M);
  const fresh = found.some((z) => announced.has(z)) ? null : found[0] || null;
  found.forEach((z) => announced.add(z)); // zones voisines : une seule annonce
  return fresh;
}

/** Message pour la zone : renforcé si un danger signalé ({lat, lon, type}, hazard-reports.js) s'y trouve. */
export function accidentMessage(zone, hazards) {
  const confirmed = hazards.some((h) => !NOT_A_DANGER.test(h.type) && meters(h.lat, h.lon, zone) <= ALERT_M);
  return confirmed ? REINFORCED_MESSAGE : ACCIDENT_MESSAGE;
}

function reportedHazards() {
  try {
    const list = JSON.parse(secureGetItem("hazards") || "[]");
    return Array.isArray(list) ? list : [];
  } catch {
    return []; // stockage illisible : message simple
  }
}

let zones = null;
let loading = false;
const announced = new Set();

/** Appelée à chaque position GPS (app-core.js). */
export function checkAccidentZone(lat, lng) {
  if (!zones) {
    if (!loading) {
      loading = true;
      fetch("/data/accidents-50cc.json")
        .then((r) => (r.ok ? r.json() : []))
        .then((data) => (zones = data))
        .catch(() => (loading = false)); // hors ligne : on réessaiera
    }
    return;
  }
  const zone = nextAccidentZone(zones, lat, lng, announced);
  if (!zone) return;
  const message = accidentMessage(zone, reportedHazards());
  speak(message);
  vibrate(60);
  const toast = document.createElement("div");
  toast.className = "hazard-toast glassmorphism";
  toast.setAttribute("role", "status");
  toast.textContent = `${message} (Source : ONISR, 2021-2025)`;
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), 10000);
}
