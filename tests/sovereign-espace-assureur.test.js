/**
 * @jest-environment node
 *
 * Espace assureur sur le serveur : le pilote ouvre un dossier sur un accident signé et scellé,
 * l'assureur vérifie son entreprise par SIREN (annuaire de l'État, simulé ici) et retrouve le dossier.
 */
const crypto = require("crypto");
const { signSovereignJwt } = require("../sovereign-core/server/crypto-auth");
const { createSovereignApp } = require("../sovereign-core/server/index");
const { isValidSiren, frVatNumber } = require("../sovereign-core/server/insurer-verification");

function call(app, method, url, body, headers = {}) {
    return new Promise((resolve, reject) => {
        const req = { method, url, socket: { remoteAddress: "10.0.0.8" },
            headers: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])) };
        const res = { statusCode: 200, setHeader() {}, end(p) { resolve({ status: this.statusCode, body: p ? JSON.parse(p) : null }); } };
        app.handleRequest(req, res, body ? Buffer.from(JSON.stringify(body)) : Buffer.alloc(0)).catch(reject);
    });
}

/** SIREN valide : 8 chiffres + clé de Luhn */
function siren(base) {
    for (let k = 0; k <= 9; k++) if (isValidSiren(`${base}${k}`)) return `${base}${k}`;
    throw new Error("pas de clé");
}
const SIREN_ASSUREUR = siren("55210005");
const bearer = (uid) => ({ Authorization: `Bearer ${signSovereignJwt({ uid, role: "user", username: "U" })}` });

function annuaire(company) {
    return jest.fn(async () => ({ ok: true, json: async () => ({ results: company ? [company] : [] }) }));
}
const ASSUREUR = { siren: SIREN_ASSUREUR, nom_complet: "MUTUELLE TEST", etat_administratif: "A", activite_principale: "65.12Z",
    siege: { adresse: "1 RUE DU TEST 75001 PARIS", code_postal: "75001", libelle_commune: "PARIS" } };

async function appAvecAccident(fetchFn = annuaire(ASSUREUR)) {
    const app = createSovereignApp({ insurerFetch: fetchFn });
    const pilote = crypto.randomUUID();
    const assureur = crypto.randomUUID();
    const sessionId = crypto.randomUUID();
    await app.store.insertTelemetrySession({ sessionId, uid: pilote, hardwareId: "BB50V1-A01", isCrashReport: true,
        impactTimestamp: 1730000101, frameCount: 600, merkleVerified: true, merkleRootHex: "a".repeat(64), ecdsaVerified: true,
        wormStoragePath: "x", wormSha256Hex: "b".repeat(64), sealedAt: new Date().toISOString() });
    return { app, pilote, assureur, sessionId, fetchFn };
}

describe("Vérification SIREN", () => {
    test("clé de Luhn et numéro de TVA", () => {
        expect(isValidSiren(SIREN_ASSUREUR)).toBe(true);
        expect(isValidSiren("123456789")).toBe(false);
        expect(isValidSiren("12345678")).toBe(false);
        expect(frVatNumber(SIREN_ASSUREUR)).toMatch(new RegExp(`^FR\\d{2}${SIREN_ASSUREUR}$`));
    });

    test("assureur actif enregistré ; entreprise hors assurance refusée ; annuaire en panne = 503", async () => {
        const { app, assureur } = await appAvecAccident();
        expect((await call(app, "GET", "/api/v1/insurer/profile", null, bearer(assureur))).body).toEqual({ registered: false });
        const ok = await call(app, "POST", "/api/v1/insurer/profile", { siren: SIREN_ASSUREUR, billingEmail: "Factures@Mutuelle.fr" }, bearer(assureur));
        expect(ok.status).toBe(200);
        expect(ok.body).toMatchObject({ name: "MUTUELLE TEST", nafLabel: "Autres assurances" });
        expect((await call(app, "GET", "/api/v1/insurer/profile", null, bearer(assureur))).body)
            .toMatchObject({ registered: true, siren: SIREN_ASSUREUR, billingEmail: "factures@mutuelle.fr" });

        const boulangerie = await appAvecAccident(annuaire({ ...ASSUREUR, activite_principale: "10.71C" }));
        expect((await call(boulangerie.app, "POST", "/api/v1/insurer/profile", { siren: SIREN_ASSUREUR, billingEmail: "a@b.fr" },
            bearer(boulangerie.assureur))).status).toBe(403);
        const panne = await appAvecAccident(jest.fn(async () => { throw new Error("réseau"); }));
        expect((await call(panne.app, "POST", "/api/v1/insurer/profile", { siren: SIREN_ASSUREUR, billingEmail: "a@b.fr" },
            bearer(panne.assureur))).status).toBe(503);
        expect((await call(app, "POST", "/api/v1/insurer/profile", { siren: "123456789", billingEmail: "a@b.fr" }, bearer(assureur))).status).toBe(400);
        expect((await call(app, "POST", "/api/v1/insurer/profile", { siren: SIREN_ASSUREUR, billingEmail: "pas-un-email" }, bearer(assureur))).status).toBe(400);
    });
});

