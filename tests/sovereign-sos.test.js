/**
 * @jest-environment node
 *
 * Alerte SOS du serveur souverain : SMS réels par OVHcloud (sovereign-core/server/sms-ovh.js).
 * Avant (Firebase), les SMS étaient déposés dans une file que rien ne lisait : aucun n'est jamais
 * parti, alors que l'appli annonçait « Ange(s) Gardien(s) notifiés par SMS ».
 */
const crypto = require("crypto");
const { createSovereignApp } = require("../sovereign-core/server/index");
const { signSovereignJwt } = require("../sovereign-core/server/crypto-auth");
const { createOvhSmsClient, normalizeMobile, toSmsText, ovhSignature, OVH_API } = require("../sovereign-core/server/sms-ovh");

function invoke(app, method, url, body, headers = {}) {
    return new Promise((resolve, reject) => {
        const raw = body ? Buffer.from(JSON.stringify(body), "utf8") : Buffer.alloc(0);
        const req = { method, url, headers: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])) };
        const res = {
            statusCode: 200,
            setHeader() {},
            end(payload) { resolve({ status: this.statusCode, body: payload ? JSON.parse(payload) : null }); },
        };
        app.handleRequest(req, res, raw).catch(reject);
    });
}

const LILLE = { lat: 50.6292, lng: 3.0573, accuracy: 12 };
const auth = (uid) => ({ Authorization: `Bearer ${signSovereignJwt({ uid, role: "user", username: uid })}` });

function fakeSms(answer) {
    const calls = [];
    return {
        calls,
        async send(job) {
            calls.push(job);
            if (answer instanceof Error) throw answer;
            return answer || { validReceivers: job.receivers, invalidReceivers: [], ids: [1] };
        },
    };
}

function makeApp(smsClient) {
    return createSovereignApp({ users: [{ uid: "pilote1" }, { uid: "pilote2" }], smsClient });
}

describe("Numéros et texte des SMS", () => {
    test("seuls les mobiles français et belges sont acceptés, au format international", () => {
        expect(normalizeMobile("06 12 34 56 78")).toBe("+33612345678");
        expect(normalizeMobile("07.12.34.56.78")).toBe("+33712345678");
        expect(normalizeMobile("+33 6 12 34 56 78")).toBe("+33612345678");
        expect(normalizeMobile("0033612345678")).toBe("+33612345678");
        for (const n of ["+32 470 12 34 56", "0032470123456", "+32 (0)470 12 34 56"]) {
            expect(normalizeMobile(n)).toBe("+32470123456");
        }
        // Fixe belge, surtaxé belge, « 04… » sans indicatif (fixe en France), autre pays
        const refuses = ["0112345678", "0899123456", "+3225123456", "+32903123456", "0470123456", "+447700900123", "06123", "abc"];
        for (const n of [...refuses, "", null]) {
            expect(normalizeMobile(n)).toBeNull();
        }
        // L'appli refuse les mêmes saisies que le serveur
        const source = require("fs").readFileSync(require("path").join(__dirname, "../src/js/sos-alert.js"), "utf8");
        const regle = new RegExp(source.match(/!\/(\^.+\$)\/\.test/)[1]);
        for (const n of [...refuses, "0612345678", "+32470123456", "0032470123456"]) {
            expect(regle.test(n)).toBe(normalizeMobile(n) !== null);
        }
    });

    test("texte sans accents (SMS standard)", () => {
        expect(toSmsText("Chuté à Lille — précision")).toBe("Chute a Lille  precision");
    });
});

