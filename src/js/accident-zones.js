/**
 * accident-zones.js — Alerte à l'approche d'un endroit où des cyclomoteurs ou voiturettes ont eu
 * plusieurs accidents (scripts/build-accidents-zones.js, données hébergées chez nous : rien n'est envoyé).
 */
import { speak, vibrate } from "./voice-engine.js";

const ALERT_M = 150; // environ 12 s à 45 km/h
const REARM_M = 400; // marge pour que le GPS qui hésite ne fasse pas répéter
export const ACCIDENT_MESSAGE = "Plusieurs accidents ici ces dernières années, prudence.";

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
  if (!nextAccidentZone(zones, lat, lng, announced)) return;
  speak(ACCIDENT_MESSAGE);
  vibrate(60);
  const toast = document.createElement("div");
  toast.className = "hazard-toast glassmorphism";
  toast.setAttribute("role", "status");
  toast.textContent = `${ACCIDENT_MESSAGE} (Source : ONISR, 2021-2025)`;
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), 10000);
}
