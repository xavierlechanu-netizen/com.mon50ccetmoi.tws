/**
 * Points, badges, profil, garages, carnet d'entretien, boutique et classement.
 */
"use strict";

const { StoreError } = require("../store-errors");
const { GarageError } = require("../garages");
const { ShopError } = require("../shop");
const pointsRules = require("../../../functions/api/points-rules");
const { NEXT, goldStatus } = require("../commun");

/** Champs de profil envoyés par l'appli, vérifiés ; null si un seul est invalide ou inconnu. */
function profileChanges(body) {
    const allowed = { brand: 60, model: 60, department: 3, ghostMode: 0 };
    if (!body || typeof body !== "object" || Array.isArray(body)) return null;
    const keys = Object.keys(body);
    if (!keys.length || keys.some((k) => !(k in allowed))) return null;
    const out = {};
    for (const k of keys) {
        const v = body[k];
        if (k === "ghostMode") {
            if (typeof v !== "boolean") return null;
            out[k] = v;
            continue;
        }
        if (v === null || v === "") { out[k] = null; continue; }
        // eslint-disable-next-line no-control-regex
        if (typeof v !== "string" || v.trim().length > allowed[k] || /[<>\u0000-\u001f]/.test(v)) return null;
        out[k] = v.trim() || null;
    }
    if (out.department && !/^(0[1-9]|[1-8]\d|9[0-5]|2[AB]|97[1-6])$/.test(out.department)) return null;
    return out;
}

