/**
 * Météo Météo-France AROME PI (prévision immédiate) : alerte Safe Ride du trajet (src/js/safe-ride.js)
 * et bandeau météo de l'appli (src/js/app-features.js). Remplace Open-Meteo (11/12/2026).
 *
 * - La clé Météo-France (METEO_FRANCE_API_KEY, abonnée à « AROME-PI ») reste sur le serveur.
 * - Cinq données par point, unités lues dans les fichiers de Météo-France le 11/12/2026 :
 *   type de précipitation (table de codes écrite dans le fichier ; le fichier daté de T couvre le
 *   quart d'heure qui finit à T), température du sol [C], température de l'air à 2 m [C],
 *   visibilité minimale sur 15 min [m], rafales à 10 m [m/s]. Pas de vent moyen ni de couverture
 *   nuageuse totale dans AROME PI. L'intensité de pluie n'est pas lue : son fichier ne donne pas d'unité.
 * - Réponse gardée 15 min par carré de ~2 km (au plus 5 appels à Météo-France par carré) :
 *   la clé est limitée à 50 demandes par minute.
 * - Jamais de position dans le journal (RGPD).
 *
 * Service WCS : GetCoverage d'un carré de 0,02° autour du point, en GeoTIFF (3 × 3 points de
 * 0,01°, 64 bits, non compressé). Le pire des 9 points est retenu.
 */
"use strict";

const WCS_URL = "https://public-api.meteofrance.fr/public/aromepi/1.0/wcs/MF-NWP-HIGHRES-AROMEPI-001-FRANCE-WCS/GetCoverage";
// Domaine du modèle (DescribeCoverage, 11/12/2026) : France, Belgique, Luxembourg, Suisse compris
const ZONE = { latMin: 37.5, latMax: 55.4, lngMin: -12, lngMax: 16 };
const CACHE_MS = 15 * 60 * 1000;
const CACHE_MAX = 5000;
// Clé limitée à 50 demandes par minute : 8 nouveaux carrés × 5 données = 40. Au-delà, repli sans appel :
// sinon un seul script qui demande des centaines de carrés fait refuser la clé pour tous les pilotes.
// shortcut: plafond commun à tous ; à relever si de vrais pilotes le touchent (journal « plafond »)
const NOUVEAUX_PAR_MINUTE = 8;
const ECHEC_MS = 60 * 1000; // un échec est gardé 1 min : pas de nouvel appel à chaque demande pendant une panne
const TIMEOUT_MS = 8000;
const HEURE = 3600 * 1000;
const QUART = 15 * 60 * 1000;
const RAFALES_KMH = 40; // même seuil que l'ancienne alerte « Vents violents » (vent > 40 km/h)
// Brouillard : visibilité au sol de moins d'un kilomètre (meteofrance.com/meteo-a-z/le-brouillard, lu le 11/12/2026).
// La pollution peut aussi la réduire : on dit « visibilité réduite », pas « brouillard ».
const VISIBILITE_M = 1000;

// Table écrite dans le fichier PRECIPITATION_TYPE_15_MIN (GRIB_COMMENT) ; 13 et plus : réservés, ignorés
const TYPES = {
    1: "Pluie", 2: "Orage", 3: "Pluie verglaçante", 4: "Précipitations avec glace", 5: "Neige", 6: "Neige mouillée",
    7: "Pluie et neige", 8: "Granules de glace", 9: "Neige roulée", 10: "Grêle", 11: "Bruine", 12: "Bruine verglaçante",
};

const repli = (error) => ({ error, fallback: true, isDangerous: false, issues: [] });

