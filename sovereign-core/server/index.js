/**
 * ============================================================================
 * sovereign-core/server/index.js
 * ============================================================================
 * Serveur Applicatif Souverain — mon50ccetmoi.com
 * 100 % Autonome (Zéro Google Cloud / Zéro Firebase SDK)
 *
 * Architecture :
 *   - Serveur HTTP/REST Node.js 22 natif (`node:http`) ; les routes sont dans routes/, un fichier par domaine
 *   - Authentification JWT ES256 (`crypto-auth.js`)
 *   - Stockage Forensique WORM (`storage-worm.js`)
 *   - Validation Cryptographique Boîte Noire REV3 (`blackbox-core.js`)
 *   - En-têtes de sécurité stricts OWASP ASVS v5.0.0 (HSTS, CSP Souveraine, CORS)
 * ============================================================================
 */

"use strict";

const http = require("http");
const { verifySovereignJwt } = require("./crypto-auth");
const { resolveWormVault } = require("./storage-worm-s3");
const { createMemoryStore } = require("./store-memory");
const { createPgStore } = require("./store-pg");
const { vigilanceServiceFromEnv } = require("./meteo-vigilance");
const { verifyAuditLog } = require("./audit-log");
const { revolutClientFromEnv } = require("./revolut-merchant");
const { createPaymentsService, openProductsFromEnv } = require("./payments");
const { createGaragesService } = require("./garages");
const { createShopService } = require("./shop");
const { mailerFromEnv } = require("./mailer");
const { createReferralService } = require("./referral");
const { createNexusBrain, llmFromEnv } = require("./nexus-brain");
const { createNexusVerifier } = require("./nexus-verifier");
const { NEXT, SOS_DAY_MS, SOS_TOKEN_PURPOSE } = require("./commun");
const createSosRoutes = require("./routes/sos");
const createComptesRoutes = require("./routes/comptes");
const createBoitiersRoutes = require("./routes/boitiers");
const createDangersRoutes = require("./routes/dangers");
const createGroupesRoutes = require("./routes/groupes");
const createPointsRoutes = require("./routes/points");
const createMeteoRoutes = require("./routes/meteo");
const createPaiementsRoutes = require("./routes/paiements");
const createNexusRoutes = require("./routes/nexus");
const createRgpdRoutes = require("./routes/rgpd");

// Signalement des failles de sécurité (RFC 9116), même texte que src/public/.well-known/security.txt.
// « Expires » : à repousser chaque année (tests/security-txt.test.js échoue un mois avant).
const SECURITY_TXT = [
    "Contact: mailto:contact@mon50ccetmoi.com",
    "Expires: 2027-11-16T23:00:00.000Z",
    "Preferred-Languages: fr, en",
    "Canonical: https://mon50ccetmoi.com/.well-known/security.txt",
    "Canonical: https://api.mon50ccetmoi.com/.well-known/security.txt",
    "",
].join("\n");

const ALLOWED_ORIGIN = process.env.SOVEREIGN_CORS_ORIGIN || "https://mon50ccetmoi.com";

// En-têtes de sécurité stricts (OWASP ASVS v5.0.0-3.4.x — Zéro domaine Google)
const SOVEREIGN_CSP = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://data.geopf.fr https://*.tile.openstreetmap.org",
    "connect-src 'self' https://mon50ccetmoi.com https://api.mon50ccetmoi.com https://data.geopf.fr https://api.piste.gouv.fr https://merchant.revolut.com",
    "frame-ancestors 'self'",
    "object-src 'none'",
    "base-uri 'self'"
].join("; ");

function applySecurityHeaders(res) {
    res.setHeader("Access-Control-Allow-Origin", ALLOWED_ORIGIN);
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Idempotency-Key");
    res.setHeader("Strict-Transport-Security", "max-age=63072000; includeSubDomains; preload");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Content-Security-Policy", SOVEREIGN_CSP);
    // Réponses de l'API (comptes, export RGPD…) : jamais gardées par le navigateur ni un proxy.
    // La vigilance météo, publique, remplace cette valeur par sa propre durée.
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "application/json; charset=utf-8");
}

/**
 * Choix du stockage : PostgreSQL si DATABASE_URL est défini (obligatoire en production),
 * sinon mémoire (développement et tests).
 */
