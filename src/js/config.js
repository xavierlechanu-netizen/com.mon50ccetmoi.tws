/**
 * CONFIGURATION GLOBALE - mon50ccetmoi
 * Centralisation des clés et configurations sensibles.
 */
import localforage from 'localforage';
import { installServiceGuard, createFirebaseRetire } from './service-guard.js';
import { showCookieBanner } from './cookie-consent.js';

export const CONFIG = {
  // Carte : Leaflet + IGN Géoplateforme (voir gmaps-compat.js), aucune clé Google nécessaire.
  MAPS: {},
  // Cloud Functions Firebase à l'arrêt (facturation Google coupée le 14/11/2026), en attendant le
  // serveur souverain OVHcloud. À repasser à true quand les services serveur répondent à nouveau.
  SERVICES_SERVEUR_ACTIFS: false,

  // Serveur souverain OVHcloud (sovereign-core/), branché par sovereign.js.
  // Actif : à la connexion, l'appli s'y connecte aussi pour l'alerte SOS automatique (SMS aux anges
  // gardiens). Tant que api.mon50ccetmoi.com n'existe pas, rien ne part et l'alerte propose le 112.
  SOVEREIGN: {
    ACTIF: true,
    // Développement : VITE_SOVEREIGN_API_URL=/api/v1 (serveur souverain local, voir vite.config.js)
    API_URL: import.meta.env?.VITE_SOVEREIGN_API_URL || "https://api.mon50ccetmoi.com/api/v1",
    // Itinéraire « 50 cc sécurité » (BRouter sur le VPS, sovereign-core/brouter/), repli IGN s'il échoue.
    // Choisi contre Valhalla le 02/12/2026 (20 trajets : -24 % de montée contre -12 %). null : IGN seul.
    BROUTER_URL: import.meta.env?.VITE_BROUTER_URL || "https://api.mon50ccetmoi.com/brouter",
    // Hors de France (Belgique, Luxembourg, Suisse) : Valhalla sur le VPS, autoroutes interdites, sans repli. null : IGN seul.
    VALHALLA_URL: import.meta.env?.VITE_VALHALLA_URL || "https://api.mon50ccetmoi.com",
    // Fond de carte (tuiles PMTiles) et recherche d'adresse (Photon) hors de France : sovereign-core/deploy/Caddyfile
    TUILES_URL: import.meta.env?.VITE_TUILES_URL || "https://api.mon50ccetmoi.com/tuiles",
    PHOTON_URL: import.meta.env?.VITE_PHOTON_URL || "https://api.mon50ccetmoi.com",
  },

  // Interrupteur du déménagement (phase A, 18/11/2026 ; mode d'emploi : backend-mode.js).
  // Domaine par domaine : "FIREBASE" = comme avant, "SOVEREIGN" = serveur souverain OVHcloud.
  // Retour arrière : remettre "FIREBASE" et republier le site. Ne passer les comptes sur "SOVEREIGN"
  // qu'APRÈS l'import des comptes Firebase sur le serveur (docs/PLAN_DEMENAGEMENT_GOOGLE.md, § 6).
  BACKEND_MODE: {
    comptes: "SOVEREIGN",
    // Paiements Revolut par le serveur souverain (§ 7 du plan), depuis le 24/11/2026 : les Cloud
    // Functions de paiement sont coupées depuis le 14/11. Rien n'est en vente tant que
    // PAYMENTS_OPEN_PRODUCTS est vide sur le VPS ; un achat d'essai précédera toute ouverture.
    paiements: "SOVEREIGN",
    // Points, historique et classement par le serveur souverain (§ 8 du plan). "SOVEREIGN" en même
    // temps que les comptes, APRÈS la reprise des soldes (scripts/import-firebase-points.js) : sans
    // session sur le serveur, on ne gagne pas de points.
    points: "SOVEREIGN",
  },
  // Pont Firebase (session Firebase ouverte en plus de la session souveraine) : coupé le 24/11/2026,
  // plus rien d'utile ne lit Firestore. Sans effet depuis le retrait de Firebase (11/12/2026) : même
  // avec VITE_PONT_FIREBASE=1, la connexion Firebase répond « indisponible » (service-guard.js).
  PONT_FIREBASE: import.meta.env?.VITE_PONT_FIREBASE === "1",

  // App Versioning
  VERSION: "50.1.8-GOLD",

  // ─────────────────────────────────────────────────────
  // REVOLUT BUSINESS — Paiements Merchant
  // Clé publique Merchant (pk_...) — sans danger côté client
  // La clé secrète (sk_...) ne va JAMAIS ici — serveur souverain uniquement (REVOLUT_SECRET_KEY)
  // ─────────────────────────────────────────────────────
  REVOLUT: {
    PUBLIC_KEY: "pk_kkwSOEhfQdseB6OVcsYEIpdAwxNxY0JvSUtgtQlLuNlFpNED", // Clé Merchant publique
    PAYMENT_LINK: "", // Laisser vide — on utilise le SDK embarqué
    MERCHANT_ID: "", // Rempli automatiquement par l'API
    CURRENCY: "EUR",
    AMOUNT_CENTS: 4999, // 49,99 €
    SUCCESS_REDIRECT: "https://mon50ccetmoi.com/?payment=success",
    FAIL_REDIRECT: "https://mon50ccetmoi.com/?payment=failed",
  },
};