/** Valeurs d'un GeoTIFF Météo-France : une bande, non compressé, flottants 32 ou 64 bits. */
function lireTiff(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 8 || buf.toString("latin1", 0, 4) !== "II*\0") {
        throw new Error("réponse qui n'est pas un GeoTIFF");
    }
    const ifd = buf.readUInt32LE(4);
    const n = buf.readUInt16LE(ifd);
    const tags = {};
    for (let i = 0; i < n; i++) {
        const e = ifd + 2 + i * 12;
        const type = buf.readUInt16LE(e + 2);
        const count = buf.readUInt32LE(e + 4);
        const taille = { 3: 2, 4: 4 }[type];
        if (!taille) continue; // seules les valeurs entières servent ici
        const off = taille * count <= 4 ? e + 8 : buf.readUInt32LE(e + 8);
        const lire = (k) => (type === 3 ? buf.readUInt16LE(off + 2 * k) : buf.readUInt32LE(off + 4 * k));
        tags[buf.readUInt16LE(e)] = Array.from({ length: count }, (_, k) => lire(k));
    }
    const [largeur] = tags[256] || [], [hauteur] = tags[257] || [], [bits] = tags[258] || [];
    const [compression] = tags[259] || [], [format] = tags[339] || [], debuts = tags[273] || [];
    if (compression !== 1 || format !== 3 || (bits !== 32 && bits !== 64) || debuts.length !== 1) {
        throw new Error("GeoTIFF dans un format inattendu");
    }
    const octets = bits / 8;
    const valeurs = [];
    for (let i = 0; i < largeur * hauteur; i++) {
        const o = debuts[0] + octets * i;
        valeurs.push(bits === 64 ? buf.readDoubleLE(o) : buf.readFloatLE(o));
    }
    return valeurs.filter(Number.isFinite);
}

/** Alertes à partir des valeurs des 9 points (le pire l'emporte). */
function alertes({ types, tempSol, rafales, visibilite = [] }) {
    const issues = [];
    for (const code of [...new Set(types.map(Math.round))].sort((a, b) => a - b)) {
        if (TYPES[code]) issues.push(TYPES[code]);
    }
    if (tempSol.length && Math.min(...tempSol) <= 0) issues.push("Risque de verglas (sol gelé)");
    const rafaleMax = rafales.length ? Math.max(...rafales) * 3.6 : 0;
    if (rafaleMax > RAFALES_KMH) issues.push(`Rafales à ${Math.round(rafaleMax)} km/h`);
    if (visibilite.length && Math.min(...visibilite) < VISIBILITE_M) issues.push("Visibilité réduite (moins de 1 km)");
    return { isDangerous: issues.length > 0, issues };
}

const isoWcs = (ms) => new Date(ms).toISOString().replace(".000Z", "Z");
const idRun = (ms) => isoWcs(ms).replace(/:/g, ".");

/**
 * @param {object} cfg { apiKey, fetchImpl?, now?, timeoutMs?, log? }
 */