function resolveStore(options, env = process.env) {
    if (options.store) return options.store;
    if (env.DATABASE_URL) return createPgStore({ connectionString: env.DATABASE_URL });
    if (env.NODE_ENV === "production") {
        throw new Error("DATABASE_URL est obligatoire en production (les données en mémoire seraient perdues au redémarrage).");
    }
    // Boîtiers pré-enregistrés (tests / amorçage) : [{ serial, ecdsaPublicKey, ownerUid, revision }]
    return createMemoryStore({ blackboxUnits: options.blackboxUnits || [], users: options.users || [] });
}

/**
 * Crée une instance isolée du noyau souverain.
 */
function createSovereignApp(options = {}) {
    const wormVault = resolveWormVault(options);
    const store = resolveStore(options);
    // Clés SMS vérifiées chez OVHcloud au démarrage puis chaque heure (démarrage réel, plus bas)
    const state = { sms: options.smsState || null };
    // 20 inscriptions par jour et par adresse, contre les comptes créés en série
    const registerDayLimit = { maxAttempts: 20, windowMs: SOS_DAY_MS, hits: new Map() };
    // Vigilance Météo-France : clé METEO_FRANCE_API_KEY facultative (sans elle, la route répond « fallback »)
    const vigilance = options.vigilance || vigilanceServiceFromEnv();
    // Limitation des tentatives d'authentification (anti force brute, OWASP ASVS v5.0.0-6.3)
    const authLimit = {
        maxAttempts: options.authMaxAttempts || 10,
        windowMs: options.authWindowMs || 15 * 60 * 1000,
        hits: new Map()
    };
    // Liste d'attente (route publique) : 5 inscriptions par adresse IP et par heure
    const waitlistLimit = { maxAttempts: 5, windowMs: 60 * 60 * 1000, hits: new Map() };
    // Toutes les routes sauf le SOS : la base n'a que 10 connexions, partagées avec lui. Par compte, sinon par adresse
    // (plus large : un réseau mobile en partage une entre beaucoup de pilotes, et la recherche d'adresse en permet déjà 600).
    const accountLimit = { maxAttempts: 200, windowMs: 60 * 1000, hits: new Map() };
    const anonymousLimit = { maxAttempts: 900, windowMs: 60 * 1000, hits: new Map() };
    let healthPing = null; // une seule question à la base à la fois, même si la santé est demandée en rafale

    // Paiements Revolut (payments.js) : REVOLUT_SECRET_KEY absente → « pas encore ouvert » (503)
    const revolut = options.revolut !== undefined ? options.revolut : revolutClientFromEnv();
    const payments = createPaymentsService({
        store, revolut, audit,
        openProducts: options.paymentsOpenProducts || openProductsFromEnv(),
    });

    // Nexus Atlas : réponses apprises, puis Mistral 7B sur le VPS (NEXUS_LLM_URL) ; jamais pour une urgence
    const nexusBrain = createNexusBrain({ store, llm: options.nexusLlm !== undefined ? options.nexusLlm : llmFromEnv() });
    const nexusVerifier = createNexusVerifier({ store, brain: nexusBrain });

    // Espace garage et carnet d'entretien (garages.js). Codes d'accord : 3 erreurs → 7 minutes de verrou (garages.js).
    const garages = createGaragesService({ store, wormVault });
    const shop = createShopService({ store });
    const referral = createReferralService({ store, audit });

    function clientIp(req) {
        if (options.trustProxy || process.env.SOVEREIGN_TRUST_PROXY === "1") {
            // La vraie adresse du client est le DERNIER élément (celui que Caddy ajoute en bout) :
            // le premier serait contrôlable par le client si Caddy avait un jour « trusted_proxies »,
            // ce qui contournerait toutes les limites par IP (inscription, connexion, lectures).
            // shortcut: suppose un seul proxy (Caddy) devant l'API ; à revoir si on ajoute un CDN.
            const parts = String(req.headers["x-forwarded-for"] || "").split(",");
            const fwd = parts[parts.length - 1].trim();
            if (fwd) return fwd;
        }
        return (req.socket && req.socket.remoteAddress) || "unknown";
    }

    /**
     * Enregistre une tentative et renvoie true si la limite est dépassée. Une tentative refusée n'est pas
     * enregistrée : insister ne prolonge pas le blocage, et la mémoire ne grossit pas.
     */
    function isRateLimited(key, limit = authLimit) {
        const now = Date.now();
        const recent = (limit.hits.get(key) || []).filter((t) => now - t < limit.windowMs);
        const limited = recent.length >= limit.maxAttempts;
        if (!limited) recent.push(now);
        limit.hits.set(key, recent);
        if (limit.hits.size > 50000) {
            for (const [k, v] of limit.hits) {
                if (!v.some((t) => now - t < limit.windowMs)) limit.hits.delete(k);
            }
        }
        return limited;
    }

    function rejectTooManyAttempts(res, limit = authLimit) {
        res.statusCode = 429;
        res.setHeader("Retry-After", String(Math.ceil(limit.windowMs / 1000)));
        res.end(JSON.stringify({ error: "Trop de tentatives. Réessayez plus tard." }));
    }

    function extractBearerUser(req) {
        const authHeader = req.headers.authorization || "";
        if (!authHeader.startsWith("Bearer ")) return null;
        const token = authHeader.slice(7).trim();
        const verif = verifySovereignJwt(token);
        // Un jeton à usage particulier (défi d'usine…) n'ouvre jamais une session
        return verif.valid && !verif.payload.purpose ? verif.payload : null;
    }

    /** Droits admin ou usine : c'est la base qui fait foi, pas le jeton (valable 1 h). */
    async function extractPrivilegedUser(req) {
        const claimed = extractBearerUser(req);
        if (!claimed || claimed.role === "user") return claimed;
        const account = await store.findUserById(claimed.uid);
        // Un poste d'usine n'a pas de compte en base (rôle absent de schema.sql) : son jeton signé suffit
        if (!account && claimed.role === "factory") return claimed;
        // Compte supprimé ou suspendu : son jeton vit encore jusqu'à 1 h, mais n'ouvre plus aucun droit
        return { ...claimed, role: account && !account.isBanned ? account.role : "user" };
    }

    /**
     * Note une action dans le journal d'audit (audit-log.js). Ne bloque jamais la réponse : un
     * effacement RGPD ou une alerte SOS ne doivent pas échouer parce que le journal est indisponible.
     */
    async function audit(event) {
        try {
            await store.appendAudit(event);
        } catch (e) {
            console.error("[Audit] Écriture impossible :", e.message);
        }
    }

    /** Pilote de l'alerte SOS : jeton de session OU jeton SOS (rien d'autre). */
    function extractSosUser(req) {
        const authHeader = req.headers.authorization || "";
        if (!authHeader.startsWith("Bearer ")) return null;
        const verif = verifySovereignJwt(authHeader.slice(7).trim());
        if (!verif.valid) return null;
        const purpose = verif.payload.purpose;
        return !purpose || purpose === SOS_TOKEN_PURPOSE ? verif.payload : null;
    }

    // Un fichier par domaine (routes/). Chacun répond, ou rend NEXT.
    const deps = {
        options, store, wormVault, revolut, payments, garages, shop, referral, nexusBrain, nexusVerifier, vigilance, registerDayLimit, authLimit,
        clientIp, isRateLimited, rejectTooManyAttempts, extractBearerUser, extractPrivilegedUser, extractSosUser, audit,
        mailer: options.mailer !== undefined ? options.mailer : mailerFromEnv(),
    };
    const sos = createSosRoutes(deps);
    const routes = [
        sos.handle, createComptesRoutes(deps), createBoitiersRoutes(deps), createDangersRoutes(deps), createGroupesRoutes(deps),
        createPointsRoutes(deps), createMeteoRoutes(deps), createPaiementsRoutes(deps), createNexusRoutes(deps), createRgpdRoutes(deps),
    ];

    /** Oublie les numéros, alertes et adresses de plus de 24 h (privacy.html : « 25 heures au plus », appelé chaque heure). */
    function purgeSosMemory(now = Date.now()) {
        for (const [ip, hits] of registerDayLimit.hits) {
            if (!hits.some((t) => now - t < SOS_DAY_MS)) registerDayLimit.hits.delete(ip);
        }
        return sos.purge(now);
    }

    async function handleRequest(req, res, rawBodyBuffer) {
        applySecurityHeaders(res);

        if (req.method === "OPTIONS") {
            res.statusCode = 204;
            res.end();
            return;
        }

        const url = new URL(req.url, "http://localhost");
        const pathname = url.pathname;
        const rawBodyStr = rawBodyBuffer ? rawBodyBuffer.toString("utf8") : "";
        let body = {};
        if (rawBodyStr) {
            try {
                body = JSON.parse(rawBodyStr) || {}; // « null » est un JSON valide
            } catch (e) {
                res.statusCode = 400;
                res.end(JSON.stringify({ error: "Corps JSON invalide." }));
                return;
            }
        }

        // 1. HEALTHCHECK SOUVERAIN
        if (req.method === "GET" && pathname === "/api/v1/health") {
            // La base est interrogée : sans elle, ni connexion ni SOS, la veille doit échouer
            let dbOk = true;
            try {
                healthPing ||= store.ping().finally(() => { healthPing = null; });
                await healthPing;
            } catch (e) {
                dbOk = false;
                console.error("[Santé] Base injoignable :", e.message);
            }
            res.statusCode = dbOk ? 200 : 503;
            res.end(JSON.stringify({
                status: dbOk ? "OK" : "ERROR",
                architecture: "mon50ccetmoi-sovereign-core",
                googleDependencies: 0,
                firebaseDependencies: 0,
                sms: state.sms,
                timestamp: new Date().toISOString()
            }));
            return;
        }

        // 1 bis. SIGNALEMENT DES FAILLES (RFC 9116)
        if (req.method === "GET" && pathname === "/.well-known/security.txt") {
            res.statusCode = 200;
            res.setHeader("Content-Type", "text/plain; charset=utf-8");
            res.setHeader("Cache-Control", "public, max-age=86400");
            res.end(SECURITY_TXT);
            return;
        }

        // 4c quater. LISTE D'ATTENTE de la Boîte Noire : adresse + consentement, sans compte
        if (req.method === "POST" && pathname === "/api/v1/waitlist") {
            if (isRateLimited(`waitlist:${clientIp(req)}`, waitlistLimit)) {
                rejectTooManyAttempts(res, waitlistLimit);
                return;
            }
            const email = String(body.email || "").trim().toLowerCase();
            if (body.consent !== true || email.length > 254 || !/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email)) {
                res.statusCode = 400;
                res.end(JSON.stringify({ error: "Adresse invalide ou consentement manquant." }));
                return;
            }
            await store.addToWaitlist(email);
            res.statusCode = 200; // même réponse si l'adresse y était déjà : ne dit pas qui est inscrit
            res.end(JSON.stringify({ ok: true }));
            return;
        }

        if (pathname !== "/api/v1/sos" && pathname !== "/api/v1/auth/sos-token") {
            const caller = extractBearerUser(req);
            const limit = caller ? accountLimit : anonymousLimit;
            if (isRateLimited(caller ? caller.uid : clientIp(req), limit)) return rejectTooManyAttempts(res, limit);
        }

        for (const route of routes) {
            if ((await route(req, res, { url, pathname, body, rawBodyBuffer })) !== NEXT) return;
        }

        res.statusCode = 404;
        res.end(JSON.stringify({ error: "Endpoint introuvable." }));
    }

    const server = http.createServer((req, res) => {
        const chunks = [];
        let totalBytes = 0;
        const MAX_BODY_BYTES = 5 * 1024 * 1024; // 5 Mo max (protection DoS OWASP A11)

        req.on("data", (chunk) => {
            totalBytes += chunk.length;
            if (totalBytes > MAX_BODY_BYTES) {
                res.statusCode = 413;
                res.end(JSON.stringify({ error: "Payload Too Large" }));
                req.destroy();
                return;
            }
            chunks.push(chunk);
        });

        req.on("end", () => {
            const rawBody = Buffer.concat(chunks);
            handleRequest(req, res, rawBody).catch((err) => {
                console.error("[SovereignServer] Internal Error:", err);
                res.statusCode = 500;
                res.end(JSON.stringify({ error: "Internal Server Error" }));
            });
        });
    });

    return { server, store, wormVault, vigilance, payments, nexusBrain, nexusVerifier, handleRequest, state, purgeSosMemory };
}

