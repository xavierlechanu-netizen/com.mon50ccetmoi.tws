/**
 * Partage de position avec d'autres pilotes : 18 ans et plus (03/12/2026).
 * Ne concerne JAMAIS l'alerte SOS ni la détection de chute.
 * shortcut: âge déclaré, non vérifié ; vérification plus forte si un juriste le demande.
 */
"use strict";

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

function ageStatus(user, now = Date.now()) {
    const age = ageOf(user.birthDate, now);
    return { birthDateKnown: age !== null, canShare: age !== null && age >= 18 };
}

module.exports = { ageOf, ageStatus };