function createAromePiService(cfg = {}) {
    const apiKey = typeof cfg.apiKey === "string" ? cfg.apiKey.trim() : "";
    const fetchImpl = cfg.fetchImpl || globalThis.fetch;
    const now = cfg.now || (() => Date.now());
    const timeoutMs = cfg.timeoutMs || TIMEOUT_MS;
    const log = cfg.log || console;

    const cache = new Map(); // carré → { body, at }
    const enCours = new Map(); // carré → promesse partagée
    let runAbsent = null; // { run, jusqua } : calcul de l'heure pas encore publié, inutile de redemander
    let minute = { debut: 0, n: 0 }; // nouveaux carrés demandés à Météo-France dans la minute

    async function couverture(nom, run, quand, lat, lng, extra = "") {
        const url = `${WCS_URL}?service=WCS&version=2.0.1&coverageid=${nom}___${idRun(run)}` +
            `&subset=lat(${(lat - 0.01).toFixed(2)},${(lat + 0.01).toFixed(2)})` +
            `&subset=long(${(lng - 0.01).toFixed(2)},${(lng + 0.01).toFixed(2)})` +
            `&subset=time(${isoWcs(quand)})${extra}&format=image/tiff`;
        const appel = () => fetchImpl(url, { headers: { apikey: apiKey }, signal: AbortSignal.timeout(timeoutMs) });
        // Un nouvel essai si la connexion échoue : Météo-France refuse parfois une connexion (vu 3 fois le 11/12/2026)
        const res = await appel().catch((e) => (e && e.name === "TimeoutError" ? Promise.reject(e) : appel()));
        if (res.status === 401 || res.status === 403) {
            throw new Error(`clé refusée (HTTP ${res.status}) : expirée ou sans abonnement à AROME PI ?`);
        }
        if (res.status === 404) return null; // calcul pas (encore) publié
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return lireTiff(Buffer.from(await res.arrayBuffer()));
    }

    async function demander(lat, lng) {
        const t = now();
        const heure = Math.floor(t / HEURE) * HEURE;
        const quart = Math.floor(t / QUART) * QUART + QUART; // prochain quart d'heure
        const heureSuivante = heure + HEURE; // les rafales n'existent qu'à l'heure pile
        // Calcul le plus récent publié : celui de l'heure, sinon les deux précédents
        for (const run of [heure, heure - HEURE, heure - 2 * HEURE]) {
            if (runAbsent && runAbsent.run === run && t < runAbsent.jusqua) continue;
            const types = await couverture("PRECIPITATION_TYPE_15_MIN__GROUND_OR_WATER_SURFACE", run, quart, lat, lng);
            if (!types) {
                runAbsent = { run, jusqua: t + 5 * 60 * 1000 };
                continue;
            }
            // Une donnée absente (404) est ignorée : ex. la visibilité n'a pas d'échéance à +15 min
            const [tempSol, tempAir, visibilite, rafales] = (await Promise.all([
                couverture("TEMPERATURE__GROUND_OR_WATER_SURFACE", run, quart, lat, lng),
                couverture("TEMPERATURE__SPECIFIC_HEIGHT_LEVEL_ABOVE_GROUND", run, quart, lat, lng, "&subset=height(2)"),
                couverture("VISIBILITY_MINI_15MIN__GROUND_OR_WATER_SURFACE", run, quart, lat, lng),
                couverture("WIND_SPEED_GUST__SPECIFIC_HEIGHT_LEVEL_ABOVE_GROUND", run, heureSuivante, lat, lng, "&subset=height(10)"),
            ])).map((v) => v || []);
            return {
                ...alertes({ types, tempSol, rafales, visibilite }),
                // Pour le bandeau : air à 2 m (moyenne des 9 points) et plus forte rafale, ou null
                temp: tempAir.length ? Math.round(tempAir.reduce((a, b) => a + b, 0) / tempAir.length) : null,
                rafales: rafales.length ? Math.round(Math.max(...rafales) * 3.6) : null,
                source: "Météo-France AROME PI",
                calcul: isoWcs(run),
                validite: isoWcs(quart),
            };
        }
        throw new Error("aucun calcul AROME PI publié depuis 2 h");
    }

    return {
        configured: Boolean(apiKey),
        /** @returns {Promise<{ body: object }>} */
        async point(lat, lng) {
            if (lat < ZONE.latMin || lat > ZONE.latMax || lng < ZONE.lngMin || lng > ZONE.lngMax) {
                return { body: { isDangerous: false, issues: [], horsZone: true } };
            }
            if (!apiKey) return { body: repli("Météo Météo-France non configurée sur ce serveur.") };
            // Carré de ~2 km : assez précis pour la météo, et une seule demande pour les voisins
            const la = Math.round(lat * 50) / 50, lo = Math.round(lng * 50) / 50;
            const cle = `${la},${lo}`;
            const deja = cache.get(cle);
            if (deja && now() - deja.at < CACHE_MS) return { body: deja.body };
            if (!enCours.has(cle)) {
                const t = now();
                if (t - minute.debut >= 60 * 1000) minute = { debut: t, n: 0 };
                if (minute.n >= NOUVEAUX_PAR_MINUTE) {
                    log.error("[Meteo] AROME PI : plafond de nouveaux carrés par minute atteint");
                    return { body: repli("Trop de demandes météo en ce moment, nouvel essai dans une minute.") };
                }
                minute.n++;
                enCours.set(cle, demander(la, lo)
                    .then((body) => {
                        if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
                        cache.set(cle, { body, at: now() });
                        return body;
                    })
                    .catch((e) => {
                        // Ni la clé ni la position dans le journal : seulement le type d'erreur
                        log.error("[Meteo] AROME PI indisponible :", e && e.message);
                        const body = repli("Données Météo-France indisponibles");
                        if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
                        cache.set(cle, { body, at: now() - CACHE_MS + ECHEC_MS });
                        return body;
                    })
                    .finally(() => enCours.delete(cle)));
            }
            return { body: await enCours.get(cle) };
        },
    };
}

/** Service depuis les variables d'environnement (même clé que la vigilance). */
function aromePiServiceFromEnv(env = process.env, extra = {}) {
    return createAromePiService({ apiKey: env.METEO_FRANCE_API_KEY || "", ...extra });
}

module.exports = { createAromePiService, aromePiServiceFromEnv, lireTiff, alertes, WCS_URL, ZONE, CACHE_MS };
