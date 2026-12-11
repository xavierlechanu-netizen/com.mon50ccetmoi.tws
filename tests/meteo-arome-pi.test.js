/**
 * @jest-environment node
 *
 * Météo du trajet (alerte Safe Ride) et bandeau météo : Météo-France AROME PI, via le serveur souverain
 * (sovereign-core/server/meteo-arome-pi.js, route GET /api/v1/meteo/point).
 * Jeux d'essai : vrais fichiers renvoyés par Météo-France le 11/12/2026 autour de Firminy
 * (calcul de 09 h TU, échéance 10 h TU).
 */
const fs = require("fs");
const path = require("path");
const { createSovereignApp } = require("../sovereign-core/server/index");
const { createAromePiService, lireTiff, alertes } = require("../sovereign-core/server/meteo-arome-pi");

const FIX = path.join(__dirname, "fixtures/aromepi");
const tif = (nom) => fs.readFileSync(path.join(FIX, nom));
const FIRMINY = { lat: 45.39, lng: 4.29 };
const T = Date.UTC(2026, 11, 11, 9, 57); // 09:57 TU

function reponse(status, buf = Buffer.alloc(0)) {
    return { status, ok: status >= 200 && status < 300, arrayBuffer: async () => buf };
}

/** Faux Météo-France : rend les vrais fichiers ; runsAbsents : calculs pas encore publiés (404). */
function fauxMeteoFrance({ runsAbsents = [], status = 200, sansVisibilite = false } = {}) {
    const appels = [];
    const fetchImpl = jest.fn(async (url, opts) => {
        appels.push({ url, opts });
        if (status !== 200) return reponse(status);
        if (runsAbsents.some((r) => url.includes(`___${r}`))) return reponse(404);
        if (url.includes("PRECIPITATION_TYPE")) return reponse(200, tif("type-precipitation.tif"));
        if (url.includes("TEMPERATURE__SPECIFIC")) return reponse(200, tif("temperature-air.tif"));
        if (url.includes("TEMPERATURE__GROUND")) return reponse(200, tif("temperature-sol.tif"));
        if (url.includes("VISIBILITY") && !sansVisibilite) return reponse(200, tif("visibilite.tif"));
        if (url.includes("WIND_SPEED_GUST")) return reponse(200, tif("rafales.tif"));
        return reponse(404);
    });
    return { fetchImpl, appels };
}

describe("lecture des fichiers Météo-France", () => {
    test("type de précipitation : 9 points, codes de la table du fichier", () => {
        expect(lireTiff(tif("type-precipitation.tif"))).toEqual([0, 0, 0, 201, 201, 201, 201, 201, 201]);
    });

    test("température de l'air en °C et visibilité en m", () => {
        expect(lireTiff(tif("temperature-air.tif"))[0]).toBeCloseTo(6.92, 2);
        expect(lireTiff(tif("visibilite.tif"))[0]).toBeCloseTo(20000, -1);
    });

    test("température du sol en °C et rafales en m/s", () => {
        const temp = lireTiff(tif("temperature-sol.tif"));
        expect(temp).toHaveLength(9);
        expect(temp[0]).toBeCloseTo(7.63, 2);
        const rafales = lireTiff(tif("rafales.tif"));
        expect(rafales).toHaveLength(9);
        expect(rafales[0]).toBeCloseTo(4.6, 1);
    });

    test("une réponse d'erreur (XML) n'est pas lue comme des données", () => {
        expect(() => lireTiff(Buffer.from("<?xml version=\"1.0\"?><mw:fault/>"))).toThrow(/GeoTIFF/);
    });
});

describe("alertes", () => {
    test("pluie, pluie verglaçante, neige ; codes réservés (201) ignorés", () => {
        expect(alertes({ types: [0, 201], tempSol: [5], rafales: [3] })).toEqual({ isDangerous: false, issues: [] });
        expect(alertes({ types: [1, 0], tempSol: [5], rafales: [3] }).issues).toEqual(["Pluie"]);
        expect(alertes({ types: [3, 5], tempSol: [5], rafales: [3] }).issues).toEqual(["Pluie verglaçante", "Neige"]);
    });

    test("sol à 0 °C ou moins : verglas ; rafales au-delà de 40 km/h", () => {
        expect(alertes({ types: [0], tempSol: [2, 0], rafales: [3] }).issues).toEqual(["Risque de verglas (sol gelé)"]);
        expect(alertes({ types: [0], tempSol: [2], rafales: [12] }).issues).toEqual(["Rafales à 43 km/h"]);
        expect(alertes({ types: [0], tempSol: [2], rafales: [11] }).isDangerous).toBe(false); // 39,6 km/h
    });

    test("visibilité de moins de 1 km (définition du brouillard par Météo-France)", () => {
        expect(alertes({ types: [0], tempSol: [5], rafales: [3], visibilite: [20000, 950] }).issues)
            .toEqual(["Visibilité réduite (moins de 1 km)"]);
        expect(alertes({ types: [0], tempSol: [5], rafales: [3], visibilite: [1000] }).isDangerous).toBe(false);
    });
});

