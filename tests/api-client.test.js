/**
 * @jest-environment node
 *
 * ApiClient (src/js/api-client.js) : appels authentifiés au serveur souverain (paiements, assureurs).
 */
const fs = require("fs");
const path = require("path");

const code = fs.readFileSync(path.join(__dirname, "../src/js/api-client.js"), "utf8")
  .replace(/^import .*$/gm, "")
  .replace(/^export /gm, "");
// eslint-disable-next-line no-new-func
const load = (sovereignSession) => new Function("sovereignSession", `${code}; return { authFetch };`)(sovereignSession);
const session = (request, connecte = true) => ({ hasAccount: () => connecte, client: { request } });

describe("ApiClient", () => {
  test("transmet la commande au serveur souverain et rend sa réponse", async () => {
    const request = jest.fn(async () => ({ order_token: "tok_123" }));
    const { authFetch } = load(session(request));
    expect(await authFetch("createRevolutOrder", { body: { case_id: "TEST-1" } })).toEqual({ order_token: "tok_123" });
    expect(request).toHaveBeenCalledWith("/payments/orders", { method: "POST", body: { case_id: "TEST-1" } });
  });

  test("non connecté ou session expirée (401) : AuthRequiredError", async () => {
    const request = jest.fn();
    await expect(load(session(request, false)).authFetch("createRevolutOrder")).rejects.toMatchObject({ name: "AuthRequiredError" });
    expect(request).not.toHaveBeenCalled();
    const refus = async () => { throw Object.assign(new Error("x"), { status: 401 }); };
    await expect(load(session(refus)).authFetch("createRevolutOrder")).rejects.toMatchObject({ name: "AuthRequiredError" });
  });

  test("les autres erreurs du serveur remontent ; un serveur muet finit en 408 ; un nom inconnu est refusé", async () => {
    const refus = async () => { throw Object.assign(new Error("Accès refusé"), { status: 403 }); };
    await expect(load(session(refus)).authFetch("getInsurerProfile")).rejects.toMatchObject({ status: 403 });
    await expect(load(session(() => new Promise(() => {}))).authFetch("getInsurerProfile", { timeoutMs: 20 })).rejects.toMatchObject({ status: 408 });
    await expect(load(session(jest.fn())).authFetch("deleteUserAccount")).rejects.toThrow(/inconnu/);
  });
});
