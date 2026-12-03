/**
 * Accord parental (03/12/2026) : avant 18 ans, aucune position partagée avec d'autres pilotes sans
 * l'accord d'un parent, donné par SMS. Ne concerne JAMAIS l'alerte SOS ni la détection de chute.
 * shortcut: signature électronique « simple » (code reçu par SMS) ; rien ne prouve que le numéro
 * est bien celui d'un parent. Passer à une vérification plus forte si un juriste le demande.
 */
"use strict";

const crypto = require("crypto");
const { normalizeFrenchMobile } = require("./sms-ovh");

const TEXT_VERSION = "2026-12-03";
const PAGE_URL = "https://mon50ccetmoi.com/accord-parental.html";
const CODE_TTL_MS = 10 * 60 * 1000;
const CODE_MAX_TRIES = 5;
const DAY_MS = 24 * 60 * 60 * 1000;
const SMS_PER_ACCOUNT_PER_DAY = 6; // demandes et codes confondus
const SMS_PER_DAY = 30; // à part du budget SOS : ces SMS ne doivent jamais le consommer

const sha256 = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");

class ParentalError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

/** Âge en années révolues, ou null si la date (AAAA-MM-JJ) n'est pas une vraie date plausible. */
function ageOf(birthDate, now = Date.now()) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(birthDate))) return null;
    const born = new Date(`${birthDate}T00:00:00Z`);
    if (Number.isNaN(born.getTime()) || born.toISOString().slice(0, 10) !== birthDate) return null;
    const today = new Date(now);
    let age = today.getUTCFullYear() - born.getUTCFullYear();
    if (today.toISOString().slice(5, 10) < birthDate.slice(5)) age -= 1;
    return age >= 5 && age <= 120 ? age : null;
}

function parentalStatus(user, now = Date.now()) {
    const age = ageOf(user.birthDate, now);
    const consented = Boolean(user.parental?.consentedAt && !user.parental.withdrawnAt);
    return {
        birthDateKnown: age !== null,
        minor: age !== null && age < 18,
        consented,
        canShare: age !== null && (age >= 18 || consented),
    };
}

function createParentalService({ store, smsClient, audit, actions, now = Date.now }) {
    let sent = []; // { t, uid }

    async function sendSms(uid, phone, message) {
        if (!smsClient) throw new ParentalError(503, "Envoi de SMS indisponible. Réessayez plus tard.");
        sent = sent.filter((s) => now() - s.t < DAY_MS);
        if (sent.length >= SMS_PER_DAY || sent.filter((s) => s.uid === uid).length >= SMS_PER_ACCOUNT_PER_DAY) {
            throw new ParentalError(429, "Trop de SMS aujourd'hui. Réessayez demain.");
        }
        sent.push({ t: now(), uid });
        const result = await smsClient.send({ receivers: [phone], message });
        if (!result.validReceivers.length) throw new ParentalError(502, "Le SMS n'est pas parti. Vérifiez le numéro.");
    }

    async function byToken(token) {
        const user = /^[0-9a-f]{48}$/.test(String(token)) ? await store.findUserByParentalToken(sha256(token)) : null;
        if (!user) throw new ParentalError(404, "Lien invalide ou remplacé par un plus récent.");
        return user;
    }

    const note = (uid, step) => audit({ action: actions.PARENTAL_CONSENT, actorUid: uid, targetType: "user",
        targetId: uid, details: { step } });

    return {
        status: (user) => parentalStatus(user, now()),

        /** Enregistrée une seule fois : sinon un mineur la changerait pour passer. */
        async setBirthDate(user, birthDate) {
            if (user.birthDate) throw new ParentalError(409, "Date de naissance déjà enregistrée. Erreur ? Écrivez à contact@mon50ccetmoi.com.");
            if (ageOf(birthDate, now()) === null) throw new ParentalError(400, "Date de naissance invalide.");
            await store.setParental(user.uid, { birthDate });
            return parentalStatus({ ...user, birthDate }, now());
        },

        /** Le mineur demande l'accord : deux anges gardiens différents, le premier est un parent. */
        async request(user, { parentPhone, secondPhone }) {
            if (!parentalStatus(user, now()).minor) throw new ParentalError(400, "Réservé aux moins de 18 ans.");
            const parent = normalizeFrenchMobile(parentPhone);
            const second = normalizeFrenchMobile(secondPhone);
            if (!parent || !second || parent === second) {
                throw new ParentalError(400, "Il faut deux numéros de mobile différents (06 ou 07), le premier d'un parent.");
            }
            const token = crypto.randomBytes(24).toString("hex");
            const pseudo = String(user.username || "").replace(/[^\p{L}\p{N}_-]/gu, "").slice(0, 30) || "Votre enfant";
            await sendSms(user.uid, parent, `mon50ccetmoi : ${pseudo} demande votre accord parental pour partager sa position. ` +
                `Lire et repondre : ${PAGE_URL}#t=${token}`);
            // Le numéro du 2e ange gardien n'est pas gardé (comme pour le SOS)
            await store.setParental(user.uid, { parental: { tokenHash: sha256(token), phone: parent } });
            await note(user.uid, "demande");
            return { ok: true };
        },

        async describe(token) {
            const user = await byToken(token);
            return { pseudo: user.username, consented: parentalStatus(user, now()).consented, textVersion: TEXT_VERSION };
        },

        async sendCode(token) {
            const user = await byToken(token);
            const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
            await sendSms(user.uid, user.parental.phone, `mon50ccetmoi : votre code d'accord parental est ${code} (valable 10 min).`);
            await store.setParental(user.uid, { parental: { ...user.parental,
                codeHash: sha256(`${token}:${code}`), codeExpires: now() + CODE_TTL_MS, codeTries: 0 } });
            return { ok: true };
        },

        /** Accord (accept: true) ou retrait (accept: false), toujours avec le code reçu par SMS. */
        async answer(token, { code, accept, parentName }) {
            const user = await byToken(token);
            const { codeHash, codeExpires, codeTries = 0, ...rest } = user.parental;
            if (!codeHash || codeExpires < now() || codeTries >= CODE_MAX_TRIES) {
                throw new ParentalError(400, "Code expiré : demandez un nouveau code.");
            }
            if (sha256(`${token}:${code}`) !== codeHash) {
                await store.setParental(user.uid, { parental: { ...user.parental, codeTries: codeTries + 1 } });
                throw new ParentalError(400, "Code incorrect.");
            }
            const at = new Date(now()).toISOString();
            if (accept === true) {
                const name = String(parentName || "").trim().slice(0, 100);
                if (name.length < 3) throw new ParentalError(400, "Écrivez votre nom et votre prénom.");
                await store.setParental(user.uid, { parental: { ...rest, parentName: name, consentedAt: at,
                    textVersion: TEXT_VERSION, withdrawnAt: null } });
            } else {
                await store.setParental(user.uid, { parental: { ...rest, withdrawnAt: at } });
            }
            await note(user.uid, accept === true ? "accord" : "retrait");
            return { ok: true, consented: accept === true };
        },
    };
}

module.exports = { createParentalService, ParentalError, parentalStatus, ageOf, TEXT_VERSION };
