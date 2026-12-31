/**
 * @jest-environment node
 *
 * Points, classement et preuve des signalements par le serveur du VPS (19/11/2026) :
 * src/js/points-core.js contre un VRAI serveur souverain (stockage en mémoire), route GET /api/v1/points,
 * et reprise des points de Firebase (export sur le PC, import sur le VPS).
 */
const fs = require("fs");
const path = require("path");

const { createSovereignApp } = require("../sovereign-core/server/index");
const { createMemoryStore } = require("../sovereign-core/server/store-memory");
const { hashPassword } = require("../sovereign-core/server/crypto-auth");
const { buildPointsExport } = require("../functions/scripts/export-points-firestore");
const { planPointsImport, MARKER } = require("../sovereign-core/scripts/import-firebase-points");

function loadModule(file, names) {
  const code = fs.readFileSync(path.join(__dirname, "..", file), "utf8")
    .replace(/^export default .*$/gm, "")
    .replace(/^export /gm, "");
  // Même méthode que les autres tests du projet pour charger un module ES sans transpilation
  // eslint-disable-next-line no-new-func
  return new Function(`${code}; return { ${names.join(", ")} };`)();
}

const { SovereignClient } = loadModule("sovereign-core/client/sovereign-sdk.js", ["SovereignClient"]);
const S = loadModule("src/js/sovereign-session.js", ["createSovereignSession"]);
const P = loadModule("src/js/points-core.js",
  ["createPointsSouverains", "typeDangerServeur", "messagePoints", "TYPES_DANGER_SERVEUR", "dangerPourAppli"]);

const MDP = "MonChatDort-2026";
// Comptes de plus de 7 jours (seuls à pouvoir dire qu'un danger a disparu), créés après l'offre Fondateurs
const INSTALLE = "2026-11-27T00:00:00Z";
const PILOTES = [
  { uid: "00000000-0000-4000-8000-0000000000a1", email: "alice@mon50cc.internal", username: "Alice", createdAt: INSTALLE },
  { uid: "00000000-0000-4000-8000-0000000000a2", email: "bruno@mon50cc.internal", username: "Bruno", createdAt: INSTALLE },
  { uid: "00000000-0000-4000-8000-0000000000a3", email: "chloe@mon50cc.internal", username: "Chloe", createdAt: INSTALLE },
];
// Compte créé aujourd'hui
const DENIS = { uid: "00000000-0000-4000-8000-0000000000a4", email: "denis@mon50cc.internal", username: "Denis", createdAt: new Date().toISOString() };

function memoryStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}

let app;
let baseUrl;
let store;

