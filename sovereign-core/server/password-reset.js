/**
 * Mot de passe oublié (23/11/2026) : lien à usage unique, valable une heure.
 *
 * Compte avec une vraie adresse : le lien part tout seul par e-mail (route /auth/forgot-password, mailer.js).
 * Compte sans adresse : lien créé à la main sur le VPS (scripts/lien-mot-de-passe.js), après avoir vérifié
 * que la demande vient bien du pilote.
 */
"use strict";

const crypto = require("crypto");

const RESET_TTL_MS = 60 * 60 * 1000;
const RESET_PAGE = "https://mon50ccetmoi.com/mot-de-passe-oublie.html";
const RESET_TOKEN_RE = /^[a-f0-9]{64}$/;
const INTERNAL_DOMAIN = "@mon50cc.internal"; // compte sans e-mail
const PASSWORD_MAX_LENGTH = 256; // limite du hachage (crypto-auth.js)
const PASSWORD_MIN_LENGTH = 8;
const NEW_PASSWORD_RULE = `Le mot de passe doit contenir au moins ${PASSWORD_MIN_LENGTH} caractères (${PASSWORD_MAX_LENGTH} au plus).`;
const TOO_COMMON = "Ce mot de passe est trop facile à deviner. Choisissez plutôt une petite phrase, par exemple.";
// shortcut: liste courte écrite à la main, refusée aussi suivie de chiffres (« soleil2026! ») ; prendre les
// 3 000 mots de passe les plus courants (OWASP ASVS v5.0.0, 6.2.4) si des comptes se font deviner.
const COMMON = new Set((
    "motdepasse mdp motdepass monmotdepasse password passw0rd p@ssw0rd p@ssword pass passe secret bonjour bonsoir salut coucou bienvenue " +
    "azerty azertyazerty azertyuiop qwerty qwertyqwerty qwertyuiop qwertz qwerty123456 azer qsdfghjklm wxcvbn 1q2w3e4r 1a2b3c4d q1w2e3r4 " +
    "1qaz2wsx a1b2c3d4 abcd1234 aqwzsxedc abc abcd abcdef test tests essai admin administrateur administrator root user invite guest login " +
    "welcome iloveyou jetaime jetaimejetaime jtm amour monamour mamour moncoeur coeur doudou loulou loulette nounours chouchou cheri cherie " +
    "maman papa mamanpapa papamaman famille bebe princesse princess prince soleil sunshine etoile lune fleur papillon chocolat vanille " +
    "liberte bisous bisou calin caline minou minette choupette chaton chien titi toto tata tutu lapin dauphin tigrou panthere dragon monkey " +
    "football foot futbol soccer baseball marseille allezlom olympique paris parispsg lyon france lafrance bretagne corse superman batman " +
    "pokemon pikachu naruto starwars minecraft fortnite playstation nintendo google facebook instagram snapchat tiktok youtube iphone samsung " +
    "nicolas thomas alexandre julien camille marine pierre sandrine isabelle nathalie valentin juliette caroline michel jordan michael jennifer " +
    "computer internet ordinateur trustno1 letmein master shadow freedom whatever killer hello hellohello mustang harley ferrari yamaha " +
    "peugeot mon50cc mon50ccetmoi"
).split(" "));
const SUITES = ["01234567890123456789", "98765432109876543210", "abcdefghijklmnopqrstuvwxyz", "azertyuiopqsdfghjklmwxcvbn", "qwertyuiopasdfghjklzxcvbnm"];

const hashResetToken = (token) => crypto.createHash("sha256").update(token).digest("hex");

const sansAccents = (s) => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
// Sans les chiffres et symboles des deux bouts : « Soleil2026!! » → « soleil »
const noyau = (s) => sansAccents(s).replace(/^\P{L}+|\P{L}+$/gu, "");

/**
 * Règle des NOUVEAUX mots de passe. Jamais appliquée à la connexion : les anciens restent valables.
 * Aucune majuscule, chiffre ni symbole imposés (OWASP ASVS v5.0.0, 6.2.5). `names` : pseudo et e-mail, trop faciles à deviner.
 */
function newPasswordError(password, names = []) {
    if (typeof password !== "string" || password.length < PASSWORD_MIN_LENGTH || password.length > PASSWORD_MAX_LENGTH) return NEW_PASSWORD_RULE;
    const p = sansAccents(password);
    const mot = noyau(password);
    const easy = new Set(p).size < 5 || SUITES.some((s) => s.includes(p)) || COMMON.has(p) || COMMON.has(mot) ||
        names.some((n) => sansAccents(n) === p || (mot && noyau(n) === mot));
    return easy ? TOO_COMMON : null;
}

/** Pseudo et e-mail d'un compte, à refuser comme mot de passe. */
const accountNames = ({ username, email }) => [username, email, email.split("@")[0]];

/** Vrai pour un jeton émis avant le dernier changement de mot de passe : il ne se renouvelle plus. */
function issuedBeforePasswordChange(claims, user) {
    return Boolean(user.passwordChangedAt) && claims.iat < Math.floor(Date.parse(user.passwordChangedAt) / 1000);
}

/**
 * Compte désigné par un pseudo ou un e-mail. L'appli envoie « pseudo@mon50cc.internal » pour un pseudo : le pseudo
 * passe d'abord, car un compte qui a donné sa vraie adresse n'a plus cette adresse interne.
 */
async function findUserByLogin(store, identifier) {
    const id = String(identifier || "").trim().toLowerCase();
    if (!id || id.length > 255) return null;
    const pseudo = id.endsWith(INTERNAL_DOMAIN) ? id.slice(0, -INTERNAL_DOMAIN.length) : id;
    if (pseudo.includes("@")) return store.findUserByEmail(id);
    return (await store.findUserByUsername(pseudo)) || store.findUserByEmail(pseudo + INTERNAL_DOMAIN);
}

/** Crée le lien d'un pilote (pseudo ou e-mail, comme à la connexion). Null si compte inconnu ou banni. */
async function createResetLink(store, identifier, now = Date.now()) {
    const user = await findUserByLogin(store, identifier);
    if (!user || user.isBanned) return null;
    const token = crypto.randomBytes(32).toString("hex");
    const expiresAt = new Date(now + RESET_TTL_MS).toISOString();
    await store.createPasswordReset({ uid: user.uid, tokenHash: hashResetToken(token), expiresAt });
    return { uid: user.uid, username: user.username, url: `${RESET_PAGE}#token=${token}`, expiresAt };
}

module.exports = { RESET_TOKEN_RE, hashResetToken, newPasswordError, accountNames, issuedBeforePasswordChange, findUserByLogin, createResetLink, INTERNAL_DOMAIN };