describe("service AROME PI", () => {
    test("Firminy le 11/12/2026 : rien de dangereux, clé dans l'en-tête, jamais dans l'adresse", async () => {
        const { fetchImpl, appels } = fauxMeteoFrance();
        const svc = createAromePiService({ apiKey: "cle-test", fetchImpl, now: () => T, log: { error: jest.fn() } });
        const { body } = await svc.point(FIRMINY.lat, FIRMINY.lng);
        expect(body).toMatchObject({ isDangerous: false, issues: [], source: "Météo-France AROME PI",
            calcul: "2026-12-11T09:00:00Z", validite: "2026-12-11T10:00:00Z", temp: 7, rafales: 21 });
        expect(appels).toHaveLength(5);
        for (const a of appels) {
            expect(a.opts.headers.apikey).toBe("cle-test");
            expect(a.url).not.toContain("cle-test");
            expect(a.url).toContain("___2026-12-11T09.00.00Z");
        }
        expect(appels.find((a) => a.url.includes("WIND")).url).toContain("subset=height(10)");
        expect(appels.find((a) => a.url.includes("WIND")).url).toContain("subset=time(2026-12-11T10:00:00Z)");
        expect(appels.find((a) => a.url.includes("TEMPERATURE__SPECIFIC")).url).toContain("subset=height(2)");
    });

    test("une donnée absente (visibilité sans échéance à +15 min) n'empêche pas les autres", async () => {
        const { fetchImpl } = fauxMeteoFrance({ sansVisibilite: true });
        const svc = createAromePiService({ apiKey: "k", fetchImpl, now: () => T, log: { error: jest.fn() } });
        expect((await svc.point(45.39, 4.29)).body).toMatchObject({ isDangerous: false, temp: 7, rafales: 21 });
    });

    test("calcul de l'heure pas encore publié : celui d'avant, sans redemander pendant 5 min", async () => {
        const { fetchImpl, appels } = fauxMeteoFrance({ runsAbsents: ["2026-12-11T09.00.00Z"] });
        let t = T;
        const svc = createAromePiService({ apiKey: "k", fetchImpl, now: () => t, log: { error: jest.fn() } });
        expect((await svc.point(45.39, 4.29)).body.calcul).toBe("2026-12-11T08:00:00Z");
        expect(appels).toHaveLength(6); // 1 refus (09 h) + 5 données (08 h)
        t += 60 * 1000;
        await svc.point(46.0, 5.0); // autre carré
        expect(appels).toHaveLength(11); // pas de nouvel essai sur 09 h
    });

    test("même carré de 2 km pendant 15 min : une seule série d'appels", async () => {
        const { fetchImpl, appels } = fauxMeteoFrance();
        let t = T;
        const svc = createAromePiService({ apiKey: "k", fetchImpl, now: () => t, log: { error: jest.fn() } });
        await Promise.all([svc.point(45.39, 4.29), svc.point(45.391, 4.291)]);
        t += 14 * 60 * 1000;
        await svc.point(45.39, 4.29);
        expect(appels).toHaveLength(5);
        t += 2 * 60 * 1000;
        await svc.point(45.39, 4.29);
        expect(appels).toHaveLength(10);
    });

    test("au plus 8 nouveaux carrés par minute : au-delà, repli sans appeler Météo-France", async () => {
        const { fetchImpl, appels } = fauxMeteoFrance();
        let t = T;
        const svc = createAromePiService({ apiKey: "k", fetchImpl, now: () => t, log: { error: jest.fn() } });
        for (let i = 0; i < 8; i++) expect((await svc.point(45 + i * 0.1, 4.29)).body.fallback).toBeUndefined();
        expect(appels).toHaveLength(40);
        expect((await svc.point(46, 4.29)).body.fallback).toBe(true);
        expect(appels).toHaveLength(40);
        expect((await svc.point(45, 4.29)).body.fallback).toBeUndefined(); // carré déjà connu : servi de la mémoire
        t += 60 * 1000;
        expect((await svc.point(46, 4.29)).body.fallback).toBeUndefined();
    });

    test("connexion refusée une fois : nouvel essai, la météo arrive quand même", async () => {
        const { fetchImpl } = fauxMeteoFrance();
        let refus = 1;
        const svc = createAromePiService({ apiKey: "k", now: () => T, log: { error: jest.fn() },
            fetchImpl: (url, o) => (refus-- > 0 ? Promise.reject(new TypeError("fetch failed")) : fetchImpl(url, o)) });
        expect((await svc.point(45.39, 4.29)).body).toMatchObject({ temp: 7, rafales: 21 });
    });

    test("échec gardé 1 min : pas de nouvel appel à chaque demande pendant une panne", async () => {
        const { fetchImpl, appels } = fauxMeteoFrance({ status: 500 });
        let t = T;
        const svc = createAromePiService({ apiKey: "k", fetchImpl, now: () => t, log: { error: jest.fn() } });
        await svc.point(45.39, 4.29);
        const n = appels.length;
        t += 30 * 1000;
        expect((await svc.point(45.39, 4.29)).body.fallback).toBe(true);
        expect(appels).toHaveLength(n);
        t += 31 * 1000;
        await svc.point(45.39, 4.29);
        expect(appels.length).toBeGreaterThan(n);
    });

    test("clé refusée : repli, et ni clé ni position dans le journal", async () => {
        const { fetchImpl } = fauxMeteoFrance({ status: 403 });
        const log = { error: jest.fn() };
        const svc = createAromePiService({ apiKey: "cle-secrete", fetchImpl, now: () => T, log });
        const { body } = await svc.point(45.39, 4.29);
        expect(body).toMatchObject({ fallback: true, isDangerous: false, issues: [] });
        const ecrit = JSON.stringify(log.error.mock.calls);
        expect(ecrit).toMatch(/403/);
        expect(ecrit).not.toMatch(/cle-secrete|45\.39|4\.29/);
    });

    test("sans clé : repli, aucun appel ; hors du domaine du modèle : rien à signaler", async () => {
        const { fetchImpl } = fauxMeteoFrance();
        const sansCle = createAromePiService({ apiKey: "", fetchImpl });
        expect((await sansCle.point(45.39, 4.29)).body.fallback).toBe(true);
        const svc = createAromePiService({ apiKey: "k", fetchImpl });
        expect((await svc.point(40.7, -74)).body).toEqual({ isDangerous: false, issues: [], horsZone: true });
        expect(fetchImpl).not.toHaveBeenCalled();
    });
});

