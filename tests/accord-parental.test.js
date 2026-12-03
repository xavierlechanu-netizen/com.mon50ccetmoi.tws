/**
 * @jest-environment node
 *
 * Accord parental (03/12/2026) : avant 18 ans, aucune position partagée sans l'accord reçu par SMS.
 */
const { createSovereignApp } = require("../sovereign-core/server/index");
const { createMemoryStore } = require("../sovereign-core/server/store-memory");
const { signSovereignJwt } = require("../sovereign-core/server/crypto-auth");
const { ageOf } = require("../sovereign-core/server/parental");

const KID = "00000000-0000-4000-8000-0000000000f1";
const PUY = { lat: 45.043, lng: 3.885 };
const sms = [];
let app, baseUrl;

const call = async (method, path, body, uid) => {
  const headers = { "Content-Type": "application/json" };
  if (uid) headers.Authorization = `Bearer ${signSovereignJwt({ uid, role: "user", username: "kid" })}`;
  const r = await fetch(`${baseUrl}${path}`, { method, headers, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};

beforeAll(async () => {
  const smsClient = { send: async (m) => { sms.push(m); return { validReceivers: m.receivers, invalidReceivers: [] }; } };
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

test("mineur bloqué, SOS ouvert, accord par SMS, puis retrait", async () => {
  const share = () => call("POST", "/groupes", {}, KID);
  expect((await share()).status).toBe(403); // âge inconnu
  const year = new Date().getUTCFullYear() - 15;
  expect((await call("POST", "/parental/naissance", { birthDate: `${year}-01-01` }, KID)).body.canShare).toBe(false);
  expect((await call("POST", "/parental/naissance", { birthDate: "1990-01-01" }, KID)).status).toBe(409);
  expect((await share()).status).toBe(403);
  expect((await call("POST", "/sos-communaute", { type: "Crevaison", ...PUY }, KID)).status).toBe(403);
  // L'alerte aux anges gardiens ne dépend jamais de l'accord
  expect((await call("POST", "/sos", { ...PUY, contacts: ["0600000001"] }, KID)).status).toBe(200);

  expect((await call("POST", "/parental/demande", { parentPhone: "0600000001", secondPhone: "0600000001" }, KID)).status).toBe(400);
  expect((await call("POST", "/parental/demande", { parentPhone: "0600000001", secondPhone: "0600000002" }, KID)).status).toBe(200);
  expect(sms.at(-1).receivers).toEqual(["+33600000001"]);
  const token = /#t=([0-9a-f]{48})/.exec(sms.at(-1).message)[1];

  expect((await call("POST", "/parental/code", { token })).status).toBe(200);
  const code = /est (\d{6})/.exec(sms.at(-1).message)[1];
  const wrong = code === "000000" ? "111111" : "000000";
  expect((await call("POST", "/parental/reponse", { token, code: wrong, accept: true, parentName: "Jean Test" })).status).toBe(400);
  expect((await call("POST", "/parental/reponse", { token, code, accept: true, parentName: "Jean Test" })).status).toBe(200);
  expect((await share()).status).toBe(201);
  // Le code ne sert qu'une fois
  expect((await call("POST", "/parental/reponse", { token, code, accept: false })).status).toBe(400);

  await call("POST", "/parental/code", { token });
  const second = /est (\d{6})/.exec(sms.at(-1).message)[1];
  expect((await call("POST", "/parental/reponse", { token, code: second, accept: false })).status).toBe(200);
  expect((await share()).status).toBe(403);
});