describe("Client SMS OVHcloud", () => {
    test("requête signée comme l'exige l'API OVHcloud, sans mention STOP, priorité haute", async () => {
        let seen;
        const fetchImpl = async (url, init) => {
            seen = { url, init };
            return { ok: true, status: 200, text: async () => JSON.stringify({ validReceivers: ["+33612345678"], invalidReceivers: [], ids: [42] }) };
        };
        const client = createOvhSmsClient({
            appKey: "AK", appSecret: "AS", consumerKey: "CK", serviceName: "sms-ab123-1", fetchImpl, now: () => 1_700_000_000_000,
        });
        const out = await client.send({ receivers: ["+33612345678"], message: "Alerte é" });
        expect(out.validReceivers).toEqual(["+33612345678"]);
        expect(seen.url).toBe(`${OVH_API}/sms/sms-ab123-1/jobs`);
        const job = JSON.parse(seen.init.body);
        expect(job).toMatchObject({ message: "Alerte e", priority: "high", noStopClause: true, senderForResponse: true });
        const h = seen.init.headers;
        expect(h["X-Ovh-Application"]).toBe("AK");
        expect(h["X-Ovh-Timestamp"]).toBe("1700000000");
        const attendu = "$1$" + crypto.createHash("sha1").update(["AS", "CK", "POST", seen.url, seen.init.body, "1700000000"].join("+")).digest("hex");
        expect(h["X-Ovh-Signature"]).toBe(attendu);
        expect(ovhSignature({ appSecret: "AS", consumerKey: "CK", method: "POST", url: seen.url, body: seen.init.body, timestamp: "1700000000" })).toBe(attendu);
    });

    test("un refus d'OVHcloud est une erreur, jamais un succès", async () => {
        const fetchImpl = async () => ({ ok: false, status: 403, text: async () => JSON.stringify({ message: "Not enough credits" }) });
        const client = createOvhSmsClient({ appKey: "a", appSecret: "b", consumerKey: "c", serviceName: "s", fetchImpl });
        await expect(client.send({ receivers: ["+33612345678"], message: "x" })).rejects.toThrow(/Not enough credits/);
    });

    test("configuration incomplète refusée", () => {
        expect(() => createOvhSmsClient({ appKey: "a" })).toThrow(/incomplète/);
    });
});