function invoke(app, url) {
    return new Promise((resolve, reject) => {
        const req = { method: "GET", url, headers: {}, socket: { remoteAddress: "203.0.113.7" } };
        const res = {
            statusCode: 200,
            setHeader() {},
            end(payload) { resolve({ status: this.statusCode, body: payload ? JSON.parse(payload) : null }); },
        };
        app.handleRequest(req, res, Buffer.alloc(0)).catch(reject);
    });
}

describe("route GET /api/v1/meteo/point", () => {
    const meteoPoint = { point: jest.fn(async (lat, lng) => ({ body: { isDangerous: true, issues: ["Pluie"], lat, lng } })) };
    const app = createSovereignApp({ meteoPoint });

    test("publique, sans compte ; position transmise au service", async () => {
        const r = await invoke(app, "/api/v1/meteo/point?lat=45.39&lng=4.29");
        expect(r.status).toBe(200);
        expect(r.body).toEqual({ isDangerous: true, issues: ["Pluie"], lat: 45.39, lng: 4.29 });
    });

    test("position invalide : 400, sans appel au service", async () => {
        meteoPoint.point.mockClear();
        for (const q of ["", "?lat=abc&lng=4", "?lat=95&lng=4", "?lat=45&lng=200"]) {
            expect((await invoke(app, "/api/v1/meteo/point" + q)).status).toBe(400);
        }
        expect(meteoPoint.point).not.toHaveBeenCalled();
    });
});
