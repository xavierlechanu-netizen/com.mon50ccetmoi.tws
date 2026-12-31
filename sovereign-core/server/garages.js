/**
 * garages.js — Espace garage et carnet d'entretien (remplacent Firestore, fermé le 24/11/2026).
 *
 * - Un garage partenaire (droit d'entrée payé : payments.js) remplit sa fiche et apparaît sur la carte.
 * - Le pilote donne son accord en montrant un code à 6 chiffres (15 minutes, un seul usage) ;
 *   le garage peut alors inscrire ses interventions dans le carnet du pilote. Le pilote voit ses
 *   garages et peut retirer l'accord à tout moment (les interventions déjà notées restent à lui).
 * - Une intervention notée par un garage est une PREUVE : scellée dans le coffre des preuves
 *   (Object Lock 5 ans, comme la Boîte Noire) avant d'être enregistrée, puis jamais modifiée ni
 *   effacée, même avec le compte (migration 009, RGPD art. 17.3.e).
 * - Carnet amateur (27/12/2026) : ce que le pilote note lui-même (garage_uid NULL). Lui seul l'écrit et
 *   l'efface ; les garages qui ont son accord le lisent, tant qu'il ne le retire pas.
 */
"use strict";

const crypto = require("crypto");

const CODE_TTL_MS = 15 * 60 * 1000;
// Charte des garages partenaires, article 6 : après 3 codes erronés, ajout de client verrouillé 7 minutes
const CODE_MAX_ERRORS = 3;
const CODE_LOCK_MS = 7 * 60 * 1000;
const CODE_RE = /^\d{6}$/;
// Texte d'une ligne : ni caractère de contrôle, ni chevron (le texte est affiché chez d'autres)
// eslint-disable-next-line no-control-regex -- les caractères de contrôle sont justement ceux qu'on refuse
const LINE_RE = /^[^\u0000-\u001f\u007f<>]*$/;
const PHONE_RE = /^[0-9 +.]{6,20}$/;
// Stricte : l'adresse finit dans un lien « mailto: » chez les pilotes (ni « ? », ni « , », ni retour à la ligne)
const EMAIL_RE = /^[a-z0-9._+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;

/** Champ facultatif : null s'il est vide, undefined s'il est invalide. */
const optional = (value, re, max) => {
    const s = String(value || "").trim();
    return s === "" ? null : s.length <= max && re.test(s) ? s : undefined;
};

class GarageError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

function text(value, min, max) {
    const s = typeof value === "string" ? value.trim() : "";
    return s.length >= min && s.length <= max && LINE_RE.test(s) ? s : null;
}

/** Kilométrage facultatif : entier de 0 à 1 000 000, sinon null. */
function km(value) {
    if (value === undefined || value === null || value === "") return null;
    const n = Number(value);
    return Number.isInteger(n) && n >= 0 && n <= 1000000 ? n : undefined;
}

const hashCode = (code) => crypto.createHash("sha256").update(`garage-code:${code}`).digest("hex");

function profileFromBody(body) {
    const name = text(body.name, 2, 80);
    const address = text(body.address, 5, 160);
    const phone = optional(body.phone, PHONE_RE, 20);
    const email = optional(body.email, EMAIL_RE, 254);
    const lat = Number(body.lat);
    const lng = Number(body.lng);
    if (!name || !address || phone === undefined || email === undefined || !Number.isFinite(lat) || !Number.isFinite(lng)
        || lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
    return { name, address, phone, email, lat, lng };
}

function logFromBody(body) {
    const category = text(body.category, 1, 40);
    const description = body.description ? text(body.description, 0, 300) : "";
    const kilometres = km(body.km);
    if (!category || description === null || kilometres === undefined) return null;
    return { category, description, km: kilometres };
}

function createGaragesService({ store, wormVault, now = () => Date.now() }) {
    const codeErrors = new Map(); // uid du garage → { count, lockedUntil } (codes erronés à la suite)
    async function connectedUser(authUser) {
        const user = authUser ? await store.findUserById(authUser.uid) : null;
        if (!user) throw new GarageError(401, "Connectez-vous pour continuer.");
        return user;
    }

    async function certifiedGarage(authUser) {
        const user = await connectedUser(authUser);
        if (!user.isCertifiedGarage) {
            throw new GarageError(403, "Espace réservé aux garages partenaires (droit d'entrée de 50 € TTC).");
        }
        // Sa session vit encore 1 h après la suspension : il ne doit plus sceller de preuves indélébiles
        if (user.isBanned) throw new GarageError(403, "Ce compte est suspendu. Écrivez à contact@mon50ccetmoi.com.");
        return user;
    }

    return {
        /** Carte des pilotes : garages partenaires ayant rempli leur fiche (sans identifiant interne). */
        async publicList() {
            return { garages: await store.listCertifiedGarages() };
        },

        async dashboard(authUser) {
            const garage = await certifiedGarage(authUser);
            const [profile, clients, logs, notes] = await Promise.all([
                store.getGarageProfile(garage.uid),
                store.listGarageClients(garage.uid),
                store.listMaintenanceByGarage(garage.uid, 200),
                store.listClientNotes(garage.uid, 200),
            ]);
            return { profile, clients, logs, notes };
        },

        async saveProfile(authUser, body = {}) {
            const garage = await certifiedGarage(authUser);
            const profile = profileFromBody(body);
            if (!profile) throw new GarageError(400, "Fiche incomplète : nom, adresse trouvée sur la carte, téléphone et e-mail valides.");
            await store.saveGarageProfile(garage.uid, profile);
            return { profile };
        },

        /** Le garage saisit le code montré par le pilote : il devient son garage. */
        async linkClient(authUser, body = {}) {
            const garage = await certifiedGarage(authUser);
            const prev = codeErrors.get(garage.uid);
            if (prev && prev.lockedUntil > now()) {
                const minutes = Math.ceil((prev.lockedUntil - now()) / 60000);
                throw new GarageError(429, `Trois codes erronés : ajout de client verrouillé, réessayez dans ${minutes} min.`);
            }
            const code = String(body.code || "").trim();
            const grant = CODE_RE.test(code) ? await store.consumeGarageCode(hashCode(code)) : null;
            if (!grant) {
                const count = (prev && !prev.lockedUntil ? prev.count : 0) + 1;
                if (count >= CODE_MAX_ERRORS) {
                    codeErrors.set(garage.uid, { count: 0, lockedUntil: now() + CODE_LOCK_MS });
                    throw new GarageError(429, "Trois codes erronés : ajout de client verrouillé 7 minutes.");
                }
                codeErrors.set(garage.uid, { count, lockedUntil: 0 });
                throw new GarageError(404, "Code inconnu ou expiré : demandez au pilote d'en afficher un nouveau.");
            }
            codeErrors.delete(garage.uid);
            if (grant.pilotUid === garage.uid) throw new GarageError(400, "Ce code est le vôtre.");
            await store.linkGarageClient({ garageUid: garage.uid, pilotUid: grant.pilotUid, km: grant.km });
            const client = (await store.listGarageClients(garage.uid)).find((c) => c.pilotUid === grant.pilotUid);
            return { client };
        },

        /** Intervention scellée dans le carnet d'un pilote qui a donné son accord. */
        async addGarageLog(authUser, body = {}) {
            const garage = await certifiedGarage(authUser);
            const pilotUid = String(body.pilotUid || "");
            const log = logFromBody(body);
            if (!log) throw new GarageError(400, "Intervention invalide : catégorie, description (300 caractères au plus), kilométrage.");
            if (!(await store.isGarageClient(garage.uid, pilotUid))) {
                throw new GarageError(403, "Ce pilote ne vous a pas donné son accord (ou l'a retiré).");
            }
            // Scellée d'abord : sans preuve dans le coffre, rien n'est écrit au carnet
            const proof = await wormVault.sealTelemetryEvidence(pilotUid, {
                kind: "maintenance", pilotUid, garageUid: garage.uid, ...log, sealedAt: new Date(now()).toISOString(),
            });
            return { log: await store.addMaintenanceLog({ pilotUid, garageUid: garage.uid, ...log,
                wormStoragePath: proof.storagePath, wormSha256Hex: proof.sha256Hex }) };
        },

        async pilotCarnet(authUser) {
            const pilot = await connectedUser(authUser);
            const [logs, garages] = await Promise.all([
                store.listMaintenanceByPilot(pilot.uid, 500),
                store.listPilotGarages(pilot.uid),
            ]);
            return { logs, garages };
        },

        /** Carnet amateur : entretien noté par le pilote lui-même. */
        async addPilotNote(authUser, body = {}) {
            const pilot = await connectedUser(authUser);
            const log = logFromBody(body);
            if (!log) throw new GarageError(400, "Entretien invalide : 300 caractères au plus, sans « < » ni « > ».");
            return { log: await store.addMaintenanceLog({ pilotUid: pilot.uid, ...log }) };
        },

        async deletePilotNote(authUser, id) {
            const pilot = await connectedUser(authUser);
            if (!(await store.deletePilotNote(pilot.uid, Number(id)))) throw new GarageError(404, "Entretien introuvable dans votre carnet.");
            return { deleted: true };
        },

        /** Code d'accord à montrer au garage (remplace le précédent). */
        async createCode(authUser, body = {}) {
            const pilot = await connectedUser(authUser);
            const kilometres = km(body.km);
            if (kilometres === undefined) throw new GarageError(400, "Kilométrage invalide.");
            const expiresAt = new Date(now() + CODE_TTL_MS).toISOString();
            for (let i = 0; i < 5; i++) {
                const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
                if (await store.saveGarageCode({ pilotUid: pilot.uid, codeHash: hashCode(code), km: kilometres, expiresAt })) {
                    return { code, expiresAt };
                }
            }
            throw new GarageError(503, "Réessayez dans un instant.");
        },

        async revokeGarage(authUser, garageUid) {
            const pilot = await connectedUser(authUser);
            if (!(await store.unlinkGarageClient(String(garageUid || ""), pilot.uid))) {
                throw new GarageError(404, "Ce garage n'a pas (ou plus) accès à votre carnet.");
            }
            return { revoked: true };
        },
    };
}

module.exports = { createGaragesService, GarageError, hashCode, CODE_TTL_MS, CODE_MAX_ERRORS, CODE_LOCK_MS };
