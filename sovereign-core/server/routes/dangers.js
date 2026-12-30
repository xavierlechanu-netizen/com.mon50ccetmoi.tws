/**
 * Dangers de la route : signaler, lister, voter.
 */
"use strict";

const { NEXT, isLat, isLng, TRUSTED_ACCOUNT_MS } = require("../commun");

const HAZARD_TYPES = ["pothole", "accident", "police", "roadwork", "obstacle", "weather", "other"];
const HAZARDS_PER_DAY = 30;
const HAZARD_MAX_AGE_MS = 24 * 3600 * 1000; // au-delà, un danger n'est plus montré…
const CONFIRMED_HAZARD_MAX_AGE_MS = 7 * HAZARD_MAX_AGE_MS; // …sauf défaut de la route signalé par deux pilotes
const POTHOLE_MAX_AGE_MS = 30 * HAZARD_MAX_AGE_MS; // …et nid-de-poule, qui ne se rebouche pas en un jour
/** Type affiché par l'appli (« Route Dégradée », « animal »…) : texte court, sans balise. */
const isAppType = (v) => typeof v === "string" && v.length <= 40 && /^[\p{L}\p{N} _'-]+$/u.test(v);

module.exports = function createDangersRoutes({ store, isRateLimited, extractBearerUser }) {
    const hazardLimit = { maxAttempts: HAZARDS_PER_DAY, windowMs: 24 * 3600 * 1000, hits: new Map() };

    return async function handle(req, res, { url, pathname, body }) {
        // 4c. DANGERS : signaler (pilote connecté) et lister autour d'un point
        if (pathname === "/api/v1/hazards" && (req.method === "POST" || req.method === "GET")) {
            const authUser = extractBearerUser(req);
            if (!authUser) {
                res.statusCode = 401;
                res.end(JSON.stringify({ error: "Authentification requise." }));
                return;
            }
            if (req.method === "POST") {
                const { type, lat, lng, description, appType } = body;
                if (!HAZARD_TYPES.includes(type) || !isLat(lat) || !isLng(lng) || (appType !== undefined && !isAppType(appType)) ||
                    (description !== undefined && (typeof description !== "string" || description.length > 500))) {
                    res.statusCode = 400;
                    res.end(JSON.stringify({ error: "Type de danger, position ou description invalide." }));
                    return;
                }
                const author = await store.findUserById(authUser.uid);
                if (!author || author.isBanned) {
                    res.statusCode = author ? 403 : 401;
                    res.end(JSON.stringify({ error: author ? "Ce compte est suspendu." : "Compte introuvable ou supprimé." }));
                    return;
                }
                // Le compte en base d'abord, puis un compteur en mémoire : des envois simultanés lisent tous le même compte
                if ((await store.countHazardsSince(authUser.uid, Date.now() - 24 * 3600 * 1000)) >= HAZARDS_PER_DAY ||
                    isRateLimited(authUser.uid, hazardLimit)) {
                    res.statusCode = 429;
                    res.end(JSON.stringify({ error: `Limite de ${HAZARDS_PER_DAY} signalements par jour atteinte.` }));
                    return;
                }
                const hazard = await store.createHazard({ uid: authUser.uid, type, lat, lng, description: description || "", appType: appType || null });
                res.statusCode = 201;
                res.end(JSON.stringify(hazard));
                return;
            }
            const lat = Number(url.searchParams.get("lat"));
            const lng = Number(url.searchParams.get("lng"));
            const radiusKm = Math.min(Math.max(Number(url.searchParams.get("radiusKm")) || 10, 0.1), 50);
            if (!isLat(lat) || !isLng(lng)) {
                res.statusCode = 400;
                res.end(JSON.stringify({ error: "Position invalide (lat, lng)." }));
                return;
            }
            const hazards = await store.findHazardsNear({ lat, lng, radiusM: radiusKm * 1000, sinceMs: Date.now() - HAZARD_MAX_AGE_MS,
                confirmedSinceMs: Date.now() - CONFIRMED_HAZARD_MAX_AGE_MS, potholeSinceMs: Date.now() - POTHOLE_MAX_AGE_MS,
                trustedAgeMs: TRUSTED_ACCOUNT_MS });
            res.statusCode = 200;
            res.end(JSON.stringify({ radiusKm, count: hazards.length, hazards }));
            return;
        }

        // 4c ter. VOTE sur un danger : toujours là (1) ou disparu (-1), un vote par pilote
        const voteMatch = req.method === "POST" && pathname.match(/^\/api\/v1\/hazards\/([0-9a-f-]{36})\/vote$/);
        if (voteMatch) {
            const authUser = extractBearerUser(req);
            const voter = authUser ? await store.findUserById(authUser.uid) : null;
            if (!voter) {
                res.statusCode = 401;
                res.end(JSON.stringify({ error: "Authentification requise." }));
                return;
            }
            if (voter.isBanned) {
                res.statusCode = 403;
                res.end(JSON.stringify({ error: "Ce compte est suspendu." }));
                return;
            }
            const vote = { confirm: 1, resolve: -1 }[body.vote];
            if (!vote) {
                res.statusCode = 400;
                res.end(JSON.stringify({ error: "Vote invalide (confirm ou resolve)." }));
                return;
            }
            // Un danger masqué ne se voit plus sur la carte : un compte tout neuf ne peut effacer que le sien
            if (vote === -1 && !(Date.now() - Date.parse(voter.createdAt) >= TRUSTED_ACCOUNT_MS) &&
                !(await store.isHazardAuthor(voteMatch[1], authUser.uid))) {
                res.statusCode = 403;
                res.end(JSON.stringify({ error: "Compte de moins de 7 jours : vous pouvez confirmer un danger, pas le dire disparu." }));
                return;
            }
            const result = await store.voteHazard({ hazardId: voteMatch[1], uid: authUser.uid, vote });
            res.statusCode = result ? 200 : 404;
            res.end(JSON.stringify(result || { error: "Danger introuvable." }));
            return;
        }

        return NEXT;
    };
};
