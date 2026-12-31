/**
 * @jest-environment node
 *
 * Les comptes de l'appli passent par le serveur souverain, seul (Firebase retiré).
 *
 * - serveur (sovereign-core/server/index.js) : jeton de renouvellement de 30 jours, POST /auth/refresh ;
 * - SDK (sovereign-core/client/sovereign-sdk.js) : session gardée, renouvelée toute seule ;
 * - appli : session gardée (src/js/sovereign-session.js) et comptes (src/js/comptes-core.js), contre un
 *   VRAI serveur souverain (stockage en mémoire).
 */
const fs = require("fs");
const path = require("path");

const { createSovereignApp } = require("../sovereign-core/server/index");
const { createMemoryStore } = require("../sovereign-core/server/store-memory");
const { hashPassword, signSovereignJwt } = require("../sovereign-core/server/crypto-auth");

function loadModule(file, names) {
  const code = fs.readFileSync(path.join(__dirname, "..", file), "utf8")
    .replace(/^export default .*$/gm, "")
    .replace(/^export /gm, "");
  // Même méthode que les autres tests du projet pour charger un module ES sans transpilation
  // eslint-disable-next-line no-new-func
  return new Function(`${code}; return { ${names.join(", ")} };`)();
}

const { SovereignClient } = loadModule("sovereign-core/client/sovereign-sdk.js", ["SovereignClient"]);
const S = loadModule("src/js/sovereign-session.js", ["createSovereignSession", "SESSION_KEY", "SOS_TOKEN_KEY"]);
const C = loadModule("src/js/comptes-core.js", ["createComptes", "comptesErrorMessage"]);
const MDP = "MonChatDort-2026!";

