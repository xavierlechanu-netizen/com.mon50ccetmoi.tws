/**
 * @jest-environment node
 *
 * Parrainage sur le serveur souverain (30/11/2026) : sovereign-core/server/referral.js et la
 * route d'inscription de server/index.js.
 *
 * Ce qui compte ici :
 * - le parrain et le filleul reçoivent des points, et seulement le serveur peut les verser ;
 * - un parrainage raté (code inconnu, plafond, compte suspendu) n'empêche jamais l'inscription ;
 * - on ne se parraine pas soi-même, et un filleul ne rapporte qu'une fois.
 */
const { createSovereignApp } = require("../sovereign-core/server/index");
const { createMemoryStore } = require("../sovereign-core/server/store-memory");
const { createReferralService, POINTS_PARRAIN, POINTS_FILLEUL } = require("../sovereign-core/server/referral");

const PARRAIN = "11111111-1111-4111-8111-111111111111";

function setup(extraUsers = []) {
  const store = createMemoryStore({
    users: [{ uid: PARRAIN, email: "parrain@mon50cc.internal", username: "XavBike" }, ...extraUsers],
  });
  return { store, app: createSovereignApp({ store, smsClient: null }) };
}

function call(app, method, url, body) {
  return new Promise((resolve, reject) => {
    const buf = body ? Buffer.from(JSON.stringify(body)) : Buffer.alloc(0);
    const req = { method, url, headers: {}, socket: { remoteAddress: "10.9.9.9" } };
    const res = {
      statusCode: 200,
      setHeader() {},
      end(p) {
        let parsed = null;
        try { parsed = p ? JSON.parse(String(p)) : null; } catch { parsed = String(p); }
        resolve({ status: this.statusCode, body: parsed });
      },
    };
    app.handleRequest(req, res, buf).catch(reject);
  });
}

const inscrire = (app, username, ref) =>
  call(app, "POST", "/api/v1/auth/register", {
    email: `${username.toLowerCase()}@mon50cc.internal`, username, password: "Motdepasse-solide!", ...(ref ? { ref } : {}),
  });

const solde = async (store, uid) => (await store.findUserById(uid)).braveCoins;

test("inscription avec un lien de parrainage : le parrain et le filleul sont crédités", async () => {
  const { app, store } = setup();
  const res = await inscrire(app, "Filleul", "XavBike");

  expect(res.status).toBe(201);
  expect(res.body.parrainage).toEqual({ parrainUid: PARRAIN, points: POINTS_FILLEUL });
  expect(await solde(store, PARRAIN)).toBe(POINTS_PARRAIN);
  expect(await solde(store, res.body.uid)).toBe(POINTS_FILLEUL);
});

test("sans lien de parrainage : personne n'est crédité", async () => {
  const { app, store } = setup();
  const res = await inscrire(app, "Seul");
  expect(res.status).toBe(201);
  expect(res.body.parrainage).toBeNull();
  expect(await solde(store, res.body.uid)).toBe(0);
  expect(await solde(store, PARRAIN)).toBe(0);
});

test("code de parrain inconnu : l'inscription réussit quand même, sans points", async () => {
  const { app, store } = setup();
  const res = await inscrire(app, "Filleul", "PseudoQuiNExistePas");
  expect(res.status).toBe(201);
  expect(res.body.parrainage).toBeNull();
  expect(await solde(store, res.body.uid)).toBe(0);
});

test("on ne peut pas se parrainer soi-même", async () => {
  const { app, store } = setup();
  const res = await inscrire(app, "Malin", "Malin");
  expect(res.status).toBe(201);
  expect(res.body.parrainage).toBeNull();
  expect(await solde(store, res.body.uid)).toBe(0);
});

test("plafond journalier : au 7e filleul le parrain ne gagne plus rien, le filleul garde son bonus", async () => {
  const { app, store } = setup();
  for (let i = 1; i <= 6; i += 1) {
    const r = await inscrire(app, `Filleul${i}`, "XavBike");
    expect(r.body.parrainage).not.toBeNull();
  }
  expect(await solde(store, PARRAIN)).toBe(6 * POINTS_PARRAIN); // 300 = plafond REFERRAL_BONUS

  const septieme = await inscrire(app, "Filleul7", "XavBike");
  expect(septieme.status).toBe(201);
  expect(await solde(store, PARRAIN)).toBe(6 * POINTS_PARRAIN);
  expect(await solde(store, septieme.body.uid)).toBe(POINTS_FILLEUL);
});

test("un même filleul ne rapporte qu'une fois au parrain", async () => {
  const { store } = setup();
  const referral = createReferralService({ store });
  const filleul = await store.createUser({
    uid: "22222222-2222-4222-8222-222222222222", email: "f@mon50cc.internal",
    username: "Filleul", passwordHash: "!",
  });

  await referral.award(filleul, "XavBike");
  await referral.award(filleul, "XavBike");

  expect(await solde(store, PARRAIN)).toBe(POINTS_PARRAIN);
  expect(await solde(store, filleul.uid)).toBe(POINTS_FILLEUL);
});

test("parrain suspendu : rien pour lui, mais le filleul garde son bonus", async () => {
  const BANNI = "33333333-3333-4333-8333-333333333333";
  const { app, store } = setup([
    { uid: BANNI, email: "banni@mon50cc.internal", username: "Banni", isBanned: true },
  ]);

  const res = await inscrire(app, "FilleulDuBanni", "Banni");

  expect(res.status).toBe(201);
  expect(await solde(store, BANNI)).toBe(0);
  expect(await solde(store, res.body.uid)).toBe(POINTS_FILLEUL);
});

test("l'appli ne peut pas se verser elle-même un bonus de parrainage", () => {
  const { REASON_RULES } = require("../functions/api/points-rules");
  expect(REASON_RULES.REFERRAL_BONUS.serverOnly).toBe(true);
});

test("RGPD : aucun pseudo dans le grand livre, qui ne s'efface pas (audit du 05/12/2026)", async () => {
  const { app, store } = setup();
  const res = await inscrire(app, "Filleul", "XavBike");
  const textes = [...await store.listPointsHistory(PARRAIN), ...await store.listPointsHistory(res.body.uid)]
    .map((l) => l.description).join(" | ");
  expect(textes).toMatch(/Parrainage/);
  expect(textes).not.toMatch(/Filleul|XavBike/);
});

test("un parrainage versé laisse une trace au journal d'audit", async () => {
  const { app, store } = setup();
  const res = await inscrire(app, "Filleul", "XavBike");
  expect(await store.listAudit()).toEqual(expect.arrayContaining([
    expect.objectContaining({ action: "points.referral", actorUid: res.body.uid, targetId: PARRAIN }),
  ]));
});
