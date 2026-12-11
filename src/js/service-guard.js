/**
 * Interrupteur des services serveur (15/11/2026).
 *
 * La facturation Google du projet Firebase est coupée : toutes les Cloud Functions répondent
 * « 500 » (paiements, météo, copilote, points, notes des garages…), en attendant le serveur
 * souverain OVHcloud. Plutôt que d'attendre une erreur technique (« internal », délai dépassé),
 * chaque appel échoue tout de suite avec un message clair, que les écrans affichent déjà
 * (ils montrent err.message).
 *
 * Remettre CONFIG.SERVICES_SERVEUR_ACTIFS à true (config.js) quand les services répondent à nouveau.
 */

export const MESSAGE_SERVICE_INDISPONIBLE =
  "Ce service n'est pas disponible pour le moment. Il reviendra quand il sera installé sur nos serveurs en France.";

export class ServiceIndisponibleError extends Error {
  constructor(message = MESSAGE_SERVICE_INDISPONIBLE) {
    super(message);
    this.name = "ServiceIndisponibleError";
    this.indisponible = true;
  }
}

/** Adresses des Cloud Functions (appel direct ou via Cloud Run). */
export const SERVEUR_FIREBASE = /\.cloudfunctions\.net\/|\.a\.run\.app/;

/**
 * Installe l'interrupteur. Sans effet si `actif` est vrai.
 * @param {{ win: Window, firebaseNs: object, actif: boolean }} cible
 */
export function installServiceGuard({ win, firebaseNs, actif }) {
  if (actif) return false;
  const refus = () => Promise.reject(new ServiceIndisponibleError());
  // firebase.functions("europe-west1").httpsCallable("…")(données)
  if (firebaseNs) {
    firebaseNs.functions = () => ({ httpsCallable: () => refus, useEmulator() {} });
  }
  // fetch direct vers les Cloud Functions (api-client.js, météo, copilote, Légifrance…)
  if (win && typeof win.fetch === "function") {
    const fetchOrigine = win.fetch.bind(win);
    win.fetch = (input, init) => {
      const url = typeof input === "string" ? input : (input && input.url) || "";
      return SERVEUR_FIREBASE.test(url) ? refus() : fetchOrigine(input, init);
    };
  }
  return true;
}

/**
 * Firebase retiré du site (11/12/2026). La base Firestore est fermée depuis le 24/11/2026 (tout
 * refusé) : les fonctions qui la lisaient encore passent en « Bientôt disponible » jusqu'à ce
 * qu'elles soient installées sur le serveur souverain. Aucune requête ne part vers Google :
 * les lectures rendent « rien », les écritures échouent avec le message ci-dessous.
 */
export const MESSAGE_BIENTOT_DISPONIBLE =
  "Bientôt disponible : cette fonction revient dès qu'elle sera installée sur nos serveurs en France.";

function resultatVide() {
  // Sert à la fois de document absent et de liste vide
  return { empty: true, size: 0, docs: [], exists: false, id: "", data: () => undefined, forEach() {}, docChanges: () => [] };
}

function referenceEnPause() {
  const refus = () => Promise.reject(new ServiceIndisponibleError(MESSAGE_BIENTOT_DISPONIBLE));
  const ref = {
    id: "",
    path: "",
    get: () => Promise.resolve(resultatVide()),
    onSnapshot(...args) {
      const suite = args.find((a) => typeof a === "function") || args.map((a) => a && a.next).find(Boolean);
      if (suite) Promise.resolve().then(() => suite(resultatVide()));
      return () => {};
    },
    add: refus,
    set: refus,
    update: refus,
    delete: refus,
  };
  for (const m of ["doc", "collection", "where", "orderBy", "limit", "limitToLast", "startAt", "startAfter", "endAt", "endBefore", "withConverter"]) {
    ref[m] = () => ref;
  }
  return ref;
}

/**
 * Remplace le SDK Firebase (compat) par des objets locaux de même forme, pour le code qui
 * l'appelle encore : base sans données, aucune session, fonctions serveur arrêtées.
 * @returns {{ firebase: object, db: object, auth: object }}
 */
export function createFirebaseRetire() {
  const refus = (message) => () => Promise.reject(new ServiceIndisponibleError(message));
  const db = {
    collection: () => referenceEnPause(),
    collectionGroup: () => referenceEnPause(),
    doc: () => referenceEnPause(),
    batch() {
      const lot = { set: () => lot, update: () => lot, delete: () => lot, commit: refus(MESSAGE_BIENTOT_DISPONIBLE) };
      return lot;
    },
    runTransaction: refus(MESSAGE_BIENTOT_DISPONIBLE),
  };
  const auth = {
    currentUser: null,
    onAuthStateChanged(suite) {
      const rappel = typeof suite === "function" ? suite : suite && suite.next;
      if (typeof rappel === "function") Promise.resolve().then(() => rappel(null));
      return () => {};
    },
    signOut: () => Promise.resolve(),
    signInWithEmailAndPassword: refus(MESSAGE_SERVICE_INDISPONIBLE),
    createUserWithEmailAndPassword: refus(MESSAGE_SERVICE_INDISPONIBLE),
    signInWithCustomToken: refus(MESSAGE_SERVICE_INDISPONIBLE),
    useEmulator() {},
  };
  const functions = () => ({ httpsCallable: () => refus(MESSAGE_SERVICE_INDISPONIBLE), useEmulator() {} });
  const horodatage = (ms) => ({ seconds: Math.floor(ms / 1000), nanoseconds: 0, toMillis: () => ms, toDate: () => new Date(ms) });
  // Valeurs spéciales des écritures : elles n'arrivent jamais nulle part (toute écriture est refusée)
  const valeurSpeciale = (type) => () => ({ _valeurFirestoreRetiree: type });
  const firestore = Object.assign(() => db, {
    FieldValue: { serverTimestamp: valeurSpeciale("serverTimestamp"), increment: valeurSpeciale("increment"),
      delete: valeurSpeciale("delete"), arrayUnion: valeurSpeciale("arrayUnion"), arrayRemove: valeurSpeciale("arrayRemove") },
    Timestamp: { now: () => horodatage(Date.now()), fromMillis: horodatage, fromDate: (d) => horodatage(d.getTime()) },
  });
  const firebase = {
    apps: [],
    initializeApp() {},
    app: () => ({ functions }),
    auth: () => auth,
    firestore,
    functions,
  };
  return { firebase, db, auth };
}
