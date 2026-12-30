/**
 * Points, classement et signalements par le serveur du VPS (branchement : points.js),
 * 19/11/2026. Remplace les Cloud Functions transactPoints et getPointsHistory, coupées depuis le
 * 14/11/2026 : depuis, aucun point n'était plus gagné ni dépensé.
 *
 * Même barème, mêmes preuves et mêmes plafonds qu'avant (functions/api/points-rules.js, partagé avec le
 * serveur). Les 25 points d'un signalement demandent une preuve : le danger doit exister SUR LE SERVEUR.
 * Tant que la carte lit encore les dangers dans Firestore, chaque nouveau signalement est donc AUSSI
 * envoyé au serveur (signalerDanger) ; les points sont accordés sur l'identifiant rendu par le serveur.
 *
 * Aucun import : testé directement (tests/points-souverains.test.js). Branchement : bvc-manager.js,
 * leaderboard.js, database.js, danger-zones.js, radar-danger.js.
 */

// Types de danger du serveur (sovereign-core/server/index.js, HAZARD_TYPES)
export const TYPES_DANGER_SERVEUR = ["pothole", "accident", "police", "roadwork", "obstacle", "weather", "other"];

const CORRESPONDANCE_DANGERS = [
  [/pothole|nid|route.?d[ée]grad|d[ée]grad/i, "pothole"],
  [/accident|crash|chute/i, "accident"],
  [/police|radar|contr[ôo]le|gendarm/i, "police"],
  [/roadwork|travaux|chantier/i, "roadwork"],
  [/slippery|verglas|glissant|flood|inond|pluie|neige|weather|m[ée]t[ée]o|brouillard/i, "weather"],
  [/gravel|gravillon|obstacle|animal|animaux|blind.?spot|angle.?mort|objet|danger.?immediat/i, "obstacle"],
];

/** Type de danger de l'appli (POTHOLE, « Route Dégradée », animal…) → type du serveur. */
export function typeDangerServeur(type) {
  const t = String(type || "").trim();
  if (TYPES_DANGER_SERVEUR.includes(t)) return t;
  for (const [motif, cible] of CORRESPONDANCE_DANGERS) if (motif.test(t)) return cible;
  return "other";
}

// Noms affichés et dits : les mêmes dangers arrivent avec les mots du menu (« Police », « animal »),
// ceux de la page Radar (POTHOLE, ANIMAL) ou ceux du serveur (pothole, roadwork).
// Contrôle de police ou radar : « Zone de danger » (choix de Xavier, 24/12/2026) ; le type reste « police ».
const NOMS_DANGERS = {
  Police: "Zone de danger", "Route Dégradée": "Route dégradée", animal: "Animal sur la route", chien: "Animal sur la route",
  danger_immediat: "Danger immédiat", danger: "Danger",
  POTHOLE: "Nid-de-poule", GRAVEL: "Gravillons", SLIPPERY: "Route glissante", ROADWORKS: "Travaux", ACCIDENT: "Accident",
  BLIND_SPOT: "Angle mort camion", POLICE: "Zone de danger", ANIMAL: "Animal sur la route", FLOOD: "Inondation",
  pothole: "Route dégradée", accident: "Accident", police: "Zone de danger", roadwork: "Travaux", obstacle: "Obstacle",
  weather: "Route glissante ou inondée", other: "Danger",
};

const nomConnu = (type) => Object.prototype.hasOwnProperty.call(NOMS_DANGERS, type);

/** Libellé lisible d'un type de danger (les types inconnus sont affichés tels quels). */
export function hazardLabel(type) {
  return nomConnu(type) ? NOMS_DANGERS[type] : String(type || "Danger");
}

/** Animal sur la route, quel que soit l'écran d'où vient le signalement. */
export function isAnimalType(type) {
  return /^(animal|chien)$/i.test(String(type || ""));
}

/**
 * Danger du serveur → format lu par l'appli (carte, alertes de conduite). Un appType hors de la liste est
 * ignoré : ce nom est affiché et lu à voix haute, un inconnu y glisserait 40 caractères de son choix.
 */
export function dangerPourAppli(h) {
  return {
    id: h.hazardId, type: nomConnu(h.appType) ? h.appType : h.type, lat: h.lat, lng: h.lng, lon: h.lng,
    date: h.createdAt, description: h.description || "", confirmations: h.votes || 0, status: "active",
  };
}

