/**
 * Droits des personnes (RGPD) et journal d'audit.
 */
"use strict";

const { verifyPassword } = require("../crypto-auth");
const { StoreError } = require("../store-errors");
const { AUDIT_ACTIONS, verifyAuditLog } = require("../audit-log");
const { NEXT, EMAIL_RE, PASSWORD_MAX_LENGTH, foreignInternalEmail, UNSAFE_USERNAME_RE } = require("../commun");

module.exports = function createRgpdRoutes({ store, isRateLimited, rejectTooManyAttempts, extractBearerUser, extractPrivilegedUser, audit }) {
    // Export RGPD : 8 requêtes à la fois sur le pool que le SOS partage. Un seul export en cours, 5 par heure et par compte.
    const exportLimit = { maxAttempts: 5, windowMs: 3600 * 1000, hits: new Map() };
    let exportEnCours = false;
    // Chaque rectification s'écrit au journal d'audit, qui ne s'efface pas avant un an
    const rectifyLimit = { maxAttempts: 20, windowMs: 3600 * 1000, hits: new Map() };

    return async function handle(req, res, { url, pathname, body }) {
        // 6. DROITS DES PERSONNES (RGPD) sur /api/v1/rgpd/account, avec un jeton de session :
        //    GET = accès et portabilité (art. 15 et 20), PATCH = rectification (art. 16) et
        //    opposition au classement (art. 21), DELETE = effacement (art. 17).
        if (pathname === "/api/v1/rgpd/account" && ["GET", "PATCH", "DELETE"].includes(req.method)) {
            const authUser = extractBearerUser(req);
            const user = authUser ? await store.findUserById(authUser.uid) : null;
            if (!user) {
                res.statusCode = 401;
                res.end(JSON.stringify({ error: "Authentification requise." }));
                return;
            }

            if (req.method === "GET") {
                if (isRateLimited(user.uid, exportLimit)) return rejectTooManyAttempts(res, exportLimit);
                if (exportEnCours) {
                    res.statusCode = 503;
                    res.setHeader("Retry-After", "5");
                    res.end(JSON.stringify({ error: "Un export est déjà en cours. Réessayez dans un instant." }));
                    return;
                }
                exportEnCours = true;
                let data;
                const ownTrail = [];
                try {
                    data = await store.exportUserData(user.uid);
                    for (let page = null; !page || page.length === 1000;) {
                        page = await store.listAudit({ subjectUid: user.uid, limit: 1000, afterSeq: ownTrail.at(-1)?.seq || 0 });
                        ownTrail.push(...page);
                    }
                } finally {
                    exportEnCours = false;
                }
                await audit({ action: AUDIT_ACTIONS.RGPD_EXPORT, actorUid: user.uid, actorRole: user.role, targetType: "user", targetId: user.uid });
                res.statusCode = 200;
                res.setHeader("Content-Disposition", 'attachment; filename="mon50ccetmoi-mes-donnees.json"');
                res.end(JSON.stringify({
                    format: "mon50ccetmoi-export-rgpd-v1",
                    generatedAt: new Date().toISOString(),
                    controller: "Xavier Le Chanu (EI), mon50ccetmoi.com — contact@mon50ccetmoi.com",
                    ...data,
                    // Qui a fait quoi sur ce compte (connexions, exports, preuves scellées…)
                    auditTrail: ownTrail.map(({ seq, at, action, outcome, actorRole, targetType, details }) =>
                        ({ seq, at, action, outcome, actorRole, targetType, details })),
                    notes: [
                        "Les trames de la Boîte Noire scellées comme preuves sont gardées 5 ans dans un coffre inaltérable (OVHcloud, Gravelines). Une copie peut être demandée à contact@mon50ccetmoi.com.",
                        "Les numéros des anges gardiens restent dans votre téléphone. Lors d'une alerte SOS, ils sont transmis à OVHcloud pour l'envoi des SMS et gardés en mémoire par ce serveur 25 heures au plus, jamais en base ni sur disque, pour limiter les abus.",
                    ],
                }, null, 2));
                return;
            }

            if (req.method === "PATCH") {
                if (isRateLimited(user.uid, rectifyLimit)) return rejectTooManyAttempts(res, rectifyLimit);
                const changes = {};
                const fields = [];
                if (body.username !== undefined || body.email !== undefined) {
                    // Changer d'identifiant demande le mot de passe actuel (un jeton volé ne suffit pas)
                    if (isRateLimited(`password-check:${user.uid}`)) return rejectTooManyAttempts(res);
                    const current = String(body.currentPassword || "");
                    if (!current || current.length > PASSWORD_MAX_LENGTH || !verifyPassword(current, user.passwordHash)) {
                        await audit({ action: AUDIT_ACTIONS.RGPD_RECTIFY, outcome: "denied", actorUid: user.uid, actorRole: user.role,
                            targetType: "user", targetId: user.uid });
                        res.statusCode = 403;
                        res.end(JSON.stringify({ error: "Mot de passe actuel requis pour changer d'email ou de pseudonyme." }));
                        return;
                    }
                }
                if (body.email !== undefined) {
                    const cleanEmail = String(body.email).trim().toLowerCase();
                    if (cleanEmail.length > 255 || !EMAIL_RE.test(cleanEmail)) {
                        res.statusCode = 400;
                        res.end(JSON.stringify({ error: "Email invalide (255 caractères au plus)." }));
                        return;
                    }
                    if (foreignInternalEmail(cleanEmail, String(body.username ?? user.username).trim())) {
                        res.statusCode = 400;
                        res.end(JSON.stringify({ error: "Adresse email invalide." }));
                        return;
                    }
                    changes.email = cleanEmail;
                    fields.push("email");
                }
                if (body.username !== undefined) {
                    const cleanUsername = String(body.username).trim();
                    if (cleanUsername.length < 2 || cleanUsername.length > 64 || UNSAFE_USERNAME_RE.test(cleanUsername)) {
                        res.statusCode = 400;
                        res.end(JSON.stringify({ error: "Pseudonyme invalide (2 à 64 car., sans < > \" ' & `)." }));
                        return;
                    }
                    changes.username = cleanUsername;
                    fields.push("username");
                }
                if (body.leaderboardVisible !== undefined) {
                    if (typeof body.leaderboardVisible !== "boolean") {
                        res.statusCode = 400;
                        res.end(JSON.stringify({ error: "leaderboardVisible doit valoir true ou false." }));
                        return;
                    }
                    changes.hideFromLeaderboard = !body.leaderboardVisible;
                    fields.push("leaderboardVisible");
                }
                if (fields.length === 0) {
                    res.statusCode = 400;
                    res.end(JSON.stringify({ error: "Rien à modifier (email, username ou leaderboardVisible)." }));
                    return;
                }
                let updated;
                try {
                    updated = await store.updateUserProfile(user.uid, changes);
                } catch (e) {
                    if (e instanceof StoreError) {
                        res.statusCode = e.code === "USER_NOT_FOUND" ? 404 : 409;
                        res.end(JSON.stringify({ error: e.message }));
                        return;
                    }
                    throw e;
                }
                await audit({ action: AUDIT_ACTIONS.RGPD_RECTIFY, actorUid: user.uid, actorRole: user.role,
                    targetType: "user", targetId: user.uid, details: { fields } });
                res.statusCode = 200;
                res.end(JSON.stringify({
                    uid: updated.uid, email: updated.email, username: updated.username,
                    leaderboardVisible: !updated.hideFromLeaderboard,
                }));
                return;
            }

            // Un jeton volé ne suffit pas à effacer un compte. Sans mot de passe seulement dans les 10 minutes
            // qui suivent l'inscription (annulation d'un pseudo refusé, comptes-core.js)
            if (!(Date.now() - Date.parse(user.createdAt) < 10 * 60 * 1000)) {
                if (isRateLimited(`password-check:${user.uid}`)) return rejectTooManyAttempts(res);
                const current = String(body.currentPassword || "");
                if (!current || current.length > PASSWORD_MAX_LENGTH || !verifyPassword(current, user.passwordHash)) {
                    await audit({ action: AUDIT_ACTIONS.RGPD_ERASE, outcome: "denied", actorUid: user.uid, actorRole: user.role,
                        targetType: "user", targetId: user.uid });
                    res.statusCode = 403;
                    res.end(JSON.stringify({ error: "Mot de passe actuel requis pour supprimer le compte." }));
                    return;
                }
            }

            await store.anonymizeUser(user.uid);
            await audit({ action: AUDIT_ACTIONS.RGPD_ERASE, actorUid: user.uid, actorRole: user.role, targetType: "user", targetId: user.uid });
            res.statusCode = 200;
            res.end(JSON.stringify({
                success: true,
                message: "Données personnelles effacées (RGPD art. 17) : email, pseudonyme, mot de passe et textes des signalements. " +
                    "Les preuves d'accident déjà scellées restent 5 ans dans le coffre, rattachées à un identifiant qui ne mène plus à vous (art. 17.3.e)."
            }));
            return;
        }

        // 7. JOURNAL D'AUDIT (administrateurs) : lecture par pages et vérification de la chaîne.
        //    Chaque lecture est elle-même notée (on sait qui a regardé le journal).
        if (req.method === "GET" && (pathname === "/api/v1/admin/audit" || pathname === "/api/v1/admin/audit/verify")) {
            const authUser = await extractPrivilegedUser(req);
            if (!authUser || authUser.role !== "admin") {
                res.statusCode = 403;
                res.end(JSON.stringify({ error: "Réservé aux administrateurs." }));
                return;
            }
            const verifyAll = pathname.endsWith("/verify");
            await audit({ action: AUDIT_ACTIONS.ADMIN_AUDIT_READ, actorUid: authUser.uid, actorRole: authUser.role,
                targetType: "audit_log", details: { verify: verifyAll } });
            if (verifyAll) {
                res.statusCode = 200;
                res.end(JSON.stringify(await verifyAuditLog((q) => store.listAudit(q))));
                return;
            }
            const afterSeq = Math.max(Number(url.searchParams.get("afterSeq")) || 0, 0);
            const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 100, 1), 1000);
            const entries = await store.listAudit({ afterSeq, limit });
            res.statusCode = 200;
            res.end(JSON.stringify({ entries, nextAfterSeq: entries.length ? entries[entries.length - 1].seq : afterSeq }));
            return;
        }

        return NEXT;
    };
};