beforeAll(async () => {
  store = createMemoryStore({ users: [...PILOTES, DENIS].map((p) => ({ ...p, passwordHash: hashPassword(MDP) })) });
  app = createSovereignApp({ store, smsClient: null, authMaxAttempts: 1000 });
  await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${app.server.address().port}/api/v1`;
});

afterAll(() => new Promise((resolve) => app.server.close(resolve)));

async function telephone(email) {
  const session = S.createSovereignSession({ client: new SovereignClient({ apiBaseUrl: baseUrl }), storage: memoryStorage() });
  if (email) await session.signIn(email, MDP);
  return P.createPointsSouverains({ sovereign: session });
}

describe("Points par le serveur du VPS", () => {
  test("gain d'un trajet : montant fixé par le serveur, solde et historique relus", async () => {
    const alice = await telephone("alice@mon50cc.internal");
    // L'appli annonce 999 : le serveur donne le barème (12 pour un trajet)
    const r = await alice.mouvement({ action: "AWARD", reason: "RIDE_COMPLETED", amount: 999 });
    expect(r).toEqual({ balance: 12, delta: 12, idempotent: false });

    const { balance, history } = await alice.soldeEtHistorique();
    expect(balance).toBe(12);
    expect(history[0]).toEqual(expect.objectContaining({
      action: "AWARD", reason: "RIDE_COMPLETED", description: "Trajet terminé", delta: 12, balanceAfter: 12,
      createdAt: expect.any(String),
    }));
  });

  test("plafond du jour : refus 429 avec le message du serveur", async () => {
    const alice = await telephone("alice@mon50cc.internal");
    await alice.mouvement({ action: "AWARD", reason: "RIDE_COMPLETED", amount: 12 });
    await alice.mouvement({ action: "AWARD", reason: "RIDE_COMPLETED", amount: 12 }); // 36 = plafond
    const refus = await alice.mouvement({ action: "AWARD", reason: "RIDE_COMPLETED", amount: 12 }).catch((e) => e);
    expect(refus.status).toBe(429);
    expect(P.messagePoints(refus)).toMatch(/Plafond journalier/);
    expect((await alice.soldeEtHistorique()).balance).toBe(36);
  });

  test("signalement : envoyé au serveur, puis 25 points sur SA preuve ; la preuve d'un autre est refusée", async () => {
    const bruno = await telephone("bruno@mon50cc.internal");
    const { hazardId } = await bruno.signalerDanger({ type: "POTHOLE", lat: 45.76, lng: 4.83, description: "Gros trou" });
    expect(hazardId).toMatch(/^[0-9a-f-]{36}$/);
    const r = await bruno.mouvement({ action: "AWARD", reason: "RADAR_HAZARD_REPORTED", amount: 25, metadata: { hazardId } });
    expect(r.balance).toBe(25);

    // Chloé ne peut pas toucher les points du signalement de Bruno
    const chloe = await telephone("chloe@mon50cc.internal");
    const vol = await chloe.mouvement({ action: "AWARD", reason: "RADAR_HAZARD_REPORTED", amount: 25, metadata: { hazardId } })
      .catch((e) => e);
    expect(vol.status).toBe(422);
    // Un identifiant Firestore (avant la bascule des signalements) n'est pas une preuve
    const firestoreId = await chloe.mouvement({ action: "AWARD", reason: "RADAR_HAZARD_REPORTED", amount: 25,
      metadata: { hazardId: "AbCdEf123456firestore" } }).catch((e) => e);
    expect(firestoreId.status).toBe(422);
  });

  test("dépense : solde insuffisant refusé (402), sinon débitée", async () => {
    const chloe = await telephone("chloe@mon50cc.internal");
    const refus = await chloe.mouvement({ action: "DEDUCT", reason: "GENERIC_SPEND", amount: 10 }).catch((e) => e);
    expect(refus.status).toBe(402);
    expect(P.messagePoints(refus)).toMatch(/Solde insuffisant/);

    const bruno = await telephone("bruno@mon50cc.internal");
    expect((await bruno.mouvement({ action: "DEDUCT", reason: "EXCHANGE_PURCHASE", amount: 5 })).balance).toBe(20);
  });

  test("classement : pseudos et points GAGNÉS (une dépense ne fait pas reculer)", async () => {
    const chloe = await telephone("chloe@mon50cc.internal");
    const top = await chloe.classement();
    expect(top).toEqual([{ username: "Alice", points: 36 }, { username: "Bruno", points: 25 }]);
    expect(Object.keys(top[0]).sort()).toEqual(["points", "username"]); // jamais l'identifiant des autres
  });

  test("sans session : rien n'est envoyé, message « reconnectez-vous »", async () => {
    const visiteur = await telephone(null);
    expect(visiteur.possible()).toBe(false);
    const e = await visiteur.mouvement({ action: "AWARD", reason: "RIDE_COMPLETED", amount: 12 }).catch((x) => x);
    expect(e.code).toBe("points/sans-session");
    expect(P.messagePoints(e)).toMatch(/Reconnectez-vous/);
    const r = await fetch(`${baseUrl}/points`);
    expect(r.status).toBe(401);
  });

  test("dangers lus sur le serveur : type de l'appli gardé, votes (un par pilote), retiré à -2", async () => {
    const [alice, bruno, chloe] = await Promise.all(PILOTES.map((p) => telephone(p.email)));
    const { hazardId } = await alice.signalerDanger({ type: "animal", lat: 44.2, lng: 4.1 });
    await alice.signalerDanger({ type: "<b>x</b>", lat: 44.2, lng: 4.1 }); // type trop étrange : gardé côté serveur seulement
    const autour = await bruno.dangersAutour({ lat: 44.2, lng: 4.1, radiusKm: 1 });
    expect(autour.map((h) => h.type).sort()).toEqual(["animal", "other"]);
    const animal = autour.find((h) => h.id === hazardId);
    expect(animal).toEqual(expect.objectContaining({ lat: 44.2, lng: 4.1, lon: 4.1, status: "active", confirmations: 0 }));
    expect(Date.parse(animal.date)).toBeGreaterThan(Date.now() - 60000);

    expect(await alice.voterDanger(hazardId, "confirm")).toEqual({ votes: 1, active: true });
    expect(await alice.voterDanger(hazardId, "confirm")).toEqual({ votes: 1, active: true }); // pas deux fois
    expect(await bruno.voterDanger(hazardId, "resolve")).toEqual({ votes: 0, active: true });
    expect(await chloe.voterDanger(hazardId, "resolve")).toEqual({ votes: -1, active: true });
    expect(await alice.voterDanger(hazardId, "resolve")).toEqual({ votes: -3, active: false }); // change d'avis
    expect((await bruno.dangersAutour({ lat: 44.2, lng: 4.1, radiusKm: 1 })).map((h) => h.id)).not.toContain(hazardId);
    // Retiré aussi par son auteur : il revient quand les confirmations l'emportent
    expect(await bruno.voterDanger(hazardId, "confirm")).toEqual({ votes: -1, active: false });
    expect(await chloe.voterDanger(hazardId, "confirm")).toEqual({ votes: 1, active: true });
    expect(await bruno.voterDanger(hazardId, "peut-être").catch((e) => e.status)).toBe(400);
  });

  test("un danger trop ancien n'est plus montré, un nid-de-poule a sa propre durée", async () => {
    const vieux = await store.createHazard({ uid: PILOTES[0].uid, type: "pothole", lat: 43.1, lng: 5.9 });
    const proches = (sinceMs) => store.findHazardsNear({ lat: 43.1, lng: 5.9, radiusM: 500, sinceMs });
    expect((await proches(Date.now() - 24 * 3600 * 1000)).map((h) => h.hazardId)).toContain(vieux.hazardId);
    expect(await proches(Date.now() + 1000)).toEqual([]);
    // Nid-de-poule : sa propre durée, plus longue, même signalé par un seul pilote
    const obstacle = await store.createHazard({ uid: PILOTES[0].uid, type: "obstacle", lat: 43.1, lng: 5.9 });
    const gardes = (await store.findHazardsNear({ lat: 43.1, lng: 5.9, radiusM: 500, sinceMs: Date.now() + 1000, potholeSinceMs: 0 })).map((h) => h.hazardId);
    expect(gardes).toContain(vieux.hazardId);
    expect(gardes).not.toContain(obstacle.hazardId);
  });

  test("l'auteur retire son signalement tout de suite, même avec un compte neuf ; un autre pilote peut le faire revenir", async () => {
    const [alice, denis] = await Promise.all([PILOTES[0], DENIS].map((p) => telephone(p.email)));
    const sien = await denis.signalerDanger({ type: "POTHOLE", lat: 41.1, lng: 2.9 });
    const autre = await alice.signalerDanger({ type: "POTHOLE", lat: 41.1, lng: 2.9 });
    expect((await denis.voterDanger(autre.hazardId, "resolve").catch((e) => e)).status).toBe(403);
    expect(await denis.voterDanger(sien.hazardId, "resolve")).toEqual({ votes: -1, active: false });
    expect((await alice.dangersAutour({ lat: 41.1, lng: 2.9, radiusKm: 1 })).map((h) => h.id)).toEqual([autre.hazardId]);
    expect(await alice.voterDanger(sien.hazardId, "confirm")).toEqual({ votes: 0, active: true });
  });

  test("nid-de-poule gardé longtemps : compte de plus de 7 jours, ou confirmé par un autre pilote", async () => {
    const [alice, denis] = await Promise.all([PILOTES[0], DENIS].map((p) => telephone(p.email)));
    const gardes = async () => (await store.findHazardsNear({ lat: 40.5, lng: 2.9, radiusM: 500, sinceMs: Date.now() + 1000,
      potholeSinceMs: 0, trustedAgeMs: 7 * 24 * 3600 * 1000 })).map((h) => h.hazardId);
    const neuf = await denis.signalerDanger({ type: "POTHOLE", lat: 40.5, lng: 2.9 });
    await denis.voterDanger(neuf.hazardId, "confirm"); // se confirmer soi-même ne compte pas
    expect(await gardes()).toEqual([]);
    await alice.voterDanger(neuf.hazardId, "confirm");
    expect(await gardes()).toEqual([neuf.hazardId]);
    const ancien = await alice.signalerDanger({ type: "POTHOLE", lat: 40.5, lng: 2.9 });
    expect((await gardes()).sort()).toEqual([neuf.hazardId, ancien.hazardId].sort());
  });

  test("nids-de-poule à contourner : tous les noms de l'appli, rien d'autre qu'un trou", async () => {
    const [alice, bruno] = await Promise.all(PILOTES.slice(0, 2).map((p) => telephone(p.email)));
    await alice.signalerDanger({ type: "Route Dégradée", lat: 42.5, lng: 3.0 });
    await alice.signalerDanger({ type: "POTHOLE", lat: 42.9, lng: 3.0 });
    await alice.signalerDanger({ type: "Police", lat: 42.5, lng: 3.0 }); // un contrôle n'est jamais contourné
    await alice.signalerDanger({ type: "accident", lat: 42.5, lng: 3.0 });
    const trous = await bruno.nidsDePoule([{ lat: 42.5, lng: 3.0 }, { lat: 42.9, lng: 3.0 }]);
    expect([...new Set(trous.map((h) => h.lat))].sort()).toEqual([42.5, 42.9]);
    expect(trous.every((h) => P.typeDangerServeur(h.type) === "pothole")).toBe(true);
  });

  test("format de l'appli", () => {
    expect(P.dangerPourAppli({ hazardId: "h1", type: "police", appType: null, lat: 1, lng: 2, votes: 3, createdAt: "2026-11-24T10:00:00.000Z" }))
      .toEqual({ id: "h1", type: "police", lat: 1, lng: 2, lon: 2, date: "2026-11-24T10:00:00.000Z", description: "", confirmations: 3, status: "active" });
  });

  test("le nom donné par un inconnu n'arrive jamais jusqu'à la voix ou la carte", () => {
    const type = (appType) => P.dangerPourAppli({ hazardId: "h", type: "obstacle", appType, lat: 1, lng: 2 }).type;
    expect(type("Va en enfer")).toBe("obstacle");
    expect(type("constructor")).toBe("obstacle");
    expect(type("animal")).toBe("animal");
  });

  test("types de danger de l'appli → types du serveur", () => {
    const cas = {
      POTHOLE: "pothole", "Route Dégradée": "pothole", ACCIDENT: "accident", POLICE: "police", Police: "police",
      radar: "police", ROADWORKS: "roadwork", SLIPPERY: "weather", FLOOD: "weather", GRAVEL: "obstacle",
      ANIMAL: "obstacle", animal: "obstacle", BLIND_SPOT: "obstacle", danger_immediat: "obstacle", truc: "other",
      weather: "weather", "": "other",
    };
    for (const [appli, serveur] of Object.entries(cas)) expect([appli, P.typeDangerServeur(appli)]).toEqual([appli, serveur]);
    for (const t of Object.values(cas)) expect(P.TYPES_DANGER_SERVEUR).toContain(t);
  });
});

describe("Reprise des points de Firebase", () => {
  test("export : seulement des nombres, rangés par identifiant Firebase", () => {
    const out = buildPointsExport({
      users: [
        { id: "fbA", data: { braveCoins: 120 } },
        { id: "fbB", data: { bvc_points: "40" } },
        { id: "fbC", data: { points: 0 } },
        { id: "fbD", data: {} },
      ],
      leaderboard: [{ id: "fbA", data: { points: 150, username: "Alice" } }, { id: "fbE", data: { points: 10 } }],
    }, new Date("2026-11-19T10:00:00Z"));
    expect(out).toEqual({ format: "mon50cc-points-firebase-v1", generatedAt: "2026-11-19T10:00:00.000Z", users: [
      { firebaseUid: "fbA", balance: 120, earned: 150 },
      { firebaseUid: "fbB", balance: 40, earned: 0 },
      { firebaseUid: "fbE", balance: 0, earned: 10 },
    ] });
    expect(JSON.stringify(out)).not.toContain("Alice"); // aucun pseudo ne sort de Firestore
  });

  test("import : solde identique, classement identique, rien de compté deux fois", () => {
    const exportData = { format: "mon50cc-points-firebase-v1", users: [
      { firebaseUid: "fbA", balance: 120, earned: 150 }, // a dépensé 30
      { firebaseUid: "fbB", balance: 40, earned: 0 },    // points achetés ou donnés : hors classement
      { firebaseUid: "fbC", balance: 60, earned: 50 },   // 10 hors classement
      { firebaseUid: "fbX", balance: 10, earned: 10 },   // compte pas importé (ou effacé)
      { firebaseUid: "fbD", balance: 5, earned: 5 },     // déjà repris
    ] };
    const { plans, report } = planPointsImport(exportData, [
      { uid: "u-a", firebaseUid: "fbA", braveCoins: 0, imported: false },
      { uid: "u-b", firebaseUid: "fbB", braveCoins: 0, imported: false },
      { uid: "u-c", firebaseUid: "fbC", braveCoins: 7, imported: false }, // 7 Pts déjà sur le serveur
      { uid: "u-d", firebaseUid: "fbD", braveCoins: 5, imported: true },
    ]);
    expect(report).toMatchObject({ total: 5, toImport: 3, alreadyImported: 1, unknown: ["fbX"] });
    const a = plans.find((p) => p.uid === "u-a");
    expect(a.finalBalance).toBe(120);
    expect(a.entries.map((e) => [e.action, e.delta, e.before, e.after, e.key])).toEqual([
      ["AWARD", 150, 0, 150, MARKER], ["DEDUCT", -30, 150, 120, `${MARKER}:depenses`],
    ]);
    const b = plans.find((p) => p.uid === "u-b");
    expect(b.entries.map((e) => [e.action, e.delta, e.key])).toEqual([["PURCHASE", 40, MARKER]]);
    const c = plans.find((p) => p.uid === "u-c");
    expect(c.finalBalance).toBe(67);
    expect(c.entries.map((e) => [e.action, e.delta, e.before, e.after])).toEqual([["AWARD", 50, 7, 57], ["PURCHASE", 10, 57, 67]]);
    for (const p of plans) for (const e of p.entries) {
      expect(e.amount).toBeGreaterThan(0);
      expect(e.after).toBeGreaterThanOrEqual(0);
    }
  });

  test("un fichier qui n'est pas l'export des points est refusé", () => {
    expect(() => planPointsImport({ users: [] })).toThrow(/points\.json/);
    expect(() => planPointsImport({ format: "mon50cc-points-firebase-v1" })).toThrow(/points\.json/);
  });
});

describe("Branchement dans l'appli", () => {
  const src = (f) => fs.readFileSync(path.join(__dirname, "../src/js", f), "utf8");

  test("police en Suisse : jamais montrée aux pilotes ; les autres dangers et la police en France, si", async () => {
    const strip = (f) => src(f).replace(/^import .*$/gm, "").replace(/^export \{.*$/gm, "").replace(/^export /gm, "");
    const berne = { lat: 46.948, lng: 7.447 };
    const aurec = { lat: 45.37, lng: 4.2 };
    const hazards = [
      { hazardId: "ch-police", type: "police", ...berne }, { hazardId: "ch-radar", type: "police", appType: "radar", ...berne },
      { hazardId: "ch-trou", type: "pothole", ...berne }, { hazardId: "fr-police", type: "police", ...aurec },
    ];
    const session = { hasAccount: () => true, client: { request: async () => ({ hazards }) } };
    // eslint-disable-next-line no-new-func
    const M = new Function("sovereignSession", "window",
      `${strip("map-engine.js")}\n${strip("points-core.js")}\n${strip("points.js")}\nreturn { dangersAutour, policeInterdite, dangerPourAppli };`)(session);
    expect((await M.dangersAutour(46.9, 7.4, 25)).map((h) => h.id)).toEqual(["ch-trou", "fr-police"]);
    expect(["Police", "POLICE", "radar"].map((type) => M.policeInterdite({ type, ...berne }))).toEqual([true, true, true]);
    expect(M.policeInterdite({ type: "Police", ...aurec })).toBe(false);
    // Un radar prend le nom et la sirène de la zone de danger, comme la police
    expect(M.dangerPourAppli({ hazardId: "r", type: "police", appType: "radar", ...aurec }).type).toBe("police");
    // Les deux écrans de signalement s'arrêtent avant l'envoi
    for (const f of ["hazard-reports.js", "radar-danger.js"]) expect(src(f)).toMatch(/if \(policeInterdite\([\s\S]{0,120}alert\(MESSAGE_POLICE_SUISSE\);/);
  });

  test("gestionnaire de points, classement et signalements passent par points.js, plus par Firestore", () => {
    expect(src("bvc-manager.js")).toMatch(/import \{ pointsSouverains, messagePoints \} from '\.\/points\.js'/);
    expect(src("leaderboard.js")).toMatch(/pointsSouverains\.classement\(\)/);
    for (const f of ["database.js", "danger-zones.js", "radar-danger.js"]) {
      // Les dangers sont écrits et lus SUR LE SERVEUR seulement
      // (danger-zones.js ne fait plus que les lire et les voter)
      if (f !== "danger-zones.js") expect(src(f)).toMatch(/signalerAuServeur\(/);
      expect(src(f)).toMatch(/dangersAutour\(/);
      expect(src(f)).not.toMatch(/collection\(.hazards.\)/);
    }
    expect(src("hazard-reports.js")).toMatch(/await dangersAutour\(/);
  });
});