module.exports = function createPointsRoutes({ store, payments, garages, shop, isRateLimited, extractBearerUser, extractPrivilegedUser }) {
    const noteLimit = { maxAttempts: 30, windowMs: 3600 * 1000, hits: new Map() };
    const GARAGE_ROUTES = {
        "GET /api/v1/garages": (u) => garages.publicList(u),
        "GET /api/v1/garage/dashboard": async (u) => {
            if (u) await payments.settlePending(u.uid, "GARAGE_FEE");
            return garages.dashboard(u);
        },
        "PATCH /api/v1/garage/profile": (u, body) => garages.saveProfile(u, body),
        "POST /api/v1/garage/clients": (u, body) => garages.linkClient(u, body),
        "POST /api/v1/garage/maintenance": (u, body) => garages.addGarageLog(u, body),
        "GET /api/v1/maintenance": (u) => garages.pilotCarnet(u),
        "POST /api/v1/maintenance": (u, body) => {
            if (u && isRateLimited(u.uid, noteLimit)) throw new GarageError(429, "Trop d'entretiens notés en une heure. Réessayez plus tard.");
            return garages.addPilotNote(u, body);
        },
        "DELETE /api/v1/maintenance": (u, body, url) => garages.deletePilotNote(u, url.searchParams.get("id")),
        "POST /api/v1/maintenance/code": (u, body) => garages.createCode(u, body),
        "DELETE /api/v1/maintenance/garages": (u, body, url) => garages.revokeGarage(u, url.searchParams.get("garage")),
        // Boutique des points (shop.js)
        "GET /api/v1/shop": (u) => shop.catalog(u),
        "POST /api/v1/shop/buy": (u, body) => shop.buy(u, body),
    };

    return async function handle(req, res, { url, pathname, body }) {
        // 4d. POINTS : même barème, mêmes preuves et mêmes plafonds que le serveur Firebase (points-rules.js)
        if (req.method === "POST" && pathname === "/api/v1/points/transact") {
            const authUser = extractBearerUser(req);
            if (!authUser) {
                res.statusCode = 401;
                res.end(JSON.stringify({ error: "Authentification requise." }));
                return;
            }
            let plan;
            try {
                plan = pointsRules.planTransaction(body, { isAdmin: (await extractPrivilegedUser(req)).role === "admin" });
            } catch (e) {
                if (e instanceof pointsRules.RuleError) {
                    res.statusCode = { "permission-denied": 403, "out-of-range": 400 }[e.code] || 400;
                    res.end(JSON.stringify({ error: e.message }));
                    return;
                }
                throw e;
            }
            if (plan.minAccountDays) {
                const owner = await store.findUserById(authUser.uid);
                if (owner && Date.now() - Date.parse(owner.createdAt) < plan.minAccountDays * 24 * 3600 * 1000) {
                    res.statusCode = 403; // pas 429 : l’appli n’affiche pas d’alerte et réessaiera
                    res.end(JSON.stringify({ error: `Palier accordé quand le compte a au moins ${plan.minAccountDays} jour(s).` }));
                    return;
                }
            }
            try {
                const result = await store.applyPointsTransaction({
                    uid: authUser.uid,
                    action: body.action,
                    reason: body.reason,
                    description: plan.rule.description,
                    amount: plan.amount,
                    unverified: plan.unverified,
                    // « app: » : une clé de l'appli ne peut pas prendre celle d'un achat, d'un parrainage ou d'un paiement
                    idempotencyKey: plan.forcedIdempotencyKey ||
                    (typeof body.idempotencyKey === "string" ? `app:${body.idempotencyKey}`.slice(0, 128) : null),
                    // Pas de body.metadata : jusqu'à 5 Mo par ligne dans un grand livre qu'on ne peut plus effacer.
                    // Le danger ou le palier récompensé est déjà dans la clé (hazard:<id>, milestone:<km>).
                    hazardId: plan.needsHazardCheck ? body.metadata.hazardId : null,
                    checkCaps: (quota) => pointsRules.checkDailyCaps(plan, body.reason, quota),
                });
                res.statusCode = 200;
                res.end(JSON.stringify({ success: true, ...result }));
            } catch (e) {
                if (e instanceof StoreError) {
                    res.statusCode = { USER_NOT_FOUND: 404, BANNED: 403, PROOF_FAILED: 422, CAP_REACHED: 429, INSUFFICIENT_FUNDS: 402 }[e.code] || 400;
                    res.end(JSON.stringify({ error: e.message }));
                    return;
                }
                throw e;
            }
            return;
        }

        // 4d bis. MES POINTS : solde et historique du pilote connecté (remplace getPointsHistory)
        if (req.method === "GET" && pathname === "/api/v1/points") {
            const authUser = extractBearerUser(req);
            const user = authUser ? await store.findUserById(authUser.uid) : null;
            if (!user) {
                res.statusCode = 401;
                res.end(JSON.stringify({ error: "Authentification requise." }));
                return;
            }
            const limit = Math.min(Math.max(Math.floor(Number(url.searchParams.get("limit"))) || 30, 1), 100);
            res.statusCode = 200;
            res.end(JSON.stringify({ balance: user.braveCoins || 0, history: await store.listPointsHistory(user.uid, limit) }));
            return;
        }

        // 4d ter. MES BADGES et trajets déclarés : lecture seule, jamais attribués par l'appli
        if (req.method === "GET" && pathname === "/api/v1/achievements") {
            const authUser = extractBearerUser(req);
            const user = authUser ? await store.findUserById(authUser.uid) : null;
            if (!user) {
                res.statusCode = 401;
                res.end(JSON.stringify({ error: "Authentification requise." }));
                return;
            }
            res.statusCode = 200;
            res.end(JSON.stringify({ achievements: await store.listAchievements(user.uid) }));
            return;
        }

        // 4d quater. MON PROFIL (véhicule, département, mode fantôme). La date d'inscription (offre
        // Fondateur) vient de l'import Firebase et ne se modifie jamais depuis l'appli.
        if (pathname === "/api/v1/profile" && (req.method === "GET" || req.method === "PATCH")) {
            const authUser = extractBearerUser(req);
            const user = authUser ? await store.findUserById(authUser.uid) : null;
            if (!user) {
                res.statusCode = 401;
                res.end(JSON.stringify({ error: "Authentification requise." }));
                return;
            }
            const profile = (await store.getProfile(user.uid)) || { brand: null, model: null, department: null, ghostMode: false, registeredAt: null };
            if (req.method === "PATCH") {
                const changes = profileChanges(body);
                if (!changes) {
                    res.statusCode = 400;
                    res.end(JSON.stringify({ error: "Profil invalide." }));
                    return;
                }
                Object.assign(profile, changes);
                await store.saveProfile(user.uid, profile);
            }
            res.statusCode = 200;
            res.end(JSON.stringify({ profile: { ...profile, ...goldStatus(user) } }));
            return;
        }

        // 4d quinquies. ESPACE GARAGE ET CARNET D'ENTRETIEN (garages.js). Seule la carte des garages
        // partenaires est publique ; tout le reste demande d'être connecté.
        const garageRoute = GARAGE_ROUTES[`${req.method} ${pathname}`];
        if (garageRoute) {
            const authUser = extractBearerUser(req);
            try {
                const result = await garageRoute(authUser, body || {}, url);
                res.statusCode = 200;
                if (pathname === "/api/v1/garages") res.setHeader("Cache-Control", "public, max-age=300");
                res.end(JSON.stringify(result));
            } catch (e) {
                if (e instanceof StoreError) {
                    res.statusCode = { USER_NOT_FOUND: 404, BANNED: 403, INSUFFICIENT_FUNDS: 402 }[e.code] || 400;
                    res.end(JSON.stringify({ error: e.message }));
                    return;
                }
                if (!(e instanceof GarageError) && !(e instanceof ShopError)) throw e;
                res.statusCode = e.status;
                res.end(JSON.stringify({ error: e.message }));
            }
            return;
        }

        // 4e. CLASSEMENT : pseudo + points gagnés
        if (req.method === "GET" && pathname === "/api/v1/leaderboard") {
            if (!extractBearerUser(req)) {
                res.statusCode = 401;
                res.end(JSON.stringify({ error: "Authentification requise." }));
                return;
            }
            res.statusCode = 200;
            res.end(JSON.stringify({ top: await store.topPilots(10) }));
            return;
        }

        return NEXT;
    };
};