describe("Route POST /api/v1/sos", () => {
    const body = { ...LILLE, contacts: ["06 12 34 56 78", "+33712345678"], kind: "fall" };

    test("envoie un vrai SMS avec la vraie position et ne compte que les numéros acceptés", async () => {
        const sms = fakeSms();
        const r = await invoke(makeApp(sms), "POST", "/api/v1/sos", body, auth("pilote1"));
        expect(r.status).toBe(200);
        expect(r.body).toEqual({ sent: 2, requested: 2, invalid: 0 });
        expect(sms.calls[0].receivers).toEqual(["+33612345678", "+33712345678"]);
        expect(sms.calls[0].message).toContain("mlat=50.62920&mlon=3.05730");
        expect(sms.calls[0].message).toContain("pilote1 a peut-etre chute");
        expect(sms.calls[0].message).toContain("112");
    });

    test("la santé dit l'état des clés SMS (lu par la veille GitHub)", async () => {
        const app = makeApp(fakeSms());
        app.state.sms = "refusees";
        expect((await invoke(app, "GET", "/api/v1/health")).body).toMatchObject({ status: "OK", sms: "refusees" });
    });

    test("ancienne position : le SMS dit son âge", async () => {
        const sms = fakeSms();
        await invoke(makeApp(sms), "POST", "/api/v1/sos", { ...body, ageMin: 30 }, auth("pilote1"));
        expect(sms.calls[0].message).toMatch(/Derniere position connue, il y a 30 min( \(precision \d+ m\))? : https:\/\//);
    });

    test("OVHcloud n'accepte aucun numéro : échec (502), sent = 0", async () => {
        const sms = fakeSms({ validReceivers: [], invalidReceivers: ["+33612345678"], ids: [] });
        const r = await invoke(makeApp(sms), "POST", "/api/v1/sos", body, auth("pilote1"));
        expect(r.status).toBe(502);
        expect(r.body.sent).toBe(0);
    });

    test("après une panne, corriger un numéro ne bloque pas l'alerte (3 numéros par jour au plus)", async () => {
        let panne = true;
        const sms = { async send(j) { if (panne) throw new Error("réseau"); return { validReceivers: j.receivers, invalidReceivers: [] }; } };
        const app = makeApp(sms);
        const avec = (contacts) => invoke(app, "POST", "/api/v1/sos", { ...LILLE, contacts, kind: "manual" }, auth("pilote1"));
        expect((await avec(["0611111111", "0622222222", "0633333333"])).status).toBe(502);
        panne = false;
        expect((await avec(["0611111111", "0622222222", "0644444444"])).body.sent).toBe(3);
        // Après un envoi réussi, la limite reste : un 4e numéro différent est refusé
        expect((await avec(["0655555555"])).body.error).toMatch(/numéros différents/);
    });

    test("panne d'OVHcloud : échec (502) et consigne d'appeler le 112", async () => {
        const r = await invoke(makeApp(fakeSms(new Error("réseau"))), "POST", "/api/v1/sos", body, auth("pilote1"));
        expect(r.status).toBe(502);
        expect(r.body).toMatchObject({ sent: 0 });
        expect(r.body.error).toMatch(/112/);
    });

    test("SMS non configurés : 503, rien n'est annoncé comme envoyé", async () => {
        const r = await invoke(makeApp(null), "POST", "/api/v1/sos", body, auth("pilote1"));
        expect(r.status).toBe(503);
        expect(r.body.sent).toBe(0);
    });

    test("sans connexion : refusé (personne ne peut envoyer des SMS à nos frais)", async () => {
        const sms = fakeSms();
        const r = await invoke(makeApp(sms), "POST", "/api/v1/sos", body);
        expect(r.status).toBe(401);
        expect(sms.calls).toHaveLength(0);
    });

    test("position ou numéros invalides : refusé avant tout envoi", async () => {
        const sms = fakeSms();
        const app = makeApp(sms);
        for (const bad of [
            { ...body, lat: 200 },
            { ...body, lat: null },
            { ...body, contacts: [] },
            { ...body, contacts: ["0899123456"] },
            { ...body, contacts: ["0612345678", "0612345679", "0612345670", "0612345671"] },
            { ...body, kind: "test" },
        ]) {
            expect((await invoke(app, "POST", "/api/v1/sos", bad, auth("pilote1"))).status).toBe(400);
        }
        expect(sms.calls).toHaveLength(0);
    });

    test("sans GPS : le SMS part et dit que la position est inconnue", async () => {
        const sms = fakeSms();
        expect((await invoke(makeApp(sms), "POST", "/api/v1/sos", { contacts: body.contacts, kind: "fall" }, auth("pilote1"))).status).toBe(200);
        expect(sms.calls[0].message).toMatch(/Position inconnue/);
        expect(sms.calls[0].message).not.toMatch(/openstreetmap|undefined|NaN/);
    });

    test("même alerte renvoyée (réponse perdue) : pas de second SMS ; après une panne, elle repart", async () => {
        const sms = fakeSms();
        const app = makeApp(sms);
        const envoyer = (id, qui = "pilote1") => invoke(app, "POST", "/api/v1/sos", { ...body, id }, auth(qui));
        const premiere = await envoyer("1");
        for (let i = 0; i < 5; i++) expect(await envoyer("1")).toEqual(premiere);
        expect(sms.calls).toHaveLength(1);
        await envoyer("2");
        await envoyer("1", "pilote2");
        expect(sms.calls).toHaveLength(3);

        const reponses = [new Error("panne"), { validReceivers: ["+33612345678"], invalidReceivers: [] }];
        const enPanne = makeApp({ send: async () => { const r = reponses.shift(); if (r instanceof Error) throw r; return r; } });
        expect((await invoke(enPanne, "POST", "/api/v1/sos", { ...body, id: "1" }, auth("pilote1"))).status).toBe(502);
        expect((await invoke(enPanne, "POST", "/api/v1/sos", { ...body, id: "1" }, auth("pilote1"))).status).toBe(200);
    });

    test("au plus 3 alertes par 10 minutes et par pilote", async () => {
        const sms = fakeSms();
        const app = makeApp(sms);
        for (let i = 0; i < 3; i++) expect((await invoke(app, "POST", "/api/v1/sos", body, auth("pilote1"))).status).toBe(200);
        const r = await invoke(app, "POST", "/api/v1/sos", body, auth("pilote1"));
        expect(r.status).toBe(429);
        expect(r.body.error).toMatch(/112/);
        expect((await invoke(app, "POST", "/api/v1/sos", body, auth("pilote2"))).status).toBe(200);
    });

    // Audit du 16/11/2026 (D2) : plafonds sur 24 h, les SMS étant payants et les numéros libres
    describe("plafonds sur 24 heures", () => {
        let now;
        beforeEach(() => {
            now = Date.parse("2026-11-16T08:00:00Z");
            jest.spyOn(Date, "now").mockImplementation(() => now);
        });
        afterEach(() => jest.restoreAllMocks());

        test("au plus 10 alertes par pilote sur 24 h, même espacées ; à nouveau possible le lendemain", async () => {
            const sms = fakeSms();
            const app = makeApp(sms);
            for (let i = 0; i < 10; i++) {
                expect((await invoke(app, "POST", "/api/v1/sos", body, auth("pilote1"))).status).toBe(200);
                now += 11 * 60 * 1000; // au-delà de la fenêtre de 10 minutes
            }
            const r = await invoke(app, "POST", "/api/v1/sos", body, auth("pilote1"));
            expect(r.status).toBe(429);
            expect(r.body.error).toMatch(/112/);
            expect(sms.calls).toHaveLength(10);
            now += 24 * 3600 * 1000;
            expect((await invoke(app, "POST", "/api/v1/sos", body, auth("pilote1"))).status).toBe(200);
        });

        test("budget SMS du serveur : au-delà, plus aucun envoi (comptes créés en série), le 112 est proposé", async () => {
            const sms = fakeSms();
            const app = createSovereignApp({
                users: ["a", "b", "c"].map((uid) => ({ uid, createdAt: "2026-01-01T00:00:00Z" })),
                smsClient: sms, sosDailySmsBudget: 4,
            });
            expect((await invoke(app, "POST", "/api/v1/sos", body, auth("a"))).status).toBe(200); // 2 SMS
            expect((await invoke(app, "POST", "/api/v1/sos", body, auth("b"))).status).toBe(200); // 4 SMS
            const r = await invoke(app, "POST", "/api/v1/sos", body, auth("c"));
            expect(r.status).toBe(429);
            expect(r.body).toMatchObject({ sent: 0 });
            expect(r.body.error).toMatch(/112/);
            expect(sms.calls).toHaveLength(2);
            now += 24 * 3600 * 1000;
            expect((await invoke(app, "POST", "/api/v1/sos", body, auth("c"))).status).toBe(200);
        });

        // Audit du 23/11/2026 : des comptes créés en série ne doivent pas priver les vrais SOS
        test("comptes de moins de 24 h : 10 % du budget, le reste reste aux pilotes installés", async () => {
            const sms = fakeSms();
            const fresh = new Date(now).toISOString();
            const app = createSovereignApp({
                users: [{ uid: "new1", createdAt: fresh }, { uid: "new2", createdAt: fresh },
                    { uid: "ancien", createdAt: "2026-01-01T00:00:00Z" }],
                smsClient: sms, sosDailySmsBudget: 20,
            });
            expect((await invoke(app, "POST", "/api/v1/sos", body, auth("new1"))).status).toBe(200); // 2 SMS = 10 %
            const r = await invoke(app, "POST", "/api/v1/sos", body, auth("new2"));
            expect(r.status).toBe(429);
            expect(r.body.error).toMatch(/112/);
            expect((await invoke(app, "POST", "/api/v1/sos", body, auth("ancien"))).status).toBe(200);
        });

        test("un pilote n'alerte pas plus de 3 numéros différents sur 24 h", async () => {
            const sms = fakeSms();
            const app = createSovereignApp({ users: [{ uid: "p", createdAt: "2026-01-01T00:00:00Z" }], smsClient: sms });
            const send = (contacts) => invoke(app, "POST", "/api/v1/sos", { ...LILLE, contacts }, auth("p"));
            expect((await send(["0612345671", "0612345672", "0612345673"])).status).toBe(200);
            now += 11 * 60 * 1000;
            expect((await send(["0612345671"])).status).toBe(200); // mêmes proches : toujours possible
            now += 11 * 60 * 1000;
            const r = await send(["0612345674"]);
            expect(r.status).toBe(429);
            expect(r.body.error).toMatch(/112/);
            expect(sms.calls).toHaveLength(2);
        });

        test("erreur d'OVHcloud qui cite le numéro : le journal ne le garde pas", async () => {
            const logs = jest.spyOn(console, "error").mockImplementation(() => {});
            const app = createSovereignApp({ users: [{ uid: "p", createdAt: "2026-01-01T00:00:00Z" }],
                smsClient: fakeSms(new Error("Invalid receiver +33612345671 (06 12 34 56 71)")) });
            expect((await invoke(app, "POST", "/api/v1/sos", { ...LILLE, contacts: ["0612345671"] }, auth("p"))).status).toBe(502);
            const ecrit = logs.mock.calls.flat().join(" ");
            logs.mockRestore();
            expect(ecrit).toMatch(/Envoi impossible/);
            expect(ecrit).not.toMatch(/612345671|12 34 56 71/);
        });

        test("les numéros alertés sont oubliés 24 h après (politique de confidentialité : 25 h au plus)", async () => {
            const app = createSovereignApp({ users: [{ uid: "p", createdAt: "2026-01-01T00:00:00Z" }], smsClient: fakeSms() });
            expect((await invoke(app, "POST", "/api/v1/sos", { ...LILLE, contacts: ["0612345671", "0612345672"] }, auth("p"))).status).toBe(200);
            expect(app.purgeSosMemory(now)).toBe(2);
            expect(app.purgeSosMemory(now + 24 * 3600 * 1000 - 1)).toBe(2);
            expect(app.purgeSosMemory(now + 24 * 3600 * 1000)).toBe(0);
        });

        // Attaque simulée du 05/12/2026 : des comptes de plus de 24 h vidaient tout le budget
        test("le dernier tiers du budget reste à la première alerte du jour des comptes de plus de 7 jours", async () => {
            const sms = fakeSms();
            const troisJours = new Date(now - 3 * 24 * 3600 * 1000).toISOString();
            const app = createSovereignApp({
                users: [...["bot1", "bot2", "bot3"].map((uid) => ({ uid, createdAt: troisJours })),
                    { uid: "ancien", createdAt: "2026-01-01T00:00:00Z" }],
                smsClient: sms, sosDailySmsBudget: 6,
            });
            expect((await invoke(app, "POST", "/api/v1/sos", body, auth("bot1"))).status).toBe(200); // 2 SMS
            expect((await invoke(app, "POST", "/api/v1/sos", body, auth("bot2"))).status).toBe(200); // 4 SMS
            expect((await invoke(app, "POST", "/api/v1/sos", body, auth("bot3"))).status).toBe(429); // réserve
            expect((await invoke(app, "POST", "/api/v1/sos", body, auth("ancien"))).status).toBe(200); // 6 SMS
            expect(sms.calls).toHaveLength(3);
        });

        // Surveillance du budget SMS (18/12/2026)
        test("à la moitié du budget, un seul SMS d'alerte par 24 h au numéro d'administration", async () => {
            const sms = fakeSms();
            const app = createSovereignApp({
                users: ["a", "b", "c"].map((uid) => ({ uid, createdAt: "2026-01-01T00:00:00Z" })),
                smsClient: sms, sosDailySmsBudget: 8, sosAdminPhone: "06 99 99 99 99",
            });
            const alertes = () => sms.calls.filter((c) => c.receivers[0] === "+33699999999");
            await invoke(app, "POST", "/api/v1/sos", body, auth("a")); // 2 SMS sur 8
            expect(alertes()).toHaveLength(0);
            await invoke(app, "POST", "/api/v1/sos", body, auth("b")); // 4 sur 8
            await invoke(app, "POST", "/api/v1/sos", body, auth("c")); // 6 sur 8
            expect(alertes()).toHaveLength(1);
            expect(alertes()[0].message).toContain("4 SMS sur 8");
        });

        test("au plus 20 inscriptions par jour depuis une même adresse", async () => {
            const app = makeApp(fakeSms());
            const inscrire = (i) => invoke(app, "POST", "/api/v1/auth/register",
                { email: `p${i}@exemple.fr`, username: `pilote-n${i}`, password: "MonChatDort!?" });
            for (let i = 0; i < 20; i++) {
                expect((await inscrire(i)).status).toBe(201);
                now += 2 * 60 * 1000; // sous la limite des 10 par quart d'heure
            }
            expect((await inscrire(20)).status).toBe(429);
            now += 24 * 3600 * 1000;
            expect((await inscrire(21)).status).toBe(201);
        });

        test("un envoi raté chez OVHcloud ne compte pas : le nouvel essai garde la réserve", async () => {
            let panne = true;
            const sms = {
                async send(job) {
                    if (panne) throw new Error("OVHcloud injoignable");
                    return { validReceivers: job.receivers, invalidReceivers: [] };
                },
            };
            const troisJours = new Date(now - 3 * 24 * 3600 * 1000).toISOString();
            const app = createSovereignApp({
                users: [{ uid: "bot1", createdAt: troisJours }, { uid: "bot2", createdAt: troisJours },
                    { uid: "ancien", createdAt: "2026-01-01T00:00:00Z" }],
                smsClient: sms, sosDailySmsBudget: 6,
            });
            expect((await invoke(app, "POST", "/api/v1/sos", body, auth("ancien"))).status).toBe(502);
            panne = false;
            expect((await invoke(app, "POST", "/api/v1/sos", body, auth("bot1"))).status).toBe(200); // 2 SMS
            expect((await invoke(app, "POST", "/api/v1/sos", body, auth("bot2"))).status).toBe(200); // 4 SMS : hors réserve plein
            expect((await invoke(app, "POST", "/api/v1/sos", body, auth("ancien"))).status).toBe(200); // toujours sa première alerte
        });

        test("un même numéro ne reçoit pas plus de 10 SMS SOS par jour, tous comptes confondus", async () => {
            const sms = fakeSms();
            const app = createSovereignApp({
                users: Array.from({ length: 12 }, (_, i) => ({ uid: `p${i}`, createdAt: "2026-01-01T00:00:00Z" })),
                smsClient: sms,
            });
            const send = (uid, contacts) => invoke(app, "POST", "/api/v1/sos", { ...LILLE, contacts }, auth(uid));
            for (let i = 0; i < 10; i++) expect((await send(`p${i}`, ["0699999999"])).status).toBe(200);
            const r = await send("p10", ["0699999999"]);
            expect(r.status).toBe(429);
            expect(r.body.error).toMatch(/112/);
            // Les autres proches sont toujours prévenus
            expect((await send("p11", ["0699999999", "0611111111"])).body).toMatchObject({ sent: 1, requested: 2 });
            expect(sms.calls[10].receivers).toEqual(["+33611111111"]);
        });
    });

    test("un pseudo ne peut pas glisser une adresse web dans le SMS", async () => {
        const sms = fakeSms();
        const app = createSovereignApp({ users: [{ uid: "p", username: "bit.ly/piege" }], smsClient: sms });
        await invoke(app, "POST", "/api/v1/sos", body, auth("p"));
        expect(sms.calls[0].message).not.toContain("bit.ly");
        expect(sms.calls[0].message).toContain("bitlypiege a peut-etre chute");
    });

    test("compte banni : aucun SMS, le 112 est proposé", async () => {
        const sms = fakeSms();
        const app = createSovereignApp({ users: [{ uid: "p", isBanned: true }], smsClient: sms });
        const r = await invoke(app, "POST", "/api/v1/sos", body, auth("p"));
        expect(r.status).toBe(403);
        expect(r.body.error).toMatch(/112/);
        expect(sms.calls).toHaveLength(0);
    });
});

describe("Jeton SOS : l'alerte part des jours après la connexion", () => {
    const body = { ...LILLE, contacts: ["0612345678"], kind: "fall" };
    const bearer = (t) => ({ Authorization: `Bearer ${t}` });
    const sosJwt = (uid, ttl) => signSovereignJwt({ uid, purpose: "sos" }, ttl === undefined ? {} : { expiresInSec: ttl });

    test("inscription et connexion le donnent, valable 30 jours", async () => {
        const app = makeApp(fakeSms());
        const reg = await invoke(app, "POST", "/api/v1/auth/register", { email: "lea@mon50cc.internal", username: "lea", password: "MonChatDort-1!" });
        expect(reg.status).toBe(201);
        const login = await invoke(app, "POST", "/api/v1/auth/login", { email: "lea@mon50cc.internal", password: "MonChatDort-1!" });
        expect(login.status).toBe(200);
        const claims = JSON.parse(Buffer.from(login.body.sosToken.split(".")[1], "base64url").toString("utf8"));
        expect(claims).toMatchObject({ uid: login.body.uid, purpose: "sos", role: "none" });
        expect(claims.exp - claims.iat).toBe(30 * 24 * 3600);
        expect((await invoke(app, "POST", "/api/v1/sos", body, bearer(reg.body.sosToken))).status).toBe(200);
    });

    test("il n'ouvre QUE l'alerte SOS, jamais une session", async () => {
        const app = makeApp(fakeSms());
        const t = bearer(sosJwt("pilote1"));
        expect((await invoke(app, "POST", "/api/v1/sos", body, t)).status).toBe(200);
        expect((await invoke(app, "POST", "/api/v1/telemetry/upload", {}, t)).status).toBe(401);
        expect((await invoke(app, "POST", "/api/v1/points/transact", {}, t)).status).toBe(401);
        expect((await invoke(app, "DELETE", "/api/v1/rgpd/account", null, t)).status).toBe(401);
    });

    test("un autre jeton à usage particulier (défi d'usine) n'ouvre pas l'alerte", async () => {
        const sms = fakeSms();
        const usine = signSovereignJwt({ uid: "pilote1", purpose: "factory-pop", ctx: {} });
        expect((await invoke(makeApp(sms), "POST", "/api/v1/sos", body, bearer(usine))).status).toBe(401);
        expect(sms.calls).toHaveLength(0);
    });

    test("jeton expiré : refusé", async () => {
        expect((await invoke(makeApp(fakeSms()), "POST", "/api/v1/sos", body, bearer(sosJwt("pilote1", -10)))).status).toBe(401);
    });

    test("renouvellement : nouveau jeton SOS, seulement si le compte existe encore", async () => {
        const app = makeApp(fakeSms());
        const r = await invoke(app, "POST", "/api/v1/auth/sos-token", null, bearer(sosJwt("pilote1")));
        expect(r.status).toBe(200);
        expect((await invoke(app, "POST", "/api/v1/sos", body, bearer(r.body.sosToken))).status).toBe(200);
        expect((await invoke(app, "POST", "/api/v1/auth/sos-token", null, bearer(sosJwt("compte-supprime")))).status).toBe(401);
        expect((await invoke(app, "POST", "/api/v1/auth/sos-token", null, bearer(sosJwt("pilote1", -10)))).status).toBe(401);
        expect((await invoke(app, "POST", "/api/v1/auth/sos-token", null)).status).toBe(401);
    });
});
