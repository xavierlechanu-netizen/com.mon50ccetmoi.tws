/**
 * @jest-environment node
 *
 * Partage de position réservé aux 18 ans et plus ; le SOS reste ouvert à tout âge.
 */
const { createSovereignApp } = require("../sovereign-core/server/index");
const { createMemoryStore } = require("../sovereign-core/server/store-memory");
const { signSovereignJwt } = require("../sovereign-core/server/crypto-auth");
const { ageOf } = require("../sovereign-core/server/age");

const KID = "00000000-0000-4000-8000-0000000000f1";
let app, baseUrl;

const call = async (path, body) => {
  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${signSovereignJwt({ uid: KID, role: "user" })}` };
  const r = await fetch(`${baseUrl}${path}`, { method: "POST", headers, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};

beforeAll(async () => {
  const smsClient = { send: async (m) => ({ validReceivers: m.receivers, invalidReceivers: [] }) };
  app = createSovereignApp({ store: createMemoryStore({ users: [{ uid: KID, username: "kid" }] }), smsClient });
  await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${app.server.address().port}/api/v1`;
});
afterAll(() => new Promise((resolve) => app.server.close(resolve)));

test("âge : l'anniversaire compte, les dates fausses sont refusées", () => {
  const now = Date.UTC(2026, 11, 3);
  expect(ageOf("2008-12-03", now)).toBe(18);
  expect(ageOf("2008-12-04", now)).toBe(17);
  expect(ageOf("2010-02-30", now)).toBeNull();
});

test("mineur : aucun partage, date non modifiable, SOS toujours ouvert", async () => {
  expect((await call("/groupes", {})).status).toBe(403); // âge inconnu
  const year = new Date().getUTCFullYear() - 15;
  expect((await call("/age", { birthDate: `${year}-01-01` })).body.canShare).toBe(false);
  expect((await call("/age", { birthDate: "1990-01-01" })).status).toBe(409);
  expect((await call("/groupes", {})).status).toBe(403);
  expect((await call("/sos", { lat: 45, lng: 3.9, contacts: ["0600000001"] })).status).toBe(200);
});
