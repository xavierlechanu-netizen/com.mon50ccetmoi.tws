import { db, auth, CONFIG, secureGetItem, secureSetItem } from './config.js';
import { registerAction } from './actionRegistry.js';
import { sovereignSession } from './sovereign.js';
import { createEffacementCompte, EFFACEMENT_TEXTES } from './effacement-compte.js';

// Droits RGPD sur ce téléphone : effacement du compte et export des données.
// L'écran « Vos Données, Vos Règles » (micro et caméra cochés d'avance, GPS « obligatoire ») a été retiré
// le 09/12/2026 : une case cochée d'avance n'est pas un consentement (CNIL). Restent le bandeau cookies
// (cookie-consent.js) et l'écran de localisation avec « Refuser » (gps-tracking.js).

// ─── Droit à l'effacement (RGPD art. 17) ──
// Par le serveur du VPS depuis le 19/11/2026 (effacement-compte.js) : la Cloud Function
// deleteUserAccount est coupée depuis le 14/11/2026. Sans session sur le serveur : demande par e-mail.
const effacementCompte = createEffacementCompte({ sovereign: sovereignSession, firebaseAuth: auth });

// Champ masqué (prompt() afficherait le mot de passe). Renvoie null si la personne annule.
function demanderMotDePasse() {
  const dialog = document.createElement("dialog");
  const form = document.createElement("form");
  form.method = "dialog";
  const label = document.createElement("label");
  label.textContent = "Tapez votre mot de passe pour supprimer le compte :";
  const input = document.createElement("input");
  input.type = "password";
  input.autocomplete = "current-password";
  input.required = true;
  input.style.cssText = "display:block; width:100%; margin:10px 0; padding:10px; box-sizing:border-box;";
  const ok = document.createElement("button");
  ok.value = "ok";
  ok.textContent = "Supprimer";
  const annuler = document.createElement("button");
  annuler.value = "non";
  annuler.textContent = "Annuler";
  annuler.formNoValidate = true;
  label.append(input);
  form.append(label, ok, " ", annuler);
  dialog.append(form);
  document.body.append(dialog);
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve(dialog.returnValue === "ok" ? input.value : null);
    });
  });
}

window.revokeAndEraseData = async function () {
  if (!confirm(EFFACEMENT_TEXTES.confirmation)) return;

  const sujet = "Demande d'effacement de mon compte (RGPD art. 17)";
  let motDePasse;
  if (effacementCompte.possible()) {
    motDePasse = await demanderMotDePasse();
    if (motDePasse === null) return;
  }
  const resultat = await effacementCompte.effacer(motDePasse);

  if (resultat.statut === "mot-de-passe") {
    alert(EFFACEMENT_TEXTES.motDePasse);
    return;
  }

  if (resultat.statut === "sans-session") {
    if (confirm(EFFACEMENT_TEXTES.sansSession)) window.location.href = rgpdMailto(sujet);
    return;
  }
  if (resultat.statut === "erreur") {
    console.error("[RGPD] Effacement sur le serveur :", resultat.erreur);
    if (confirm(EFFACEMENT_TEXTES.erreur(resultat.erreur && resultat.erreur.message))) {
      window.location.href = rgpdMailto(sujet);
    }
    return;
  }

  // Compte effacé sur le serveur (et ce téléphone déconnecté) : on efface aussi tout ce qui reste ici
  localStorage.clear();
  sessionStorage.clear();
  if ("caches" in window) {
    caches.keys().then((names) => names.forEach((name) => caches.delete(name))).catch(() => {});
  }
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.getRegistrations()
      .then((regs) => regs.forEach((reg) => reg.unregister()))
      .catch(() => {});
  }

  alert(EFFACEMENT_TEXTES.efface);
  window.location.href = "login.html";
};

// ─── Demande par e-mail (droits RGPD) ───────
// Seulement un objet de message : l'adresse de l'expéditeur suffit à retrouver le compte.
function rgpdMailto(subject) {
  return "mailto:contact@mon50ccetmoi.com?subject=" + encodeURIComponent(subject);
}

// Tout ce que notre serveur (VPS) garde du compte : points, carnet, garages, historique (GET /api/v1/rgpd/account).
// Avant le 10/12/2026 l'export lisait Firebase, fermé depuis le 24/11 : il ne contenait rien du serveur.
async function readServerData() {
  if (!sovereignSession.hasAccount()) {
    return { indisponible: "Reconnectez-vous avec votre email et votre mot de passe pour inclure les données du serveur, ou demandez-les à contact@mon50ccetmoi.com." };
  }
  try {
    return await sovereignSession.client.exportMyDataRgpd();
  } catch (e) {
    return { indisponible: "Serveur injoignable pour le moment : réessayez, ou demandez vos données à contact@mon50ccetmoi.com." };
  }
}

// ─── Export des données (droits d'accès et de portabilité, RGPD art. 15 et 20) ───────
window.exportMyData = async function () {
  try {
    const exportData = {
      _meta: {
        export_date: new Date().toISOString(),
        app: "mon50ccetmoi",
        format: "JSON (Format structuré portable)",
      },
      consent: JSON.parse(
        localStorage.getItem("privacy_consent_record") || "{}",
      ),
      session: (() => {
        try {
          return JSON.parse(localStorage.getItem("session") || "{}");
        } catch (e) {
          return {};
        }
      })(),
      preferences: {
        theme: localStorage.getItem("theme"),
        language: localStorage.getItem("language"),
        lite_mode: localStorage.getItem("lite_mode"),
        mic_consent: localStorage.getItem("cnil_mic"),
        cam_consent: localStorage.getItem("cnil_cam"),
      },
      vehicle: (() => {
        try {
          return JSON.parse(localStorage.getItem("vehicle_config") || "{}");
        } catch (e) {
          return {};
        }
      })(),
      wallet: {
        balance: localStorage.getItem("bvc_balance") || "0",
        total_mined: localStorage.getItem("bvc_total_mined") || "0",
      },
      habits: (() => {
        try {
          return JSON.parse(localStorage.getItem("driving_habits") || "{}");
        } catch (e) {
          return {};
        }
      })(),
      odometer: localStorage.getItem("total_km") || "0",
      donnees_serveur: await readServerData(),
      autres_donnees:
        "Signalements, messages, alertes et rapports enregistrés sur nos serveurs : copie complète " +
        "sur simple demande à contact@mon50ccetmoi.com (réponse sous un mois).",
    };

    const blob = new Blob([JSON.stringify(exportData, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `mon50ccetmoi_export_${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    alert(exportData.donnees_serveur?.indisponible
      ? `Export de ce téléphone téléchargé, SANS les données du serveur. ${exportData.donnees_serveur.indisponible}`
      : "✅ Export terminé : les données de ce téléphone et celles du serveur ont été téléchargées.");
  } catch (e) {
    console.error("Erreur export:", e);
    alert("Erreur lors de l'export.");
  }
};

// --- Action Registry (ESM) ---
registerAction('exportMyData', () => window.exportMyData());
registerAction('revokeAndEraseData', () => window.revokeAndEraseData());
registerAction('requestRgpdByEmail', () => { window.location.href = rgpdMailto("Exercice de mes droits RGPD"); });
