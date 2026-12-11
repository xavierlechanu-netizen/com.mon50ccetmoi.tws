/**
 * blackbox-admin.js — Console des boîtiers (admin-blackbox.html) sur le serveur souverain, à la place
 * des Cloud Functions adminUpdateBlackboxStatus / adminAssignBlackbox / adminUnassignBlackbox /
 * adminUpdateBlackboxInfo retirées le 30/11/2026. Mêmes règles (functions/api/blackbox-core.js).
 *
 * Pas d'enregistrement de lot ici : un boîtier n'existe sur le serveur qu'avec sa clé, créée dans la
 * puce à la mise en service (tools/mise_en_service.py, route /api/v1/factory/units).
 * Attribution par l'email du client : il n'y a plus de commandes de boîtiers (vente retirée).
 */
"use strict";

const core = require("../../functions/api/blackbox-core");

class BlackboxAdminError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

const fail = (status, message) => { throw new BlackboxAdminError(status, message); };

function reasonOf(reason, required) {
    const r = core.sanitizeText(reason, 250);
    if (r === null) fail(400, "Motif trop long (250 caractères au plus).");
    if (required && r.length < 5) fail(400, "Un motif détaillé (5 caractères au moins) est obligatoire.");
    return r;
}

/**
 * @param {{store: object}} deps store : listBlackboxUnits, getBlackboxUnit, getBlackboxHistory,
 *   updateBlackboxUnit(serial, expectedStatus, changes, history), findUserByEmail
 */
function createBlackboxAdmin({ store }) {
    async function unitOr404(serial) {
        if (!core.isValidSerial(serial)) fail(400, "Numéro de série invalide.");
        const unit = await store.getBlackboxUnit(serial);
        if (!unit) fail(404, `Boîtier ${serial} introuvable.`);
        return unit;
    }

    return {
        list: () => store.listBlackboxUnits(),

        async history(serial) {
            await unitOr404(serial);
            return store.getBlackboxHistory(serial);
        },

        async setStatus(serial, { status, reason }, actorUid) {
            const unit = await unitOr404(serial);
            if (!core.isKnownStatus(status)) fail(400, "État inconnu.");
            if (unit.status === status) return { serial, status, unchanged: true };
            if (!core.canTransition(unit.status, status)) fail(409, `Passage interdit : de ${unit.status} à ${status}.`);
            if (core.isAssignmentOnlyTransition(unit.status, status)) {
                fail(409, "Ce passage se fait par « Attribuer » ou « Retirer au client ».");
            }
            const motif = reasonOf(reason, core.requiresReason(status));
            const changes = status === core.STATUSES.ACTIVE ? { status, activatedAt: new Date().toISOString() } : { status };
            await store.updateBlackboxUnit(serial, unit.status, changes,
                { action: "STATUS_CHANGED", actorUid, details: { from: unit.status, to: status, reason: motif } });
            return { serial, from: unit.status, status };
        },

        async assign(serial, { email, reason }, actorUid) {
            const unit = await unitOr404(serial);
            if (unit.status !== core.STATUSES.IN_STOCK) fail(409, `Seul un boîtier en stock s'attribue (état : ${unit.status}).`);
            const owner = typeof email === "string" ? await store.findUserByEmail(email.trim().toLowerCase()) : null;
            if (!owner) fail(404, "Aucun compte avec cet email.");
            const motif = reasonOf(reason, false);
            await store.updateBlackboxUnit(serial, unit.status, { status: core.STATUSES.SOLD, ownerUid: owner.uid },
                { action: "ASSIGNED_TO_OWNER", actorUid, details: { ownerUid: owner.uid, reason: motif } });
            return { serial, status: core.STATUSES.SOLD, ownerUid: owner.uid };
        },

        async unassign(serial, { reason }, actorUid) {
            const unit = await unitOr404(serial);
            if (unit.status !== core.STATUSES.SOLD && unit.status !== core.STATUSES.ACTIVE) {
                fail(409, `Seul un boîtier attribué ou actif se retire (état : ${unit.status}).`);
            }
            const motif = reasonOf(reason, true);
            await store.updateBlackboxUnit(serial, unit.status,
                { status: core.STATUSES.IN_STOCK, ownerUid: null, activatedAt: null },
                { action: "UNASSIGNED", actorUid, details: { prevOwnerUid: unit.ownerUid || null, reason: motif } });
            return { serial, status: core.STATUSES.IN_STOCK };
        },

        async updateInfo(serial, { firmwareVersion, bleMac, notes }, actorUid) {
            const unit = await unitOr404(serial);
            const changes = {};
            const what = [];
            if (firmwareVersion !== undefined) {
                if (firmwareVersion === "" || firmwareVersion === null) changes.firmwareVersion = null;
                else if (core.isValidFirmwareVersion(firmwareVersion)) changes.firmwareVersion = firmwareVersion.trim();
                else fail(400, "Version du logiciel invalide (ex. 1.0.0 ou 1.2.3-beta).");
                what.push("firmware");
            }
            if (bleMac !== undefined) {
                if (bleMac === "" || bleMac === null) changes.bleMac = null;
                else changes.bleMac = core.normalizeMac(bleMac) || fail(400, "Adresse Bluetooth invalide (AA:BB:CC:DD:EE:FF).");
                what.push("bluetooth");
            }
            if (notes !== undefined) {
                const n = core.sanitizeText(notes, 500);
                if (n === null) fail(400, "Notes trop longues (500 caractères au plus).");
                changes.notes = n || null;
                what.push("notes");
            }
            if (!what.length) return { serial, changed: [] };
            // Le texte des notes reste dans la fiche, pas dans l'historique (qui ne s'efface jamais)
            await store.updateBlackboxUnit(serial, unit.status, changes, { action: "INFO_UPDATED", actorUid, details: { changed: what } });
            return { serial, changed: what };
        },
    };
}

module.exports = { createBlackboxAdmin, BlackboxAdminError };