if (require.main === module) {
    const port = Number(process.env.PORT) || 8080;
    const { server, store, wormVault, vigilance, payments, nexusBrain, nexusVerifier, state, purgeSosMemory } = createSovereignApp();
    nexusVerifier.start();
    const { main: checkSmsKeys } = require("../scripts/verifier-cles-sms");
    // Codes de sortie du script : 0 bonnes, 1 refusées, 2 non configurées, 3 OVHcloud injoignable
    const refreshSms = () => checkSmsKeys().then((code) => { state.sms = ["ok", "refusees", "non-configure", "injoignable"][code]; })
        .catch(() => { state.sms = "injoignable"; });
    refreshSms();
    setInterval(refreshSms, 3600 * 1000).unref();
    setInterval(() => purgeSosMemory(), 3600 * 1000).unref();
    if (!nexusBrain.llmConfigured) {
        console.warn("[SovereignCore] NEXUS_LLM_URL absente : Nexus Atlas répond « Réessayez plus tard » au lieu de Mistral.");
    }
    if (!vigilance.configured) {
        console.warn("[SovereignCore] METEO_FRANCE_API_KEY absente : la vigilance Météo-France répond « indisponible » (deploy/README.md, étape 9 bis).");
    }
    if (!payments.configured) {
        console.warn("[SovereignCore] REVOLUT_SECRET_KEY absente : les paiements répondent « pas encore ouvert » (docs/PLAN_DEMENAGEMENT_GOOGLE.md, § 7).");
    } else {
        console.log(`[SovereignCore] Paiements Revolut (${process.env.REVOLUT_ENV === "sandbox" ? "SANDBOX, essais" : "production"}) : ${payments.openProducts.join(", ") || "aucun produit ouvert"}.`);
    }
    // Un coffre S3 sans Object Lock ne protège rien : le serveur refuse de démarrer.
    // Puis les migrations de la base (db/migrations, rejouables) avant d'accepter des requêtes ; sur le VPS,
    // le service « migrations » les a déjà faites : le compte de l'API n'en a pas le droit.
    const ready = (typeof wormVault.assertBucketLocked === "function" ? wormVault.assertBucketLocked() : Promise.resolve())
        .then(() => (process.env.SOVEREIGN_MIGRATIONS === "0" ? null : store.migrate()));
    ready.catch((err) => {
        console.error("[SovereignCore] Démarrage refusé :", err.message);
        process.exit(1);
    });
    ready.then(() => server.listen(port, () => {
        console.log(`[SovereignCore] Serveur actif sur le port ${port} — stockage : ${store.kind === "postgres" ? "PostgreSQL" : "MÉMOIRE (développement uniquement)"} — preuves : ${wormVault.kind || "fichiers locaux (développement uniquement)"}`);
    }));

    // Chaque jour : effacement des preuves de plus de 5 ans (politique de confidentialité), purge du
    // journal d'audit au-delà d'un an, puis sceau de la tête de la chaîne
    // dans le coffre des preuves (Object Lock 5 ans). Réécrire le journal en base se verrait alors
    // en comparant la chaîne avec ces sceaux.
    let lastSealedSeq = 0;
    const dailyAuditCare = async () => {
        try {
            const p = await store.purgeExpiredProofs();
            if (p.telemetry || p.maintenance) {
                console.log(`[Preuves] Plus de 5 ans, effacées de la base : ${p.telemetry} session(s) Boîte Noire, ${p.maintenance} intervention(s) de garage.`);
            }
        } catch (e) {
            console.error("[Preuves] Effacement des preuves de plus de 5 ans impossible :", e.message);
        }
        try {
            await store.purgeAudit();
            const check = await verifyAuditLog((q) => store.listAudit(q));
            if (!check.valid) console.error(`[Audit] CHAÎNE ROMPUE à l'entrée ${check.brokenAtSeq} : ${check.reason}`);
            if (check.valid && check.headSeq && check.headSeq > lastSealedSeq) {
                await wormVault.sealTelemetryEvidence("audit-checkpoints", {
                    kind: "audit-checkpoint", headSeq: check.headSeq, headHash: check.headHash, count: check.count,
                    sealedAt: new Date().toISOString(),
                });
                lastSealedSeq = check.headSeq;
            }
        } catch (e) {
            console.error("[Audit] Entretien quotidien impossible :", e.message);
        }
    };
    ready.then(() => {
        setTimeout(dailyAuditCare, 60 * 1000).unref();
        setInterval(dailyAuditCare, 24 * 3600 * 1000).unref();
    }).catch(() => {});
    const shutdown = () => server.close(() => store.close().finally(() => process.exit(0)));
    process.on("SIGTERM", shutdown);
    process.on("SIGINT", shutdown);
}

module.exports = { createSovereignApp, SOVEREIGN_CSP };

