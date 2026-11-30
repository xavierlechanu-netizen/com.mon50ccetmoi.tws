import { registerAction } from './actionRegistry.js';

/**
 * Parrainage (30/11/2026) : le bouton « Parrainer un ami » partage un lien d'invitation.
 *
 * Le code du parrain voyage dans l'URL (?ref=…) et l'appli le garde sur l'appareil du filleul.
 * Les points sont versés par le serveur à l'inscription du filleul (sovereign-core/server/referral.js) :
 * 50 au parrain, 20 au filleul. Le motif REFERRAL_BONUS est réservé au serveur
 * (functions/api/points-rules.js), donc l'appli ne peut jamais se les attribuer elle-même.
 * L'ancien versement écrivait dans la collection Firestore `referral_rewards`, en pause depuis
 * le 24/11/2026 : il échouait en silence, il est retiré.
 */

export const REFERRAL_ORIGIN = "https://mon50ccetmoi.com";

/** Lien d'invitation pour ce code de parrain. */
export function buildReferralUrl(code, origin = REFERRAL_ORIGIN) {
  return `${origin}/?ref=${encodeURIComponent(code)}`;
}

/** Code du parrain gardé sur cet appareil par un lien d'invitation, ou null. */
export function getReferralCode() {
  try {
    return localStorage.getItem("referredBy") || null;
  } catch {
    return null;
  }
}

window.ReferralManager = {
  init: function () {
    this.captureReferralCode();
  },

  /** Garde le code du parrain trouvé dans l'URL (?ref=…), pour le jour où le serveur le versera. */
  captureReferralCode: function () {
    const refCode = new URLSearchParams(window.location.search).get("ref");
    if (refCode && !localStorage.getItem("referredBy")) {
      localStorage.setItem("referredBy", refCode);
    }
  },

  /** Bouton « Parrainer un ami » : partage, ou copie dans le presse-papiers. */
  shareReferralLink: async function () {
    if (!window.session || !window.session.uid) {
      alert("Connectez-vous pour obtenir votre lien de parrainage.");
      return;
    }

    const myRefCode = window.session.username || window.session.uid;
    const shareUrl = buildReferralUrl(myRefCode);
    const shareText =
      "Je roule avec mon50ccetmoi : GPS sans autoroute, alerte SOS et dangers signalés par les pilotes. C'est gratuit, et avec mon lien on gagne tous les deux des points !";

    if (navigator.share) {
      try {
        await navigator.share({ title: "mon50ccetmoi", text: shareText, url: shareUrl });
      } catch (err) {
        console.warn("[Parrainage] Partage annulé :", err);
      }
      return;
    }
    try {
      await navigator.clipboard.writeText(`${shareText}\n${shareUrl}`);
      alert("Lien d'invitation copié : collez-le dans un message.");
    } catch {
      alert(`Votre lien d'invitation :\n${shareUrl}`);
    }
  },
};

registerAction("shareReferralLink", () => window.ReferralManager.shareReferralLink());

window.addEventListener("DOMContentLoaded", () => {
  window.ReferralManager.init();
});
