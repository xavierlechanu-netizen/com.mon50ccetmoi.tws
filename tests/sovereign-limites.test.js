/**
 * @jest-environment node
 *
 * Journal d'audit, droits d'un admin écarté et limite générale des demandes (audit du 30/12/2026).
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createSovereignApp } = require("../sovereign-core/server/index");
const { signSovereignJwt } = require("../sovereign-core/server/crypto-auth");

const createdAt = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString();
const user = (uid, role, extra) => ({ uid, email: `${uid}@ex.fr`, username: uid, passwordHash: "x", role, createdAt, ...extra });
let app;
let wormDir;

beforeEach(() => {
    wormDir = fs.mkdtempSync(path.join(os.tmpdir(), "mon50cc-limites-"));
    app = createSovereignApp({
        wormDir, trustProxy: true,
        smsClient: { send: async ({ receivers }) => ({ validReceivers: receivers, invalidReceivers: [] }) },
        users: [user("pilote", "user"), user("admin", "admin"), user("suspendu", "admin", { isBanned: true })],
    });
});
afterEach(() => fs.rmSync(wormDir, { recursive: true, force: true }));

function call(method, url, { uid, role = "user", body, xff = "203.0.113.1" } = {}) {
    const headers = { "x-forwarded-for": xff };
    if (uid) headers.authorization = `Bearer ${signSovereignJwt({ uid, role })}`;
    return new Promise((resolve, reject) => {
        const res = { statusCode: 200, setHeader() {}, end(p) { resolve({ status: this.statusCode, body: p ? JSON.parse(p) : null }); } };
        app.handleRequest({ method, url, headers, socket: { remoteAddress: "10.0.0.1" } }, res,
            Buffer.from(body ? JSON.stringify(body) : "")).catch(reject);
    });
}
const statuses = async (n, ...args) => {
    const out = [];
    for (let i = 0; i < n; i++) out.push((await call(...args)).status);
    return out;
};

test("un admin suspendu ou supprimé perd ses droits tout de suite, même avec un jeton encore valable", async () => {
    expect((await call("GET", "/api/v1/admin/audit", { uid: "admin", role: "admin" })).status).toBe(200);
    expect((await call("GET", "/api/v1/admin/audit", { uid: "suspendu", role: "admin" })).status).toBe(403);
    expect((await call("GET", "/api/v1/admin/audit", { uid: "supprime", role: "admin" })).status).toBe(403);
});

test("un compte ne peut pas remplir le journal d'audit", async () => {
    expect(await statuses(50, "GET", "/api/v1/admin/blackbox/units", { uid: "pilote" })).toEqual(Array(50).fill(403));
    expect(await app.store.listAudit({ limit: 1000 })).toHaveLength(20);
    const patch = await statuses(25, "PATCH", "/api/v1/rgpd/account", { uid: "pilote", body: { leaderboardVisible: true } });
    expect(patch.filter((s) => s === 200)).toHaveLength(20);
    expect(await app.store.listAudit({ limit: 1000 })).toHaveLength(40);
});

test("limite générale par compte et par adresse ; le SOS passe toujours", async () => {
    const lectures = await statuses(201, "GET", "/api/v1/leaderboard", { uid: "pilote" });
    expect(lectures.indexOf(429)).toBe(200);
    const sos = await call("POST", "/api/v1/sos", { uid: "pilote", body: { lat: 45, lng: 4, contacts: ["0611223344"] } });
    expect(sos).toMatchObject({ status: 200, body: { sent: 1 } });
    expect((await call("POST", "/api/v1/auth/sos-token", { uid: "pilote" })).status).toBe(200);

    expect((await statuses(901, "GET", "/api/v1/garages")).indexOf(429)).toBe(900);
    // Seule compte l'adresse ajoutée en dernier par Caddy, pas ce que le client écrit devant
    expect((await call("GET", "/api/v1/garages", { xff: "1.2.3.4, 203.0.113.1" })).status).toBe(429);
    expect((await call("GET", "/api/v1/garages", { xff: "203.0.113.2" })).status).toBe(200);
});

test("itinéraires : 120 accords par adresse en 10 min, puis 429 ; la recherche a son propre compte", async () => {
    const r = await statuses(121, "GET", "/api/v1/limite/itineraire");
    expect([r.indexOf(204), r.indexOf(429)]).toEqual([0, 120]);
    expect((await call("GET", "/api/v1/limite/recherche")).status).toBe(204);
    expect((await call("GET", "/api/v1/limite/itineraire", { xff: "203.0.113.9" })).status).toBe(204);
});

test("santé demandée en rafale : une seule question à la base", async () => {
    let pings = 0;
    app.store.ping = async () => { pings++; await new Promise((r) => setTimeout(r, 20)); };
    const r = await Promise.all(Array.from({ length: 50 }, () => call("GET", "/api/v1/health")));
    expect(r.every((x) => x.status === 200)).toBe(true);
    expect(pings).toBe(1);
});