describe("Dossier pour l'assureur", () => {
    test("le pilote voit ses accidents signés et ouvre un dossier ; l'assureur ne voit qu'un aperçu", async () => {
        const { app, pilote, assureur, sessionId } = await appAvecAccident();
        const crashes = await call(app, "GET", "/api/v1/telemetry/crashes", null, bearer(pilote));
        expect(crashes.body.crashes).toEqual([expect.objectContaining({ sessionId, impactTimestamp: 1730000101 })]);
        expect((await call(app, "GET", "/api/v1/telemetry/crashes", null, bearer(assureur))).body.crashes).toEqual([]);

        const cree = await call(app, "POST", "/api/v1/litigation/cases", { sessionId }, bearer(pilote));
        expect(cree.status).toBe(201);
        expect(cree.body.caseCode).toMatch(/^LITIGE-[A-HJ-NP-Z2-9]{4}(-[A-HJ-NP-Z2-9]{4}){3}$/);

        const vu = await call(app, "GET", `/api/v1/insurer/cases/${cree.body.caseCode}`, null, bearer(assureur));
        expect(vu.body).toEqual({ caseCode: cree.body.caseCode, expiresAt: cree.body.expiresAt,
            impactAt: new Date(1730000101 * 1000).toISOString(), receivedAt: expect.any(String), signedByUnit: true, frameCount: 600,
            paid: false });
        expect(JSON.stringify(vu.body)).not.toContain(pilote);
        expect((await call(app, "GET", "/api/v1/insurer/cases/LITIGE-AAAA-AAAA-AAAA-AAAA", null, bearer(assureur))).status).toBe(404);
        expect((await call(app, "GET", `/api/v1/insurer/cases/${cree.body.caseCode}`)).status).toBe(401);
    });

    test("boîtier sans signal GPS (temps depuis l'allumage) : pas de fausse date de 1970", async () => {
        const { app, pilote, assureur } = await appAvecAccident();
        const sessionId = crypto.randomUUID();
        await app.store.insertTelemetrySession({ sessionId, uid: pilote, hardwareId: "BB50V1-A01", isCrashReport: true,
            impactTimestamp: 5400, frameCount: 10, merkleVerified: true, merkleRootHex: "e".repeat(64), ecdsaVerified: true,
            wormStoragePath: "x", wormSha256Hex: "f".repeat(64), sealedAt: "2026-12-11T10:00:00.000Z" });
        const { body } = await call(app, "POST", "/api/v1/litigation/cases", { sessionId }, bearer(pilote));
        const vu = await call(app, "GET", `/api/v1/insurer/cases/${body.caseCode}`, null, bearer(assureur));
        expect(vu.body).toMatchObject({ impactAt: null, receivedAt: "2026-12-11T10:00:00.000Z" });
    });

    test("pas de dossier sur l'accident d'un autre, ni sans accident", async () => {
        const { app, assureur, sessionId } = await appAvecAccident();
        expect((await call(app, "POST", "/api/v1/litigation/cases", { sessionId }, bearer(assureur))).status).toBe(404);
        expect((await call(app, "POST", "/api/v1/litigation/cases", {}, bearer(assureur))).status).toBe(404);
    });

    test("le dossier n'est plus lisible après 72 h, et la purge l'efface", async () => {
        const { app, pilote, assureur, sessionId } = await appAvecAccident();
        const { body } = await call(app, "POST", "/api/v1/litigation/cases", { sessionId }, bearer(pilote));
        const plusTard = Date.now() + 73 * 3600 * 1000;
        const vrai = Date.now;
        Date.now = () => plusTard;
        try {
            expect((await call(app, "GET", `/api/v1/insurer/cases/${body.caseCode}`, null, bearer(assureur))).status).toBe(404);
        } finally {
            Date.now = vrai;
        }
        await app.store.purgeExpiredProofs(plusTard);
        Date.now = () => Date.parse(body.expiresAt) - 1000;
        try {
            expect((await call(app, "GET", `/api/v1/insurer/cases/${body.caseCode}`, null, bearer(assureur))).status).toBe(404);
        } finally {
            Date.now = vrai;
        }
    });

    test("RGPD : entreprise et dossiers dans l'export, puis effacés avec le compte", async () => {
        const { app, pilote, sessionId } = await appAvecAccident();
        await app.store.createUser({ uid: pilote, email: "p@test.fr", username: "Pilote", passwordHash: "!" });
        await app.store.saveInsurerProfile(pilote, { siren: SIREN_ASSUREUR, name: "X", naf: "65.12Z", nafLabel: "Y", billingEmail: "p@test.fr" });
        const { body } = await call(app, "POST", "/api/v1/litigation/cases", { sessionId }, bearer(pilote));
        // Droit d'accès (art. 15) : l'export contient l'entreprise et les dossiers
        const exp = await app.store.exportUserData(pilote);
        expect(exp.insurerProfile).toMatchObject({ siren: SIREN_ASSUREUR, billingEmail: "p@test.fr" });
        expect(exp.litigationCases).toEqual([{ caseCode: body.caseCode, sessionId, createdAt: expect.any(String), expiresAt: body.expiresAt }]);
        await app.store.anonymizeUser(pilote);
        expect(await app.store.getInsurerProfile(pilote)).toBeNull();
        expect(await app.store.getLitigationCase(body.caseCode)).toBeNull();
    });
});
