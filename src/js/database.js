import { secureSetItem } from './config.js';
import { registerAction } from './actionRegistry.js';
import { signalerAuServeur, dangersAutour } from './points.js';
import { loadHazards } from './hazard-reports.js';

/**
 * DATABASE MANAGER - mon50ccetmoi
 * Dangers de la communauté, relus sur le serveur souverain.
 */

function initDatabase() {
  try {
    // Démarrer l'écoute temps réel des dangers
    syncHazards();
  } catch (e) {
    console.warn("Database init fail :", e);
  }
}



// --- SYNCHRONISATION DES DANGERS (COMMUNAUTÉ) ---

function syncHazards() {
  // Relus toutes les minutes autour du pilote
  const refresh = async () => {
    const pos = window.currentPosition;
    if (!pos) return;
    const list = await dangersAutour(pos.lat, pos.lng, 25);
    if (!list) return; // serveur muet : on garde les dangers déjà connus
    secureSetItem("hazards", JSON.stringify(list));
    loadHazards();
  };
  setInterval(refresh, 60000);
  setTimeout(refresh, 3000); // laisse le GPS donner une première position
}

window.publishHazardCloud = async function (hazard) {
  if (
    window.GuardianBot &&
    !window.GuardianBot.analyzeContent("Signalement", hazard, hazard.author)
  ) {
    return false;
  }

  const hazardId = await signalerAuServeur({
    type: hazard.type, lat: hazard.lat, lng: hazard.lng ?? hazard.lon, description: hazard.description,
  });
  if (hazardId && window.BVCManager) window.BVCManager.add(25, "RADAR_HAZARD_REPORTED", { hazardId });
  return Boolean(hazardId);
};

window.isUserBanned = function () {
  if (!window.session) return false;
  const bannedUntil = window.session.bannedUntil || 0;
  return Date.now() < bannedUntil;
};

// --- Action Registry (ESM) ---
registerAction('initDatabase', initDatabase);

registerAction('syncHazards', syncHazards);
