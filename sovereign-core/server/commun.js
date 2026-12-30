/**
 * Règles partagées par plusieurs fichiers de routes/ : jetons, statut GOLD, formats acceptés.
 */
"use strict";

const { signSovereignJwt } = require("./crypto-auth");

/** Rendu par un fichier de routes/ quand la demande n'est pas pour lui : index.js essaie le suivant. */
const NEXT = Symbol("route suivante");

const SOS_DAY_MS = 24 * 3600 * 1000;
// Compte de plus de 7 jours : réserve SOS (routes/sos.js), seul à pouvoir dire disparu le danger d'un autre,
// et ses nids-de-poule restent 30 jours sans attendre qu'un autre pilote confirme
const TRUSTED_ACCOUNT_MS = 7 * 24 * 3600 * 1000;
// Jeton SOS : n'ouvre QUE l'alerte SOS (jamais une session). Une chute peut arriver des jours après
// la dernière saisie du mot de passe, alors que le jeton de session ne vit qu'une heure : l'appli
// garde ce jeton et le renouvelle (POST /api/v1/auth/sos-token) tant qu'elle est utilisée.
const SOS_TOKEN_PURPOSE = "sos";
const SOS_TOKEN_TTL_SEC = 30 * 24 * 3600;
const issueSosToken = (uid) => signSovereignJwt({ uid, purpose: SOS_TOKEN_PURPOSE }, { expiresInSec: SOS_TOKEN_TTL_SEC });
// Jeton de renouvellement (18/11/2026, phase A « comptes ») : le jeton de session ne vit qu'une heure,
// mais un pilote ne doit pas retaper son mot de passe à chaque page. Ce jeton de 30 jours n'ouvre QUE
// POST /api/v1/auth/refresh, qui vérifie à chaque fois que le compte existe encore et n'est pas banni,
// puis rend un nouveau jeton de session et un nouveau jeton de renouvellement (30 jours glissants).
const REFRESH_TOKEN_PURPOSE = "refresh";
const REFRESH_TOKEN_TTL_SEC = 30 * 24 * 3600;
const issueRefreshToken = (uid) => signSovereignJwt({ uid, purpose: REFRESH_TOKEN_PURPOSE }, { expiresInSec: REFRESH_TOKEN_TTL_SEC });

// Freemium (25/11/2026) : GPS et sécurité gratuits, le reste demande GOLD. Les comptes inscrits avant
// cette date sont « Fondateurs » : GOLD gratuit à vie (promesse faite aux premiers inscrits).
const FOUNDER_CUTOFF_MS = Date.parse("2026-11-26T00:00:00+01:00");

/** Compte GOLD : Fondateur, administrateur, ou abonnement payé encore en cours. */
function goldStatus(user, now = Date.now()) {
    const created = Date.parse(user.createdAt || "");
    const founder = Number.isFinite(created) && created < FOUNDER_CUTOFF_MS;
    const until = user.premiumUntil && Date.parse(user.premiumUntil) > now ? user.premiumUntil : null;
    return { gold: founder || user.role === "admin" || Boolean(until), founder, goldUntil: founder ? null : until };
}

/** Réponse commune de l'inscription, de la connexion et du renouvellement de session. */
function sessionResponse(user) {
    return {
        uid: user.uid,
        email: user.email,
        username: user.username,
        role: user.role,
        braveCoins: user.braveCoins || 0,
        createdAt: user.createdAt || null,
        ...goldStatus(user),
        token: signSovereignJwt({ uid: user.uid, role: user.role, username: user.username }),
        refreshToken: issueRefreshToken(user.uid),
        sosToken: issueSosToken(user.uid)
    };
}

// Inscription et connexion (audit du 16/11/2026)
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Phrases de passe acceptées jusqu'à la limite du hachage (crypto-auth.js : 256). Au-delà, l'inscription
// plantait (erreur 500) au lieu de répondre clairement ; à la connexion, rien n'est envoyé au hachage.
const PASSWORD_MAX_LENGTH = 256;
// Adresse interne d'un compte sans e-mail : elle sert à retrouver le pseudo (mot de passe oublié)
const foreignInternalEmail = (email, username) =>
    email.endsWith("@mon50cc.internal") && email !== `${username.toLowerCase()}@mon50cc.internal`;
// Le pseudo est affiché aux autres membres : ni balise, ni guillemet, ni caractère de contrôle
// eslint-disable-next-line no-control-regex
const UNSAFE_USERNAME_RE = /[<>"'&`\u0000-\u001f\u007f]/;
const isLat = (v) => typeof v === "number" && Number.isFinite(v) && v >= -90 && v <= 90;
const isLng = (v) => typeof v === "number" && Number.isFinite(v) && v >= -180 && v <= 180;

module.exports = {
    NEXT, EMAIL_RE, PASSWORD_MAX_LENGTH, foreignInternalEmail, UNSAFE_USERNAME_RE, isLat, isLng,
    TRUSTED_ACCOUNT_MS, SOS_DAY_MS, goldStatus, sessionResponse, issueSosToken, SOS_TOKEN_PURPOSE, REFRESH_TOKEN_PURPOSE,
};
