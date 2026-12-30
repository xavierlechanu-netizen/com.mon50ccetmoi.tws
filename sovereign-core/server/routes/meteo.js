/**
 * Lectures publiques : vigilance météo, météo du trajet, adresses officielles.
 */
"use strict";

const { versPhoton } = require("../adresses");
const { aromePiServiceFromEnv } = require("../meteo-arome-pi");
const { NEXT, isLat, isLng } = require("../commun");

module.exports = function createMeteoRoutes({ options, store, vigilance, clientIp, isRateLimited, rejectTooManyAttempts }) {
    // Météo du trajet (Météo-France AROME PI), même clé : alerte Safe Ride de l'appli
    const meteoPoint = options.meteoPoint || aromePiServiceFromEnv();
    // Routes publiques de lecture (vigilance météo) : l'appli interroge toutes les 5 min, et
    // plusieurs pilotes peuvent partager une adresse IP (box, réseau mobile) : limite large,
    // seulement contre l'arrosage.
    const publicReadLimit = {
        maxAttempts: options.publicReadMaxRequests || 120,
        windowMs: options.publicReadWindowMs || 10 * 60 * 1000,
        hits: new Map()
    };
    // Recherche d'adresse (registres officiels) : une requête par frappe, donc large ; par adresse IP
    // Au plus 4 recherches en même temps : le SOS partage le même petit pool de connexions PostgreSQL
    const ADRESSES_RECHERCHES_MAX = 4;
    let adressesEnCours = 0;
    const adressesLimit = { maxAttempts: 600, windowMs: 10 * 60 * 1000, hits: new Map() };
    // BRouter, Valhalla et Photon n'ont pas de limite à eux : Caddy demande ici l'accord avant chaque calcul (Caddyfile)
    const carteLimits = {
        itineraire: { maxAttempts: 120, windowMs: 10 * 60 * 1000, hits: new Map() },
        recherche: { maxAttempts: 600, windowMs: 10 * 60 * 1000, hits: new Map() }, // une par frappe, comme les adresses
    };

    return async function handle(req, res, { url, pathname }) {
        const carte = req.method === "GET" && pathname.match(/^\/api\/v1\/limite\/(itineraire|recherche)$/);
        if (carte) {
            const limit = carteLimits[carte[1]];
            if (isRateLimited(clientIp(req), limit)) return rejectTooManyAttempts(res, limit);
            res.statusCode = 204;
            res.end();
            return;
        }

        // 4f. VIGILANCE MÉTÉO-FRANCE : information publique de sécurité, sans compte (visiteurs compris).
        // La clé Météo-France reste sur le serveur ; carte gardée 10 min (meteo-vigilance.js).
        if (req.method === "GET" && pathname === "/api/v1/meteo/vigilance") {
            if (isRateLimited(`meteo:${clientIp(req)}`, publicReadLimit)) {
                rejectTooManyAttempts(res, publicReadLimit);
                return;
            }
            const carte = await vigilance.current();
            res.statusCode = 200;
            res.setHeader("Cache-Control", carte.cacheControl);
            res.end(JSON.stringify(carte.body));
            return;
        }

        // 4g. MÉTÉO DU TRAJET (Météo-France AROME PI) : publique, comme la vigilance. Position arrondie
        // par l'appli ; Caddy ne garde pas cette adresse dans son journal (deploy/Caddyfile).
        if (req.method === "GET" && pathname === "/api/v1/meteo/point") {
            if (isRateLimited(`meteo:${clientIp(req)}`, publicReadLimit)) {
                rejectTooManyAttempts(res, publicReadLimit);
                return;
            }
            // || NaN : sans paramètre, Number(null) donnerait 0, une position valide
            const lat = Number(url.searchParams.get("lat") || NaN);
            const lng = Number(url.searchParams.get("lng") || NaN);
            if (!isLat(lat) || !isLng(lng)) {
                res.statusCode = 400;
                res.end(JSON.stringify({ error: "Position invalide (lat, lng)." }));
                return;
            }
            const meteo = await meteoPoint.point(lat, lng);
            res.statusCode = 200;
            res.end(JSON.stringify(meteo.body));
            return;
        }

        // 4h. ADRESSES OFFICIELLES (BE, LU, CH) : publique, format Photon. RGPD : ni la saisie ni la position
        // ne sont journalisées ici ni par Caddy (deploy/Caddyfile, @adresses) ; ne rien écrire de q, lat, lon.
        const adressesMatch = req.method === "GET" && pathname.match(/^\/api\/v1\/adresses\/(be|lu|ch)$/);
        if (adressesMatch) {
            if (isRateLimited(`adresses:${clientIp(req)}`, adressesLimit)) {
                rejectTooManyAttempts(res, adressesLimit);
                return;
            }
            const q = (url.searchParams.get("q") || "").trim();
            // || NaN : un paramètre vide donnerait Number("") = 0, une position valide
            const lat = url.searchParams.has("lat") ? Number(url.searchParams.get("lat") || NaN) : undefined;
            const lng = url.searchParams.has("lon") ? Number(url.searchParams.get("lon") || NaN) : undefined;
            if (q.length < 2 || q.length > 200 ||
                (lat !== undefined && !isLat(lat)) || (lng !== undefined && !isLng(lng))) {
                res.statusCode = 400;
                res.end(JSON.stringify({ error: "Saisie (q, 2 à 200 caractères) ou position (lat, lon) invalide." }));
                return;
            }
            if (adressesEnCours >= ADRESSES_RECHERCHES_MAX) {
                res.statusCode = 503;
                res.setHeader("Retry-After", "1");
                res.end(JSON.stringify({ error: "Recherche surchargée. Réessayez dans un instant." }));
                return;
            }
            const limit = Number(url.searchParams.get("limit"));
            let lignes;
            adressesEnCours++;
            try {
                lignes = await store.searchOfficialAddresses({
                    pays: adressesMatch[1],
                    q, // requeteRecherche (adresses.js) plafonne à 8 jetons
                    lat: lat !== undefined && lng !== undefined ? lat : undefined,
                    lng: lat !== undefined && lng !== undefined ? lng : undefined,
                    limit: Number.isInteger(limit) && limit > 0 ? limit : undefined,
                });
            } finally {
                adressesEnCours--;
            }
            res.statusCode = 200;
            res.end(JSON.stringify(versPhoton(adressesMatch[1], lignes)));
            return;
        }

        return NEXT;
    };
};
