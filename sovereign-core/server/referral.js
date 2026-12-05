"use strict";

/**
 * Parrainage : à l'inscription, le parrain et le filleul reçoivent des points.
 *
 * Le code du parrain est son pseudonyme (ou son identifiant), transporté par le lien
 * d'invitation (src/js/referral.js) et renvoyé par l'appli au moment de l'inscription.
 *
 * Garde-fous : le motif REFERRAL_BONUS est `serverOnly` (functions/api/points-rules.js), donc
 * l'appli ne peut jamais se verser ces points elle-même ; son plafond journalier de 300 points
 * limite un parrain à 6 filleuls par jour ; une clé d'idempotence par filleul interdit de verser
 * deux fois ; et un compte ne peut pas se parrainer lui-même.
 *
 * Un parrainage raté (code inconnu, plafond atteint, parrain suspendu) ne doit JAMAIS faire
 * échouer l'inscription : `award` n'émet pas d'erreur, il rend ce qui a été versé.
 */

const REASON = "REFERRAL_BONUS";
const POINTS_PARRAIN = 50;
const POINTS_FILLEUL = 20;

/** Le pseudonyme tel qu'il voyage dans le lien : au plus 64 caractères, sans espaces en trop. */
function cleanCode(raw) {
    const code = String(raw == null ? "" : raw).trim();
    return code && code.length <= 64 ? code : null;
}

function createReferralService({ store, audit = async () => {} }) {
    /**
     * Verse les points au parrain et au filleul. N'émet jamais d'erreur.
     * @param {{uid: string, username: string}} filleul  le compte qui vient d'être créé
     * @param {string} code  le pseudonyme (ou l'identifiant) du parrain
     * @returns {Promise<{parrainUid: string, points: number}|null>}
     */
    async function award(filleul, code) {
        const propre = cleanCode(code);
        if (!propre || !filleul) return null;
        try {
            const parrain = (await store.findUserByUsername(propre)) || (await store.findUserById(propre));
            // Code inconnu, ou compte qui se parraine lui-même
            if (!parrain || parrain.uid === filleul.uid) return null;

            const verser = (uid, amount, description, idempotencyKey) => store.applyPointsTransaction({
                uid, action: "AWARD", reason: REASON, description, amount, idempotencyKey,
                metadata: { parrainUid: parrain.uid, filleulUid: filleul.uid },
                checkCaps: (quota) => ((quota[REASON] || 0) + amount > 300
                    ? { ok: false, reason: "Plafond journalier de parrainage atteint." }
                    : { ok: true }),
            });

            // Le parrain d'abord : s'il a atteint son plafond, le filleul garde quand même son bonus.
            let pourLeParrain = 0;
            try {
                // Pas de pseudo dans le grand livre : il ne s'efface pas, et l'autre compte peut demander son effacement (RGPD)
                await verser(parrain.uid, POINTS_PARRAIN, "Parrainage d'un nouveau pilote", `referral:${filleul.uid}`);
                pourLeParrain = POINTS_PARRAIN;
            } catch (e) {
                console.warn(`[Parrainage] Rien pour le parrain ${parrain.uid} : ${e.message}`);
            }
            await verser(filleul.uid, POINTS_FILLEUL, "Bienvenue, vous avez été parrainé", "referral-filleul");

            await audit({
                action: "points.referral", actorUid: filleul.uid, actorRole: "user",
                targetType: "user", targetId: parrain.uid,
                details: { pourLeParrain, pourLeFilleul: POINTS_FILLEUL },
            });
            return { parrainUid: parrain.uid, points: POINTS_FILLEUL };
        } catch (e) {
            console.warn(`[Parrainage] Échec pour « ${propre} » : ${e.message}`);
            return null;
        }
    }

    return { award };
}

module.exports = { createReferralService, cleanCode, REASON, POINTS_PARRAIN, POINTS_FILLEUL };
