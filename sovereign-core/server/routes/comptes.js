/**
 * Comptes : inscription, connexion, renouvellement, nouveau mot de passe, jeton SOS.
 */
"use strict";

const crypto = require("crypto");
const { hashPassword, rehashVerifiedPassword, verifyPassword, isFirebaseHash, verifySovereignJwt } = require("../crypto-auth");
const { StoreError } = require("../store-errors");
const { RESET_TOKEN_RE, hashResetToken, newPasswordError, accountNames, issuedBeforePasswordChange, findUserByLogin, createResetLink, INTERNAL_DOMAIN } = require("../password-reset");
const { AUDIT_ACTIONS } = require("../audit-log");
const { NEXT, EMAIL_RE, PASSWORD_MAX_LENGTH, foreignInternalEmail, UNSAFE_USERNAME_RE, sessionResponse, issueSosToken, REFRESH_TOKEN_PURPOSE } = require("../commun");

module.exports = function createComptesRoutes({ store, referral, registerDayLimit, authLimit, clientIp, isRateLimited, rejectTooManyAttempts, extractSosUser, audit, mailer }) {
    // Mots de passe faux sur un même compte, toutes adresses IP confondues : 10 fois la limite par IP.
    // Un seul inconnu (une adresse) ne peut plus bloquer le vrai pilote ; une attaque répartie reste freinée.
    const loginEmailLimit = { maxAttempts: authLimit.maxAttempts * 10, windowMs: authLimit.windowMs, hits: new Map() };
    // E-mails « mot de passe oublié » : 3 par compte et par heure, pour ne pas remplir la boîte d'un pilote
    const resetMailLimit = { maxAttempts: 3, windowMs: 60 * 60 * 1000, hits: new Map() };
    // Empreinte d'un mot de passe aléatoire, calculée une fois : sert de leurre quand l'email est inconnu
    let dummyHash = null;
    function dummyPasswordHash() {
        if (!dummyHash) dummyHash = hashPassword(crypto.randomBytes(24).toString("hex"));
        return dummyHash;
    }

    return async function handle(req, res, { pathname, body }) {
        // 2. INSCRIPTION UTILISATEUR SOUVERAINE (scrypt + JWT ES256)
        if (req.method === "POST" && pathname === "/api/v1/auth/register") {
            const { email, username, password, ref } = body;
            if (isRateLimited(`register:${clientIp(req)}`)) {
                rejectTooManyAttempts(res);
                return;
            }
            if (!email || !username || !password) {
                res.statusCode = 400;
                res.end(JSON.stringify({ error: "Email, pseudonyme et mot de passe requis." }));
                return;
            }
            const cleanEmail = String(email).trim().toLowerCase();
            const cleanUsername = String(username).trim();
            if (cleanEmail.length > 255 || !EMAIL_RE.test(cleanEmail) ||
                cleanUsername.length < 2 || cleanUsername.length > 64 || UNSAFE_USERNAME_RE.test(cleanUsername)) {
                res.statusCode = 400;
                res.end(JSON.stringify({ error: "Email (255 car. max) ou pseudonyme (2 à 64 car., sans < > \" ' & `) invalide." }));
                return;
            }
            if (foreignInternalEmail(cleanEmail, cleanUsername)) {
                res.statusCode = 400;
                res.end(JSON.stringify({ error: "Adresse email invalide." }));
                return;
            }
            // Même règle qu'au changement de mot de passe (password-reset.js) ; la connexion ne l'applique pas
            const weakPassword = newPasswordError(password, accountNames({ username: cleanUsername, email: cleanEmail }));
            if (weakPassword) {
                res.statusCode = 400;
                res.end(JSON.stringify({ error: weakPassword }));
                return;
            }

            if (isRateLimited(clientIp(req), registerDayLimit)) {
                rejectTooManyAttempts(res, registerDayLimit);
                return;
            }

            let userRecord;
            try {
                userRecord = await store.createUser({
                    uid: crypto.randomUUID(),
                    email: cleanEmail,
                    username: cleanUsername,
                    passwordHash: hashPassword(String(password)),
                    role: "user"
                });
            } catch (e) {
                if (e instanceof StoreError) {
                    res.statusCode = 409;
                    res.end(JSON.stringify({ error: e.message }));
                    return;
                }
                throw e;
            }

            await audit({ action: AUDIT_ACTIONS.AUTH_REGISTER, actorUid: userRecord.uid, actorRole: userRecord.role,
                targetType: "user", targetId: userRecord.uid });

            // Parrainage : ne fait jamais échouer l'inscription (referral.js)
            const parrainage = ref ? await referral.award(userRecord, ref) : null;

            res.statusCode = 201;
            res.end(JSON.stringify({ ...sessionResponse(userRecord), parrainage }));
            return;
        }

        // 3. CONNEXION UTILISATEUR SOUVERAINE
        if (req.method === "POST" && pathname === "/api/v1/auth/login") {
            const { email, password } = body;
            const cleanEmail = String(email || "").trim().toLowerCase();
            // Deux compteurs : par IP (balayage de comptes, attaque ciblée depuis une adresse) et par compte,
            // plus haut (attaque répartie sur beaucoup d'adresses : loginEmailLimit).
            // IP d'abord : une adresse bloquée ne crée plus de compteurs. Aucun compte ne dépasse 255
            // caractères : les adresses plus longues partagent un seul compteur (mémoire du serveur).
            if (isRateLimited(`login-ip:${clientIp(req)}`)) return rejectTooManyAttempts(res);
            const user = await findUserByLogin(store, cleanEmail);
            // Par compte, pas par texte saisi : pseudo et e-mail ne donnent pas deux fois plus d'essais
            const accountKey = user ? user.uid : cleanEmail.length > 255 ? "trop-long" : cleanEmail;
            if (isRateLimited(`login-email:${accountKey}`, loginEmailLimit)) return rejectTooManyAttempts(res);
            const plainPassword = String(password || "");
            // Même calcul (scrypt) que le compte existe ou non : le temps de réponse ne doit pas
            // révéler quels emails sont inscrits (OWASP ASVS v5.0.0 V6, énumération des comptes).
            const passwordOk = plainPassword.length <= PASSWORD_MAX_LENGTH &&
                verifyPassword(plainPassword, user ? user.passwordHash : dummyPasswordHash());

            if (!user || !passwordOk) {
                // Compte existant seulement : un email inconnu n'est jamais écrit dans le journal
                if (user) {
                    await audit({ action: AUDIT_ACTIONS.AUTH_LOGIN_FAILED, outcome: "denied", targetType: "user", targetId: user.uid });
                }
                res.statusCode = 401;
                res.end(JSON.stringify({ error: "Identifiants invalides." }));
                return;
            }

            // Compte banni : même règle que le renouvellement de session (route /auth/refresh)
            if (user.isBanned) {
                await audit({ action: AUDIT_ACTIONS.AUTH_LOGIN_FAILED, outcome: "denied", targetType: "user", targetId: user.uid,
                    details: { reason: "banned" } });
                res.statusCode = 403;
                res.end(JSON.stringify({ error: "Ce compte est suspendu. Écrivez à contact@mon50ccetmoi.com." }));
                return;
            }

            // Compte importé de Firebase : le mot de passe vient d'être vérifié, on remplace
            // l'empreinte Firebase par une empreinte au format du serveur (une seule fois).
            if (isFirebaseHash(user.passwordHash)) {
                try {
                    await store.updatePasswordHash(user.uid, rehashVerifiedPassword(String(password)));
                } catch (e) {
                    console.error("[SovereignServer] Conversion de l'empreinte Firebase impossible :", e.message);
                }
            }

            await audit({ action: AUDIT_ACTIONS.AUTH_LOGIN, actorUid: user.uid, actorRole: user.role, targetType: "user", targetId: user.uid });

            res.statusCode = 200;
            res.end(JSON.stringify(sessionResponse(user)));
            return;
        }

        // 3 ter. RENOUVELLEMENT DE LA SESSION : jeton de renouvellement (30 jours) → nouveau jeton de
        // session (1 h). Compte supprimé (RGPD) ou banni : refusé, il faudra se reconnecter.
        if (req.method === "POST" && pathname === "/api/v1/auth/refresh") {
            const authHeader = req.headers.authorization || "";
            const verif = authHeader.startsWith("Bearer ") ? verifySovereignJwt(authHeader.slice(7).trim()) : { valid: false };
            const claims = verif.valid && verif.payload.purpose === REFRESH_TOKEN_PURPOSE ? verif.payload : null;
            const user = claims ? await store.findUserById(claims.uid) : null;
            // shortcut: un jeton de session déjà émis vit encore 1 h au plus après un changement de mot de passe
            if (!user || user.isBanned || issuedBeforePasswordChange(claims, user)) {
                res.statusCode = 401;
                res.end(JSON.stringify({ error: "Session expirée. Reconnectez-vous." }));
                return;
            }
            res.statusCode = 200;
            res.end(JSON.stringify(sessionResponse(user)));
            return;
        }

        // 3 quater. MOT DE PASSE OUBLIÉ : le lien part par e-mail. Même réponse, donnée avant toute recherche, que le
        // compte existe ou non : ni le texte ni le temps ne disent qui est inscrit.
        if (req.method === "POST" && pathname === "/api/v1/auth/forgot-password") {
            if (isRateLimited(`forgot:${clientIp(req)}`)) return rejectTooManyAttempts(res);
            if (!mailer) {
                res.statusCode = 503;
                res.end(JSON.stringify({ error: "L'envoi automatique n'est pas en service. Écrivez à contact@mon50ccetmoi.com avec votre pseudo." }));
                return;
            }
            res.statusCode = 200;
            res.end(JSON.stringify({ ok: true }));
            try {
                const user = await findUserByLogin(store, body.identifier);
                if (!user || user.isBanned || user.email.endsWith(INTERNAL_DOMAIN) || isRateLimited(user.uid, resetMailLimit)) return;
                const link = await createResetLink(store, user.email);
                if (!link) return;
                await mailer.sendResetLink(user.email, link.url);
                await audit({ action: AUDIT_ACTIONS.AUTH_PASSWORD_RESET_LINK, targetType: "user", targetId: user.uid });
            } catch (e) {
                // Jamais le message : il peut contenir l'adresse du pilote
                console.error("[Mot de passe oublié] E-mail non envoyé :", e.code || e.name, e.responseCode || "");
            }
            return;
        }

        // 3 quinquies. NOUVEAU MOT DE PASSE avec un lien à usage unique
        if (req.method === "POST" && pathname === "/api/v1/auth/reset-password") {
            if (isRateLimited(`reset:${clientIp(req)}`)) {
                rejectTooManyAttempts(res);
                return;
            }
            const { token, password } = body;
            // Règle vérifiée d'abord : un mot de passe refusé ne fait pas perdre le lien
            const tokenHash = typeof token === "string" && RESET_TOKEN_RE.test(token) ? hashResetToken(token) : null;
            const account = tokenHash ? await store.findPasswordResetUser(tokenHash) : null;
            const ruleError = newPasswordError(password, account ? accountNames(account) : []);
            if (ruleError) {
                res.statusCode = 400;
                res.end(JSON.stringify({ error: ruleError }));
                return;
            }
            const uid = account ? await store.consumePasswordReset(tokenHash, hashPassword(password)) : null;
            if (!uid) {
                res.statusCode = 400;
                res.end(JSON.stringify({ error: "Ce lien n'est plus valable. Demandez-en un nouveau avec « Mot de passe oublié ? »." }));
                return;
            }
            await audit({ action: AUDIT_ACTIONS.AUTH_PASSWORD_RESET, actorUid: uid, targetType: "user", targetId: uid });
            res.statusCode = 200;
            res.end(JSON.stringify({ ok: true }));
            return;
        }

        // 3 bis. RENOUVELLEMENT DU JETON SOS (glissant) : avec un jeton SOS ou de session encore valide,
        // et seulement si le compte existe toujours.
        if (req.method === "POST" && pathname === "/api/v1/auth/sos-token") {
            const authUser = extractSosUser(req);
            const user = authUser ? await store.findUserById(authUser.uid) : null;
            if (!user || issuedBeforePasswordChange(authUser, user)) {
                res.statusCode = 401;
                res.end(JSON.stringify({ error: "Reconnectez-vous pour réactiver l'alerte SOS automatique." }));
                return;
            }
            res.statusCode = 200;
            res.end(JSON.stringify({ sosToken: issueSosToken(user.uid) }));
            return;
        }

        return NEXT;
    };
};