function memoryStorage(initial = {}) {
  const m = new Map(Object.entries(initial));
  return {
    m,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}

let app;
let baseUrl;
let store;

beforeAll(async () => {
  store = createMemoryStore({
    users: [
      { uid: "00000000-0000-4000-8000-0000000000b1", email: "banni@mon50cc.internal", username: "banni",
        passwordHash: hashPassword(MDP), role: "user", isBanned: true },
    ],
  });
  // Toutes les connexions du test viennent de la même adresse : limite anti force brute relevée
  app = createSovereignApp({ store, smsClient: null, authMaxAttempts: 1000 });
  await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${app.server.address().port}/api/v1`;
});

afterAll(() => new Promise((resolve) => app.server.close(resolve)));

const newClient = () => new SovereignClient({ apiBaseUrl: baseUrl });

async function post(endpoint, body, token) {
  const res = await fetch(`${baseUrl}${endpoint}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json() };
}

describe("Serveur souverain : session de 30 jours", () => {
  test("inscription et connexion rendent un jeton de session, de renouvellement et SOS", async () => {
    const reg = await post("/auth/register", { email: "alice@mon50cc.internal", username: "Alice", password: MDP });
    expect(reg.status).toBe(201);
    expect(reg.body).toEqual(expect.objectContaining({
      email: "alice@mon50cc.internal", username: "Alice", role: "user",
      token: expect.any(String), refreshToken: expect.any(String), sosToken: expect.any(String),
    }));
    expect(reg.body.createdAt).toBeTruthy();
    expect(SovereignClient.tokenExpiry(reg.body.refreshToken) - Date.now()).toBeGreaterThan(29 * 24 * 3600 * 1000);
    expect(SovereignClient.tokenExpiry(reg.body.token) - Date.now()).toBeLessThanOrEqual(3600 * 1000);

    const login = await post("/auth/login", { email: "alice@mon50cc.internal", password: MDP });
    expect(login.status).toBe(200);
    expect(login.body.refreshToken).toBeTruthy();
  });

  test("renouvellement : nouveau jeton de session ; seul le jeton de renouvellement est accepté", async () => {
    const login = await post("/auth/login", { email: "alice@mon50cc.internal", password: MDP });
    const ok = await post("/auth/refresh", null, login.body.refreshToken);
    expect(ok.status).toBe(200);
    expect(ok.body.uid).toBe(login.body.uid);
    expect(ok.body.token).toBeTruthy();

    // Jeton de session, jeton SOS, rien, ou jeton abîmé : refusés
    for (const t of [login.body.token, login.body.sosToken, null, "a.b.c"]) {
      expect((await post("/auth/refresh", null, t)).status).toBe(401);
    }
  });

  test("le jeton de renouvellement n'ouvre aucune autre route", async () => {
    const login = await post("/auth/login", { email: "alice@mon50cc.internal", password: MDP });
    const res = await fetch(`${baseUrl}/rgpd/account`, { headers: { Authorization: `Bearer ${login.body.refreshToken}` } });
    expect(res.status).toBe(401);
    expect((await post("/sos", { lat: 48.8, lng: 2.3, contacts: ["0612345678"] }, login.body.refreshToken)).status).toBe(401);
  });

  test("compte banni : ni connexion, ni renouvellement", async () => {
    const login = await post("/auth/login", { email: "banni@mon50cc.internal", password: MDP });
    expect(login.status).toBe(403);
    expect(login.body.token).toBeUndefined();
    const refresh = signSovereignJwt({ uid: "00000000-0000-4000-8000-0000000000b1", purpose: "refresh" });
    expect((await post("/auth/refresh", null, refresh)).status).toBe(401);
  });

  test("compte effacé (RGPD) : le renouvellement est refusé", async () => {
    const reg = await post("/auth/register", { email: "efface@mon50cc.internal", username: "efface", password: MDP });
    const del = await fetch(`${baseUrl}/rgpd/account`, { method: "DELETE", headers: { Authorization: `Bearer ${reg.body.token}` } });
    expect(del.status).toBe(200);
    expect((await post("/auth/refresh", null, reg.body.refreshToken)).status).toBe(401);
  });
});

describe("SDK : la session se garde et se renouvelle toute seule", () => {
  test("session gardée puis reprise sur une autre page, sans réseau", async () => {
    const c1 = newClient();
    await c1.signInWithEmailAndPassword("alice@mon50cc.internal", MDP);
    expect(c1.hasSession()).toBe(true);
    const snap = c1.sessionSnapshot();
    expect(JSON.stringify(snap)).not.toContain(MDP);

    const c2 = newClient();
    expect(c2.restoreSession(JSON.parse(JSON.stringify(snap)))).toBe(true);
    expect(c2.currentUser).toEqual(expect.objectContaining({ username: "Alice", email: "alice@mon50cc.internal" }));
    expect(newClient().restoreSession(snap, SovereignClient.tokenExpiry(snap.refreshToken) + 1)).toBe(false);
  });

  test("jeton de session expiré : renouvelé avant l'appel, comme Firebase", async () => {
    const c = newClient();
    await c.signInWithEmailAndPassword("alice@mon50cc.internal", MDP);
    c.token = signSovereignJwt({ uid: c.currentUser.uid }, { expiresInSec: 1 }); // presque expiré
    const old = c.token;
    const fresh = await c.getIdToken();
    expect(fresh).not.toBe(old);
    // Une route protégée passe avec un jeton expiré : le SDK renouvelle d'abord
    c.token = signSovereignJwt({ uid: c.currentUser.uid }, { expiresInSec: -10 });
    const data = await c.exportMyDataRgpd();
    expect(data.format).toBe("mon50ccetmoi-export-rgpd-v1");
  });

  test("deux demandes simultanées : un seul renouvellement", async () => {
    const c = newClient();
    await c.signInWithEmailAndPassword("alice@mon50cc.internal", MDP);
    c.token = null;
    const spy = jest.spyOn(c, "request");
    const [a, b] = await Promise.all([c.getIdToken(), c.getIdToken()]);
    expect(a).toBe(b);
    expect(spy.mock.calls.filter(([e]) => e === "/auth/refresh")).toHaveLength(1);
  });

  test("refus du serveur au renouvellement : déconnexion", async () => {
    const c = newClient();
    await c.signInWithEmailAndPassword("alice@mon50cc.internal", MDP);
    c.refreshToken = signSovereignJwt({ uid: c.currentUser.uid, purpose: "sos" }, { expiresInSec: 3600 });
    c.token = null;
    await expect(c.getIdToken()).rejects.toMatchObject({ status: 401 });
    expect(c.hasSession()).toBe(false);
    expect(c.currentUser).toBeNull();
  });
});

function setupApp(storage = memoryStorage()) {
  const sovereign = S.createSovereignSession({ client: newClient(), storage });
  sovereign.restore();
  return { sovereign, comptes: C.createComptes({ sovereign }), storage };
}

describe("Comptes de l'appli", () => {
  test("connexion : session et jeton SOS gardés, jamais le mot de passe", async () => {
    const { comptes, sovereign, storage } = setupApp();
    const compte = await comptes.seConnecter("alice@mon50cc.internal", MDP);
    expect(compte).toEqual(expect.objectContaining({ username: "Alice", email: "alice@mon50cc.internal" }));
    expect(sovereign.isReady()).toBe(true);
    expect(storage.m.get(S.SESSION_KEY)).toBeTruthy();
    expect([...storage.m.values()].join()).not.toContain(MDP);
    const u = comptes.utilisateurActuel();
    expect(u).toEqual(expect.objectContaining({ isSovereign: true, uid: compte.uid, displayName: "Alice", email: "alice@mon50cc.internal" }));
    expect(await u.getIdToken()).toBeTruthy();
  });

  test("mauvais mot de passe : refusé, personne n'est connecté", async () => {
    const { comptes } = setupApp();
    const err = await comptes.seConnecter("alice@mon50cc.internal", "ancien").catch((e) => e);
    expect(err.status).toBe(401);
    expect(C.comptesErrorMessage(err)).toBe("Pseudo, e-mail ou mot de passe incorrect.");
    expect(comptes.utilisateurActuel()).toBeNull();
  });

  test("qui est connecté : personne, puis le pilote, puis personne et plus aucun jeton", async () => {
    const { comptes, storage } = setupApp();
    const seen = [];
    comptes.onAuthChange((u) => seen.push(u ? u.displayName : null));
    expect(seen).toEqual([null]);
    await comptes.seConnecter("alice@mon50cc.internal", MDP);
    expect(seen).toEqual([null, "Alice"]);
    await comptes.seDeconnecter();
    expect(seen).toEqual([null, "Alice", null]);
    expect(storage.m.has(S.SOS_TOKEN_KEY)).toBe(false);
    expect(storage.m.has(S.SESSION_KEY)).toBe(false);
  });

  test("page suivante : la session est reprise sans retaper le mot de passe", async () => {
    const storage = memoryStorage();
    await setupApp(storage).comptes.seConnecter("alice@mon50cc.internal", MDP);
    const next = setupApp(storage);
    const seen = [];
    next.comptes.onAuthChange((u) => seen.push(u ? u.displayName : null));
    expect(seen).toEqual(["Alice"]);
    expect(next.comptes.compteSouverain().username).toBe("Alice");
    expect(next.sovereign.isReady()).toBe(true); // alerte SOS automatique prête aussi
  });

  test("inscription : nouveau compte ; pseudo pris → 409 ; mot de passe trop faible → 400", async () => {
    const { comptes } = setupApp();
    const compte = await comptes.creerCompte({ email: "nouveau@mon50cc.internal", username: "Nouveau", password: MDP });
    expect(compte.username).toBe("Nouveau");
    const pris = await comptes.creerCompte({ email: "alice@mon50cc.internal", username: "Alice", password: MDP }).catch((e) => e);
    expect(pris.status).toBe(409);
    expect(C.comptesErrorMessage(pris)).toBe("Ce pseudo est déjà utilisé. Choisissez-en un autre.");
    const faible = await comptes.creerCompte({ email: "court@mon50cc.internal", username: "court", password: "abc123" }).catch((e) => e);
    expect(faible.status).toBe(400);
    expect(C.comptesErrorMessage(faible)).toMatch(/au moins 8 caractères/);
  });

  test("messages d'erreur : serveur injoignable, trop de tentatives", () => {
    expect(C.comptesErrorMessage(new TypeError("Failed to fetch"))).toMatch(/injoignable/);
    expect(C.comptesErrorMessage(Object.assign(new Error("x"), { status: 429 }))).toMatch(/Trop de tentatives/);
    expect(C.comptesErrorMessage(Object.assign(new Error("x"), { status: 403 }))).toMatch(/suspendu/);
  });
});

describe("Appli : chaque porte d'entrée passe par comptes.js", () => {
  const SRC = path.join(__dirname, "..", "src", "js");
  const read = (f) => fs.readFileSync(path.join(SRC, f), "utf8");

  test("plus aucun onAuthStateChanged Firebase direct dans l'appli", () => {
    const offenders = fs.readdirSync(SRC).filter((f) => f.endsWith(".js") &&
      !["comptes-core.js", "sovereign-session.js"].includes(f) &&
      /\.onAuthStateChanged\(/.test(read(f)));
    expect(offenders).toEqual([]);
  });

  test("connexions et inscriptions par mot de passe : par comptes.js", () => {
    for (const f of ["auth.js", "assureur.js", "inline-garage-2.js", "garage-pro.js"]) {
      const code = read(f);
      expect(code).not.toMatch(/(auth\(\)|auth)\s*\.\s*(signInWithEmailAndPassword|createUserWithEmailAndPassword)\(/);
      expect(code).toMatch(/comptes\.(seConnecter|creerCompte)\(/);
    }
  });

  test("auth.currentUser = le pilote du serveur", () => {
    expect(read("comptes.js")).toMatch(/defineProperty\(auth, 'currentUser'[^)]*\)?[^;]*utilisateurActuel\(\)/);
  });
});
