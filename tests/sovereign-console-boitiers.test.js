/**
 * @jest-environment node
 *
 * Console des boîtiers sur le serveur (blackbox-admin.js), à la place des Cloud Functions retirées :
 * liste, historique, changement d'état, attribution par email, retrait, infos techniques.
 */
const crypto = require("crypto");
const { signSovereignJwt } = require("../sovereign-core/server/crypto-auth");
const { createSovereignApp } = require("../sovereign-core/server/index");

function call(app, method, url, body, headers = {}) {
    return new Promise((resolve, reject) => {
        const req = { method, url, socket: { remoteAddress: "10.0.0.7" },
            headers: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])) };
        const res = { statusCode: 200, setHeader() {}, end(p) { resolve({ status: this.statusCode, body: p ? JSON.parse(p) : null }); } };
        app.handleRequest(req, res, body ? Buffer.from(JSON.stringify(body)) : Buffer.alloc(0)).catch(reject);
    });
}

const admin = { Authorization: `Bearer ${signSovereignJwt({ uid: "admin-01", role: "admin", username: "Admin" })}` };
const pilote = { Authorization: `Bearer ${signSovereignJwt({ uid: "u1", role: "user", username: "U" })}` };
const U = "/api/v1/admin/blackbox/units";

async function appAvecBoitier() {
    const app = createSovereignApp({ users: [{ uid: "admin-01", role: "admin" }] });
    const pub = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" }).publicKey
        .export({ type: "spki", format: "der" }).subarray(-65).toString("hex");
    await app.store.createBlackboxUnit({ serial: "BB50V1-A01", ecdsaPublicKey: pub });
    const uid = crypto.randomUUID();
    await app.store.createUser({ uid, email: "client@test.fr", username: "Client", passwordHash: "!" });
    return { app, uid };
}

describe("Envoi de la boîte noire : trop d'envois", () => {
    test("le 21e envoi de l'heure est refusé avec Retry-After d'une heure (pas 15 min)", async () => {
        const app = createSovereignApp();
        let r;
        for (let i = 0; i < 21; i++) {
            r = await new Promise((resolve, reject) => {
                const headers = {};
                const res = { statusCode: 200, setHeader(k, v) { headers[k] = v; }, end() { resolve({ status: this.statusCode, headers }); } };
                app.handleRequest({ method: "POST", url: "/api/v1/telemetry/upload", socket: { remoteAddress: "10.0.0.8" },
                    headers: { authorization: pilote.Authorization } }, res, Buffer.from("{}")).catch(reject);
            });
        }
        expect(r.status).toBe(429);
        expect(r.headers["Retry-After"]).toBe("3600");
    });
});

