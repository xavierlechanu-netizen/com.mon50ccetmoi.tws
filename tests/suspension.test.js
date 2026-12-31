/**
 * @jest-environment node
 *
 * Compte suspendu (scripts/suspendre.js) et paliers de points liés à l'âge du compte.
 */
const { createSovereignApp } = require("../sovereign-core/server/index");
const { createMemoryStore } = require("../sovereign-core/server/store-memory");
const { hashPassword } = require("../sovereign-core/server/crypto-auth");

const MDP = "MonChatDort-2026!";
const UID = "00000000-0000-4000-8000-0000000000f1";
let app, base, store, token;

async function call(method, url, body) {
  const res = await fetch(base + url, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json() };
}

beforeAll(async () => {
  store = createMemoryStore({ users: [{ uid: UID, email: "abus@mon50cc.internal", username: "Abus",
    passwordHash: hashPassword(MDP), braveCoins: 0, createdAt: new Date().toISOString() }] });
  app = createSovereignApp({ store, smsClient: null });
  await new Promise((r) => app.server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${app.server.address().port}/api/v1`;
  token = (await call("POST", "/auth/login", { email: "abus@mon50cc.internal", password: MDP })).body.token;
});
afterAll(() => new Promise((r) => app.server.close(r)));

test("compte neuf : pas de palier de 1000 km", async () => {
  const res = await call("POST", "/points/transact", { action: "AWARD", reason: "SAFE_RIDER_MILESTONE", metadata: { milestoneKm: 1000 } });
  expect(res.status).toBe(403);
});

test("suspendu : ses dangers disparaissent, plus de signalement ni d'entraide ; levé : ils reviennent", async () => {
  const danger = { type: "police", lat: 45.37, lng: 4.2 };
  const vus = async () => (await store.findHazardsNear({ lat: 45.37, lng: 4.2, radiusM: 1000 })).length;
  expect((await call("POST", "/hazards", danger)).status).toBe(201);
  await store.setBanned(UID, true);
  expect(await vus()).toBe(0);
  expect((await call("POST", "/hazards", danger)).status).toBe(403);
  expect((await call("POST", "/groupes")).status).toBe(403);
  await store.setBanned(UID, false);
  expect(await vus()).toBe(1);
});
