/**
 * @jest-environment node
 *
 * Grand livre des points (audit du 05/12/2026) : il ne s'efface pas (trigger d'immuabilité), donc rien
 * de ce qu'envoie l'appli en plus du barème n'y est écrit. Avant, body.metadata (jusqu'à 5 Mo) y entrait tel quel.
 */
const { createSovereignApp } = require("../sovereign-core/server/index");
const { createMemoryStore } = require("../sovereign-core/server/store-memory");
const { signSovereignJwt } = require("../sovereign-core/server/crypto-auth");

const UID = "22222222-2222-4222-8222-222222222222";

test("les métadonnées envoyées par l'appli ne vont jamais dans le grand livre", async () => {
  const store = createMemoryStore({ users: [{ uid: UID, email: "p@mon50cc.internal", username: "Pilote" }] });
  const written = [];
  const apply = store.applyPointsTransaction.bind(store);
  store.applyPointsTransaction = (t) => { written.push(t); return apply(t); };
  const app = createSovereignApp({ store, smsClient: null });

  const body = { action: "AWARD", reason: "RIDE_COMPLETED", metadata: { pad: "x".repeat(100000) } };
  const status = await new Promise((resolve, reject) => {
    const req = { method: "POST", url: "/api/v1/points/transact", socket: { remoteAddress: "10.0.0.1" },
      headers: { authorization: `Bearer ${signSovereignJwt({ uid: UID })}` } };
    const res = { statusCode: 200, setHeader() {}, end() { resolve(this.statusCode); } };
    app.handleRequest(req, res, Buffer.from(JSON.stringify(body))).catch(reject);
  });

  expect(status).toBe(200);
  expect(written).toHaveLength(1);
  expect(written[0].metadata).toBeUndefined();
});