describe("Console des boîtiers (serveur)", () => {
    test("réservée aux administrateurs", async () => {
        const { app } = await appAvecBoitier();
        expect((await call(app, "GET", U, null, pilote)).status).toBe(403);
        expect((await call(app, "GET", U)).status).toBe(403);
        expect((await call(app, "POST", `${U}/BB50V1-A01/assign`, { email: "client@test.fr" }, pilote)).status).toBe(403);
        // Les tentatives d'un compte connecté non admin sont tracées (pas celles sans connexion)
        const refus = (await app.store.listAudit({ limit: 50 })).filter((e) => e.outcome === "denied");
        expect(refus.map((e) => [e.action, e.actorUid, e.targetId, e.details.op])).toEqual([
            ["admin.blackbox_read", "u1", null, "list"],
            ["admin.blackbox_update", "u1", "BB50V1-A01", "assign"],
        ]);
    });

    test("attribuer par email, activer, retirer : chaque étape dans l'historique", async () => {
        const { app, uid } = await appAvecBoitier();
        const list = await call(app, "GET", U, null, admin);
        expect(list.body.units).toEqual([expect.objectContaining({ serial: "BB50V1-A01", status: "IN_STOCK", ownerEmail: null })]);

        expect((await call(app, "POST", `${U}/BB50V1-A01/assign`, { email: "inconnu@test.fr" }, admin)).status).toBe(404);
        const a = await call(app, "POST", `${U}/BB50V1-A01/assign`, { email: " Client@Test.fr " }, admin);
        expect(a.body).toMatchObject({ status: "SOLD", ownerUid: uid });
        expect((await call(app, "GET", U, null, admin)).body.units[0].ownerEmail).toBe("client@test.fr");

        const act = await call(app, "POST", `${U}/BB50V1-A01/status`, { status: "ACTIVE" }, admin);
        expect(act.body).toMatchObject({ from: "SOLD", status: "ACTIVE" });
        expect((await app.store.getBlackboxUnit("BB50V1-A01")).activatedAt).toBeTruthy();

        expect((await call(app, "POST", `${U}/BB50V1-A01/unassign`, { reason: "abc" }, admin)).status).toBe(400);
        const r = await call(app, "POST", `${U}/BB50V1-A01/unassign`, { reason: "Retour sous 14 jours" }, admin);
        expect(r.body.status).toBe("IN_STOCK");
        const unit = await app.store.getBlackboxUnit("BB50V1-A01");
        expect(unit.ownerUid).toBeNull();
        expect(unit.activatedAt).toBeNull();

        const h = await call(app, "GET", `${U}/BB50V1-A01/history`, null, admin);
        expect(h.body.history.map((x) => x.action)).toEqual(["UNASSIGNED", "STATUS_CHANGED", "ASSIGNED_TO_OWNER"]);
        expect(h.body.history[0].details).toMatchObject({ prevOwnerUid: uid, reason: "Retour sous 14 jours" });
    });

    test("règles des états : passage interdit, passage réservé à l'attribution, motif obligatoire", async () => {
        const { app } = await appAvecBoitier();
        expect((await call(app, "POST", `${U}/BB50V1-A01/status`, { status: "ACTIVE" }, admin)).status).toBe(409); // stock → actif
        expect((await call(app, "POST", `${U}/BB50V1-A01/status`, { status: "SOLD" }, admin)).status).toBe(409);   // par « Attribuer »
        expect((await call(app, "POST", `${U}/BB50V1-A01/status`, { status: "VOLE" }, admin)).status).toBe(400);
        expect((await call(app, "POST", `${U}/BB50V1-A01/status`, { status: "DECOMMISSIONED" }, admin)).status).toBe(400); // sans motif
        const ok = await call(app, "POST", `${U}/BB50V1-A01/status`, { status: "DECOMMISSIONED", reason: "Carte grillée" }, admin);
        expect(ok.body).toMatchObject({ status: "DECOMMISSIONED" });
        expect((await call(app, "POST", `${U}/BB50V1-A01/assign`, { email: "client@test.fr" }, admin)).status).toBe(409);
        expect((await call(app, "POST", `${U}/BB50V1-Z99/status`, { status: "QA" }, admin)).status).toBe(404);
        expect((await call(app, "POST", `${U}/pas-un-numero/status`, { status: "QA" }, admin)).status).toBe(400);
    });

    test("infos techniques vérifiées ; le texte des notes n'entre pas dans l'historique", async () => {
        const { app } = await appAvecBoitier();
        expect((await call(app, "POST", `${U}/BB50V1-A01/info`, { bleMac: "zz" }, admin)).status).toBe(400);
        expect((await call(app, "POST", `${U}/BB50V1-A01/info`, { firmwareVersion: "v1" }, admin)).status).toBe(400);
        const ok = await call(app, "POST", `${U}/BB50V1-A01/info`,
            { firmwareVersion: "1.2.0", bleMac: "aa-bb-cc-dd-ee-01", notes: "Livré à Aurec" }, admin);
        expect(ok.body.changed).toEqual(["firmware", "bluetooth", "notes"]);
        const unit = (await call(app, "GET", U, null, admin)).body.units[0];
        expect(unit).toMatchObject({ firmwareVersion: "1.2.0", bleMac: "AA:BB:CC:DD:EE:01", notes: "Livré à Aurec" });
        const h = (await call(app, "GET", `${U}/BB50V1-A01/history`, null, admin)).body.history;
        expect(JSON.stringify(h)).not.toContain("Aurec");
    });

    test("deux onglets : un changement fait sur un boîtier déjà modifié est refusé", async () => {
        const { app } = await appAvecBoitier();
        await expect(app.store.updateBlackboxUnit("BB50V1-A01", "SOLD", { status: "ACTIVE" }, { action: "X" }))
            .rejects.toMatchObject({ code: "STATUS_CHANGED" });
    });
});
