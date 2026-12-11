/**
 * @jest-environment node
 *
 * Interrupteur des services serveur (src/js/service-guard.js) : tant que les Cloud Functions
 * sont à l'arrêt, chaque appel échoue tout de suite avec un message clair.
 */
const fs = require("fs");
const path = require("path");

const code = fs.readFileSync(path.join(__dirname, "../src/js/service-guard.js"), "utf8").replace(/^export /gm, "");
// Même méthode que les autres tests du projet pour charger un module ES sans transpilation
// eslint-disable-next-line no-new-func
const M = new Function(`${code}; return { installServiceGuard, createFirebaseRetire, ServiceIndisponibleError, MESSAGE_SERVICE_INDISPONIBLE, MESSAGE_BIENTOT_DISPONIBLE };`)();

function fausseFenetre() {
  const appels = [];
  return { appels, fetch: async (input) => { appels.push(String(input)); return { ok: true }; } };
}

describe("Interrupteur des services serveur", () => {
  test("éteint : appels Firebase refusés tout de suite, avec le message clair", async () => {
    const win = fausseFenetre();
    const firebaseNs = { functions: () => ({ httpsCallable: () => async () => "réponse" }) };
    expect(M.installServiceGuard({ win, firebaseNs, actif: false })).toBe(true);

    const appel = firebaseNs.functions("europe-west1").httpsCallable("transactPoints");
    await expect(appel({})).rejects.toThrow(M.MESSAGE_SERVICE_INDISPONIBLE);
    await expect(appel({})).rejects.toMatchObject({ name: "ServiceIndisponibleError", indisponible: true });

    await expect(win.fetch("https://europe-west1-mon50ccetmoi.cloudfunctions.net/getVigilanceMeteo")).rejects.toThrow(/pas disponible pour le moment|nos serveurs en France/);
    await expect(win.fetch("https://sendemergencysos-rwdjqtbv2q-ew.a.run.app")).rejects.toThrow(M.ServiceIndisponibleError);
    expect(win.appels).toEqual([]);
  });

  test("éteint : les autres adresses passent normalement (cartes IGN, Firestore…)", async () => {
    const win = fausseFenetre();
    M.installServiceGuard({ win, firebaseNs: {}, actif: false });
    await expect(win.fetch("https://data.geopf.fr/navigation/itineraire")).resolves.toEqual({ ok: true });
    await win.fetch({ url: "https://firestore.googleapis.com/v1/x" });
    expect(win.appels).toHaveLength(2);
  });

  test("allumé : rien n'est modifié", async () => {
    const win = fausseFenetre();
    const fetchAvant = win.fetch;
    const functionsAvant = () => ({});
    const firebaseNs = { functions: functionsAvant };
    expect(M.installServiceGuard({ win, firebaseNs, actif: true })).toBe(false);
    expect(win.fetch).toBe(fetchAvant);
    expect(firebaseNs.functions).toBe(functionsAvant);
  });

  test("config.js installe l'interrupteur, éteint pour l'instant", () => {
    const config = fs.readFileSync(path.join(__dirname, "../src/js/config.js"), "utf8");
    expect(config).toMatch(/SERVICES_SERVEUR_ACTIFS: false/);
    expect(config).toMatch(/installServiceGuard\(/);
  });
});

describe("Firebase retiré du site (11/12/2026)", () => {
  const { firebase, db, auth } = M.createFirebaseRetire();

  test("lectures vides, écritures refusées avec « Bientôt disponible »", async () => {
    const snap = await db.collection("users").doc("u1").get();
    expect(snap.exists).toBe(false);
    const liste = await db.collection("hazards").where("x", "==", 1).orderBy("t").limit(5).get();
    expect(liste.empty).toBe(true);
    expect(liste.docs).toEqual([]);
    const suite = jest.fn();
    db.collection("messages").onSnapshot(suite);
    await Promise.resolve();
    expect(suite).toHaveBeenCalledWith(expect.objectContaining({ empty: true }));
    await expect(db.collection("users").doc("u1").set({ a: 1 })).rejects.toThrow(M.MESSAGE_BIENTOT_DISPONIBLE);
    await expect(db.collection("moods").add({ a: 1 })).rejects.toBeInstanceOf(M.ServiceIndisponibleError);
    await expect(db.batch().set({}, {}).commit()).rejects.toThrow(M.MESSAGE_BIENTOT_DISPONIBLE);
    await expect(firebase.firestore().runTransaction(async () => {})).rejects.toBeInstanceOf(M.ServiceIndisponibleError);
  });

  test("aucune session Firebase : personne connecté, connexion refusée", async () => {
    expect(auth.currentUser).toBeNull();
    expect(firebase.auth()).toBe(auth);
    const suite = jest.fn();
    auth.onAuthStateChanged(suite);
    await Promise.resolve();
    expect(suite).toHaveBeenCalledWith(null);
    await expect(auth.signInWithEmailAndPassword("a@b.fr", "x")).rejects.toBeInstanceOf(M.ServiceIndisponibleError);
    await expect(auth.signOut()).resolves.toBeUndefined();
  });

  test("valeurs spéciales et fonctions serveur sans appel réseau", async () => {
    expect(() => firebase.firestore.FieldValue.serverTimestamp()).not.toThrow();
    expect(firebase.firestore.Timestamp.fromMillis(2000).toMillis()).toBe(2000);
    const appel = firebase.app().functions("europe-west1").httpsCallable("transactPoints");
    await expect(appel({})).rejects.toBeInstanceOf(M.ServiceIndisponibleError);
  });

  test("le site ne charge plus le SDK Firebase ni geofire", () => {
    const racine = path.join(__dirname, "..");
    const config = fs.readFileSync(path.join(racine, "src/js/config.js"), "utf8");
    expect(config).not.toMatch(/firebase\/compat|initializeApp|apiKey/);
    expect(config).toMatch(/createFirebaseRetire\(\)/);
    const pkg = JSON.parse(fs.readFileSync(path.join(racine, "package.json"), "utf8"));
    expect(pkg.dependencies.firebase).toBeUndefined();
    expect(pkg.dependencies["geofire-common"]).toBeUndefined();
    const vite = fs.readFileSync(path.join(racine, "vite.config.js"), "utf8");
    expect(vite).not.toMatch(/googleapis|gstatic|firebaseio|firebaseapp|accounts\.google|cloudfunctions/);
    const js = path.join(racine, "src/js");
    const imports = fs.readdirSync(js).filter((f) => f.endsWith(".js"))
      .filter((f) => /from ["']firebase|import\(["']firebase|geofire-common/.test(fs.readFileSync(path.join(js, f), "utf8")));
    expect(imports).toEqual([]);
  });
});