// Firebase retiré du site le 11/12/2026 (base fermée depuis le 24/11/2026) : objets locaux de même
// forme pour le code qui l'appelle encore, aucune requête vers Google (service-guard.js).
const { firebase, db, auth } = createFirebaseRetire();
// Fonctions serveur Firebase à l'arrêt : échec immédiat avec un message clair (service-guard.js)
installServiceGuard({
  win: typeof window !== 'undefined' ? window : null,
  firebaseNs: firebase,
  actif: CONFIG.SERVICES_SERVEUR_ACTIFS,
});

export { firebase, db, auth };

if (typeof window !== 'undefined') {
  window.firebase = firebase;
  window.db = db;
  window.auth = auth;
  window.CONFIG = CONFIG;
}


// --- HYBRID INDEXEDDB / LOCALSTORAGE LAYER (Phase 5) ---
// Initialize localforage for scalable, non-blocking asynchronous storage
localforage.config({
  name: 'mon50ccetmoi',
  storeName: 'app_storage',
  description: 'Stockage local haute performance mon50ccetmoi'
});

// Cache mémoire pour accès synchrone 0ms compatible avec les 260 appels existants
const memoryCache = new Map();

// Hydratation initiale depuis localStorage
try {
  if (typeof localStorage !== 'undefined') {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k) memoryCache.set(k, localStorage.getItem(k));
    }
  }
} catch (e) {
  console.warn('[Storage] Avertissement initialisation cache local:', e);
}

// Hydratation asynchrone depuis IndexedDB en arrière-plan
localforage.iterate((value, key) => {
  memoryCache.set(key, typeof value === 'string' ? value : JSON.stringify(value));
}).catch(err => console.warn('[Storage] Hydratation IndexedDB:', err));

// Fonctions modernes asynchrones
export async function setItemAsync(key, value) {
  const strVal = typeof value === 'string' ? value : JSON.stringify(value);
  memoryCache.set(key, strVal);
  try { localStorage.setItem(key, strVal); } catch (e) {}
  return localforage.setItem(key, strVal);
}

export async function getItemAsync(key) {
  if (memoryCache.has(key)) return memoryCache.get(key);
  const idbVal = await localforage.getItem(key);
  if (idbVal !== null && idbVal !== undefined) {
    const str = typeof idbVal === 'string' ? idbVal : JSON.stringify(idbVal);
    memoryCache.set(key, str);
    return str;
  }
  return localStorage.getItem(key);
}

// Wrappers synchrones haute performance compatibles avec tout le code existant
window.secureSetItem = function (key, value) {
  const strVal = typeof value === 'string' ? value : JSON.stringify(value);
  memoryCache.set(key, strVal);
  try {
    localStorage.setItem(key, strVal);
  } catch (e) {
    console.warn('[Storage] Quota localStorage dépassé, persistance exclusive en IndexedDB:', e);
  }
  // Sauvegarde asynchrone dans IndexedDB (pas de limite 5 Mo)
  localforage.setItem(key, strVal).catch(err => {
    console.error('[Storage] Erreur sauvegarde IndexedDB:', err);
  });
  return strVal;
};

window.secureGetItem = function (key) {
  if (memoryCache.has(key)) {
    return memoryCache.get(key);
  }
  try {
    const val = localStorage.getItem(key);
    if (val !== null) {
      memoryCache.set(key, val);
      return val;
    }
  } catch (e) {}
  return null;
};

export const secureSetItem = window.secureSetItem;
export const secureGetItem = window.secureGetItem;
export { localforage };

// --- BANDEAU COOKIES (cookie-consent.js), gratuit ---
// « Tout refuser » et « Tout accepter » au même niveau (CNIL). Axeptio retiré le 17/11/2026 : devenu payant,
// et inutile pour un site qui n'utilise que des traceurs indispensables.
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => showCookieBanner());
} else {
  showCookieBanner();
}
