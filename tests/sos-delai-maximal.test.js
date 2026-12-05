/**
 * @jest-environment node
 *
 * Alerte SOS sans écran figé (audit du 05/12/2026) : sans réseau après une chute, l'appli abandonne
 * au bout de 15 s, le serveur abandonne OVHcloud au bout de 10 s, et le bouton 112 est là dès l'attente.
 */
const fs = require("fs");
const path = require("path");
const { createOvhSmsClient } = require("../sovereign-core/server/sms-ovh");

function loadModule(file, names) {
  const code = fs.readFileSync(path.join(__dirname, "..", file), "utf8")
    .replace(/^export default .*$/gm, "")
    .replace(/^export /gm, "");
  // Même méthode que les autres tests du projet pour charger un module ES sans transpilation
  // eslint-disable-next-line no-new-func
  return new Function(`${code}; return { ${names.join(", ")} };`)();
}

const { SovereignClient } = loadModule("sovereign-core/client/sovereign-sdk.js", ["SovereignClient"]);

afterEach(() => {
  jest.restoreAllMocks();
  delete global.fetch;
});

test("appli : l'alerte abandonne au bout de 15 s, avec un message en français", async () => {
  // Délai écoulé tout de suite : le test n'attend pas 15 s
  const timeout = jest.spyOn(AbortSignal, "timeout")
    .mockImplementation(() => AbortSignal.abort(new DOMException("délai", "TimeoutError")));
  // Réseau mort : la requête ne répond jamais, seul le signal l'arrête
  global.fetch = jest.fn((url, init) => new Promise((resolve, reject) => {
    if (init.signal.aborted) reject(init.signal.reason);
    init.signal.addEventListener("abort", () => reject(init.signal.reason));
  }));
  const c = new SovereignClient({ apiBaseUrl: "https://api.test/api/v1" });
  c.sosToken = "SOS";
  await expect(c.sendSos({ lat: 1, lng: 2, contacts: ["0612345678"] })).rejects.toThrow("Le serveur ne répond pas.");
  expect(timeout).toHaveBeenCalledWith(15000);
});

test("serveur : l'envoi chez OVHcloud abandonne au bout de 10 s", async () => {
  const timeout = jest.spyOn(AbortSignal, "timeout");
  let seen;
  const fetchImpl = async (url, init) => {
    seen = init;
    return { ok: true, status: 200, text: async () => JSON.stringify({ validReceivers: ["+33612345678"], invalidReceivers: [] }) };
  };
  const client = createOvhSmsClient({ appKey: "a", appSecret: "b", consumerKey: "c", serviceName: "s", fetchImpl });
  await client.send({ receivers: ["+33612345678"], message: "x" });
  expect(timeout).toHaveBeenCalledWith(10000);
  expect(seen.signal).toBeInstanceOf(AbortSignal);
});

test("écran d'attente : le bouton « Appeler le 112 » est déjà là", () => {
  const appUi = fs.readFileSync(path.join(__dirname, "../src/js/app-ui.js"), "utf8");
  expect(appUi).toMatch(/title: "ALERTE EN COURS…"[^\n]*buttons: \[appel\]/);
});
