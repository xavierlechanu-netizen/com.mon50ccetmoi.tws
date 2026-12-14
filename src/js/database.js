import { db, auth, secureGetItem, secureSetItem } from './config.js';
import { registerAction } from './actionRegistry.js';
import { pointsSouverains, signalerAuServeur, dangersAutour } from './points.js';
import { loadHazards } from './hazard-reports.js';

/**
 * DATABASE MANAGER - mon50ccetmoi
 * Gestion de la synchronisation en temps réel via Firebase Firestore.
 */

// Alias local pour rétrocompatibilité (déjà importé depuis config.js)

function initDatabase() {
  try {
    // Initialisation Firebase (si pas déjà fait par auth.js)
    // Centralisé dans config.js
    // db est importé. Firebase 10 gère l'instance.

    // Connexion aux émulateurs en environnement local pour éviter de toucher à la production
    if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
      try {
        db.useEmulator('localhost', 8080);
        if (typeof firebase.auth === 'function') {
          firebase.auth().useEmulator('http://localhost:9099');
        }
        console.log("[FIREBASE] Connecté aux émulateurs locaux (Firestore/Auth).");
      } catch (e) {
        console.warn("[FIREBASE] Émulateur déjà initialisé ou non disponible.", e);
      }
    }

    // Démarrer l'écoute temps réel des dangers
    syncHazards();
    // Démarrer l'écoute des autres pilotes
  } catch (e) {
    console.warn("Database init fail :", e);
  }
}



// --- SYNCHRONISATION DES DANGERS (COMMUNAUTÉ) ---

function syncHazards() {
  if (pointsSouverains) {
    // Dangers sur le VPS : relus toutes les minutes autour du pilote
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
    return;
  }
  if (!db) return;

  // OWASP A11 & Anti-DoS: Limiter strictement aux dangers récents (4h) et max 50 documents
  const fourHoursAgo = new Date(Date.now() - 4 * 60 * 60 * 1000);

  const processSnapshot = (snapshot) => {
    // Hors ligne, Firestore rend une liste vide tirée du cache : ne pas effacer les dangers connus
    if (snapshot.empty && snapshot.metadata && snapshot.metadata.fromCache) return;
    const hazards = [];
    snapshot.forEach((doc) => {
      const data = doc.data();
      if (data.payload) {
        // Ignore legacy encrypted messages
        console.log("Ignored legacy encrypted hazard");
      } else {
        hazards.push(data);
      }
    });

    secureSetItem("hazards", JSON.stringify(hazards));
    loadHazards();
  };

  db.collection("hazards")
    .where("timestamp", ">=", fourHoursAgo)
    .limit(50)
    .onSnapshot(processSnapshot, (error) => {
      // Fallback gracieux si l'index composite n'est pas encore disponible
      if (error && error.code === 'failed-precondition') {
        db.collection("hazards").limit(50).onSnapshot(processSnapshot);
      }
    });
}

window.publishHazardCloud = async function (hazard) {
  if (!db) return false;

  if (
    window.GuardianBot &&
    !window.GuardianBot.analyzeContent("Signalement", hazard, hazard.author)
  ) {
    return false;
  }

  if (pointsSouverains) {
    // Dangers sur le VPS : plus d'écriture dans Firestore
    const hazardId = await signalerAuServeur({
      type: hazard.type, lat: hazard.lat, lng: hazard.lng ?? hazard.lon, description: hazard.description,
    });
    if (hazardId && window.BVCManager) window.BVCManager.add(25, "RADAR_HAZARD_REPORTED", { hazardId });
    return Boolean(hazardId);
  }

  try {
    // On n'utilise plus cloudEncrypt pour les données publiques communautaires
    // car le E2EE partagé n'a aucun sens. Sécurisé via Firestore Rules.
    const uid = window.session && window.session.uid;
    const ref = await db.collection("hazards").add({
      ...hazard,
      geohash: hazard.geohash,
      ...(uid ? { authorUid: uid } : {}),
      author: hazard.author, // Gardé en clair pour la modération par l'Oracle
      timestamp: firebase.firestore.FieldValue.serverTimestamp(),
    });
    // 25 points, accordés par le serveur après vérification que ce danger existe bien.
    if (uid && window.BVCManager) {
      window.BVCManager.add(25, "RADAR_HAZARD_REPORTED", { hazardId: ref.id });
    }
    return true;
  } catch (e) {
    console.error("Cloud publish fail:", e);
    return false;
  }
};

// --- ROADBOOKS CLOUD SHARING ---

window.publishRoadbookCloud = async function (roadbook) {
  if (!db || !window.session) return false;

  // BOT MODERATION
  if (
    window.GuardianBot &&
    !window.GuardianBot.analyzeContent(
      "Roadbook",
      roadbook,
      window.session.username,
    )
  ) {
    return false;
  }

  try {
    await db.collection("community_roadbooks").add({
      ...roadbook,
      author: window.session.username,
      timestamp: firebase.firestore.FieldValue.serverTimestamp(),
      reports: 0,
    });
    return true;
  } catch (e) {
    console.error("Roadbook cloud fail:", e);
    return false;
  }
};

window.isUserBanned = function () {
  if (!window.session) return false;
  const bannedUntil = window.session.bannedUntil || 0;
  return Date.now() < bannedUntil;
};

// --- Action Registry (ESM) ---
registerAction('initDatabase', initDatabase);

registerAction('syncHazards', syncHazards);