/** Type de l'appli gardé pour l'affichage, s'il est assez simple pour le serveur. */
function typeAppli(type) {
  const t = String(type || "").trim();
  return t.length <= 40 && /^[\p{L}\p{N} _'-]+$/u.test(t) ? t : undefined;
}

function pointsError(code, message, status) {
  const err = new Error(message);
  err.code = code;
  if (status) err.status = status;
  return err;
}

/** Message à montrer au pilote pour un refus du serveur (plafond, solde, session…). */
export function messagePoints(error) {
  const status = error && error.status;
  if (error && error.code === "points/sans-session") return error.message;
  if (status === 401) return "Reconnectez-vous pour gagner ou utiliser vos points.";
  if (status === 402 || status === 429 || status === 403 || status === 400 || status === 422) {
    return (error && error.message) || "Opération refusée.";
  }
  return "Serveur des points injoignable pour le moment. Réessayez dans un instant.";
}

/**
 * @param {{ sovereign: object|null }} deps  createSovereignSession(...) (sovereign-session.js), ou null
 */
export function createPointsSouverains({ sovereign }) {
  const possible = () => Boolean(sovereign && sovereign.hasAccount());

  async function appel(endpoint, options) {
    if (!possible()) {
      throw pointsError("points/sans-session", "Reconnectez-vous pour gagner ou utiliser vos points.", 401);
    }
    return sovereign.client.request(endpoint, options);
  }

  return {
    /** Vrai si ce téléphone a une session sur le serveur du VPS. */
    possible,

    /** Solde et historique (du plus récent au plus ancien). */
    async soldeEtHistorique(limit = 30) {
      const res = await appel(`/points?limit=${encodeURIComponent(Math.floor(Number(limit)) || 30)}`, { method: "GET" });
      return { balance: Number(res.balance) || 0, history: Array.isArray(res.history) ? res.history : [] };
    },

    /**
     * Gain (AWARD) ou dépense (DEDUCT). Le montant d'un gain est fixé par le serveur.
     * @returns {Promise<{balance: number, delta: number, idempotent: boolean}>}
     */
    async mouvement({ action, reason, amount, metadata }) {
      const body = { action, reason, amount: Math.floor(Number(amount) || 0) };
      if (metadata && typeof metadata === "object") body.metadata = metadata;
      const res = await appel("/points/transact", { method: "POST", body });
      return { balance: Number(res.balance) || 0, delta: Number(res.delta) || 0, idempotent: Boolean(res.idempotent) };
    },

    /** Classement : les 10 meilleurs pilotes (pseudo et points gagnés). */
    async classement() {
      const res = await appel("/leaderboard", { method: "GET" });
      return Array.isArray(res.top) ? res.top : [];
    },

    /**
     * Signalement d'un danger sur le serveur (preuve des 25 points).
     * @returns {Promise<{hazardId: string}>}
     */
    async signalerDanger({ type, lat, lng, description }) {
      const body = { type: typeDangerServeur(type), lat: Number(lat), lng: Number(lng) };
      const appType = typeAppli(type);
      if (appType) body.appType = appType;
      if (description) body.description = String(description).slice(0, 500);
      const res = await appel("/hazards", { method: "POST", body });
      return { hazardId: res.hazardId };
    },

    /** Dangers encore montrés par le serveur autour d'un point (24 h, plus pour un défaut de la route), au format de l'appli. */
    async dangersAutour({ lat, lng, radiusKm = 25 }) {
      const q = `lat=${Number(lat)}&lng=${Number(lng)}&radiusKm=${Number(radiusKm)}`;
      const res = await appel(`/hazards?${q}`, { method: "GET" });
      return Array.isArray(res.hazards) ? res.hazards.map(dangerPourAppli) : [];
    },

    /** Nids-de-poule signalés à moins de 50 km de chaque zone { lat, lng } (l'itinéraire les contourne). */
    async nidsDePoule(zones) {
      const listes = await Promise.all(zones.map((z) => this.dangersAutour({ ...z, radiusKm: 50 })));
      return listes.flat().filter((h) => typeDangerServeur(h.type) === "pothole");
    },

    /** Vote : "confirm" (toujours là) ou "resolve" (disparu). Renvoie { votes, active }. */
    async voterDanger(hazardId, vote) {
      return appel(`/hazards/${encodeURIComponent(hazardId)}/vote`, { method: "POST", body: { vote } });
    },
  };
}
