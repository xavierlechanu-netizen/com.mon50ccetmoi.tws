import { db, auth, CONFIG, secureGetItem, secureSetItem } from './config.js';
import { registerAction } from './actionRegistry.js';
import { sovereignSession } from './sovereign.js';
import { createEffacementCompte, EFFACEMENT_TEXTES } from './effacement-compte.js';

/* ═══════════════════════════════════════════════════════════════
   CONFORMITÉ GLOBALE : RGPD, CCPA, PIPL & GOOGLE PLAY CONSOLE
   ═══════════════════════════════════════════════════════════════ */

window.checkGlobalPrivacy = function () {
  const hasConsented = localStorage.getItem("global_privacy_consent");

  if (!hasConsented) {
    // CNIL : Ne PAS auto-accepter. Afficher la bannière et attendre le choix actif de l'utilisateur.
    window.preventAppLaunch = true;
    injectPrivacyBanner();
  } else {
    window.preventAppLaunch = false;
    if (typeof window.initVoiceAI === "function")
      setTimeout(window.initVoiceAI, 1000);
    if (typeof window.initZeroClickDestiny === "function")
      setTimeout(window.initZeroClickDestiny, 2000);
  }
};

function injectPrivacyBanner() {
  if (document.getElementById("global-privacy-banner")) return;

  const bannerHtml = `
    <div id="global-privacy-banner" class="fullscreen-overlay" style="background: rgba(0,0,0,0.95); backdrop-filter: blur(20px); color: #fff; z-index: 90000; position: fixed; top: 0; left: 0; width: 100vw; height: 100vh; overflow-y: auto; padding: 20px; box-sizing: border-box; font-family: 'Inter', sans-serif;">
        <div style="max-width: 500px; margin: 0 auto; padding-bottom: 50px;">
            <div style="text-align: center;">
                <i class="fa-solid fa-shield-halved" style="font-size: 4rem; color: #00ffcc; margin-bottom: 20px;"></i>
                <h2 style="margin: 0 0 10px 0; text-transform: uppercase;">Vos Données, Vos Règles</h2>
            </div>
            
            <div style="background: rgba(255,0,85,0.1); border-left: 4px solid #ff0055; padding: 15px; margin-bottom: 20px; border-radius: 5px;">
                <h3 style="margin: 0 0 10px 0; color: #ff0055; font-size: 1rem;"><i class="fa-brands fa-google-play"></i> Déclaration de Confidentialité</h3>
                <p style="color: #ccc; font-size: 0.9rem; line-height: 1.4; margin: 0;">
                    <strong>mon 50cc et moi</strong> collecte des données de localisation pour permettre la détection automatique de chute, la navigation GPS étape par étape, et le signalement de dangers à la communauté, uniquement lorsque l'application est ouverte. Votre position n'est pas collectée lorsque l'application est fermée.
                </p>
            </div>

            <div style="background: #111; padding: 15px; border-radius: 10px; margin-bottom: 15px;">
                <h3 style="color: #00b3ff; margin-top: 0; font-size: 1.1rem;">1. Europe (RGPD / CNIL)</h3>
                <label style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; border-bottom: 1px solid #333; padding-bottom: 10px;">
                    <span><i class="fa-solid fa-location-dot" style="color: #00b3ff;"></i> Accès GPS (Obligatoire)</span>
                    <input type="checkbox" id="privacy-gps" checked disabled style="transform: scale(1.5);">
                </label>
                <label style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; border-bottom: 1px solid #333; padding-bottom: 10px;">
                    <span><i class="fa-solid fa-microphone" style="color: #ff0055;"></i> Micro (IA Vocale)</span>
                    <input type="checkbox" id="privacy-mic" checked style="transform: scale(1.5);">
                </label>
                <label style="display: flex; justify-content: space-between; align-items: center;">
                    <span><i class="fa-solid fa-camera" style="color: #b700ff;"></i> Caméra (AR Vision)</span>
                    <input type="checkbox" id="privacy-cam" checked style="transform: scale(1.5);">
                </label>
            </div>

            <div style="background: #111; padding: 15px; border-radius: 10px; margin-bottom: 15px;">
                <h3 style="color: #ffb700; margin-top: 0; font-size: 1.1rem;">2. USA / Californie (CCPA)</h3>
                <label style="display: flex; justify-content: space-between; align-items: center;">
                    <span><i class="fa-solid fa-hand-holding-dollar" style="color: #ffb700;"></i> Ne pas vendre mes données<br><small style="color: #888;">"Do Not Sell My Personal Info"</small></span>
                    <input type="checkbox" id="privacy-ccpa" checked style="transform: scale(1.5);">
                </label>
            </div>

            <div style="background: #111; padding: 15px; border-radius: 10px; margin-bottom: 25px;">
                <h3 style="color: #ff0055; margin-top: 0; font-size: 1.1rem;">3. Chine (PIPL)</h3>
                <label style="display: flex; justify-content: space-between; align-items: center;">
                    <span><i class="fa-solid fa-globe" style="color: #ff0055;"></i> Transfert Transfrontalier<br><small style="color: #888;">Autoriser l'envoi des données vers les serveurs sécurisés en Europe.</small></span>
                    <input type="checkbox" id="privacy-pipl" checked style="transform: scale(1.5);">
                </label>
            </div>
            
            <button data-action="window.acceptGlobalPrivacy()" style="width: 100%; padding: 15px; background: #00ffcc; color: #000; font-weight: 900; font-size: 1.2rem; border: none; border-radius: 10px; cursor: pointer; text-transform: uppercase; margin-bottom: 10px;">J'ACCEPTE TOUT</button>
            <button data-action="window.refuseGlobalPrivacy()" style="width: 100%; padding: 15px; background: transparent; color: #fff; font-weight: 700; font-size: 1rem; border: 2px solid #fff; border-radius: 10px; cursor: pointer; text-transform: uppercase; margin-bottom: 15px;">REFUSER (fonctionnalités limitées)</button>
            <div style="text-align: center;">
                <button data-action="window.openPrivacyPolicy()" style="background: none; border: none; color: #888; text-decoration: underline; cursor: pointer;">Lire la Politique de Confidentialité</button>
            </div>
        </div>
    </div>
    
    <!-- PRIVACY POLICY MODAL -->
    <div id="privacy-policy-modal" class="hidden fullscreen-overlay" style="background: #111; color: #fff; z-index: 95000; position: fixed; top: 0; left: 0; width: 100vw; height: 100vh; overflow-y: auto; padding: 30px; box-sizing: border-box; font-family: 'Inter', sans-serif;">
        <button data-action="window.closePrivacyPolicy()" style="position: absolute; top: 20px; right: 20px; background: none; border: none; color: #fff; font-size: 2rem; cursor: pointer;"><i class="fa-solid fa-times"></i></button>
        <h2>Politique de Confidentialité Globale</h2>
        <p>En accord avec les règles Google Play et les lois RGPD (Europe), CCPA (USA) et PIPL (Chine).</p>
        
        <h3>1. Accès à la Localisation (Google Play)</h3>
        <p>Notre application utilise votre position GPS uniquement lorsqu'elle est ouverte (navigation, détection de chute, signalement de dangers, Score Éco et Radar Social). Votre position n'est pas collectée lorsque l'application est fermée ou en arrière-plan. Ces données ne sont pas revendues.</p>
        
        <h3>2. Europe (RGPD) & Privacy by Design</h3>
        <p>Vos données sont traitées de façon sécurisée (AES-256). Vous disposez d'un droit inconditionnel à l'oubli. La fonction "Supprimer mes données" écrase vos données locales et purge irrévocablement votre compte sur le Cloud Firebase.</p>

        <h3>3. USA (CCPA)</h3>
        <p>Nous ne vendons AUCUNE de vos données personnelles à des tiers. Vous pouvez exprimer votre choix en cochant la case "Do Not Sell".</p>

        <h3>4. Chine (PIPL)</h3>
        <p>Si vous résidez en Chine, vous devez consentir explicitement au transfert transfrontalier de vos données vers nos serveurs situés en Europe.</p>
    </div>
    `;

  document.body.insertAdjacentHTML("beforeend", bannerHtml);
}

window.acceptGlobalPrivacy = function () {
  const gpsChecked = document.getElementById("privacy-gps").checked;
  const micChecked = document.getElementById("privacy-mic").checked;
  const camChecked = document.getElementById("privacy-cam").checked;
  const ccpaChecked = document.getElementById("privacy-ccpa").checked;
  const piplChecked = document.getElementById("privacy-pipl").checked;

  if (!gpsChecked) {
    alert(
      "Attention : L'application nécessite obligatoirement l'accès au GPS pour fonctionner.",
    );
    return;
  }
  if (!piplChecked) {
    alert(
      "Information (PIPL) : L'application est hébergée en Europe. Si vous n'autorisez pas le transfert transfrontalier, le Cloud ne pourra pas fonctionner.",
    );
  }

  const consentRecord = {
    gps: true,
    mic: micChecked,
    cam: camChecked,
    ccpa_do_not_sell: ccpaChecked,
    pipl_crossborder: piplChecked,
    timestamp: new Date().toISOString(),
    version: "v110.00.00",
  };

  localStorage.setItem("global_privacy_consent", "true");
  localStorage.setItem("cnil_consent", "true"); // legacy support
  localStorage.setItem("legal_consent_accepted", "true"); // bypass app-core modal
  localStorage.setItem("location_consent_accepted", "true"); // Fix GPS blocage
  localStorage.setItem("rgpd_gps_consent", "true"); // Fix Privacy manager
  localStorage.setItem("privacy_consent_record", JSON.stringify(consentRecord));
  localStorage.setItem("cnil_mic", micChecked ? "true" : "false");
  localStorage.setItem("cnil_cam", camChecked ? "true" : "false");

  const banner = document.getElementById("global-privacy-banner");
  if (banner) banner.remove();

  window.preventAppLaunch = false;

  if (micChecked && typeof window.initVoiceAI === "function")
    setTimeout(window.initVoiceAI, 1000);
  if (typeof window.initZeroClickDestiny === "function")
    setTimeout(window.initZeroClickDestiny, 2000);

  if (typeof speak === "function")
    speak("Conformité internationale validée. Bienvenue.");
};

window.openPrivacyPolicy = function () {
  const modal = document.getElementById("privacy-policy-modal");
  if (modal) modal.classList.remove("hidden");
};

window.refuseGlobalPrivacy = function () {
  // CNIL : L'utilisateur refuse les cookies optionnels mais accepte les essentiels (GPS obligatoire)
  const consentRecord = {
    gps: true, // Obligatoire pour le fonctionnement
    mic: false,
    cam: false,
    ccpa_do_not_sell: true,
    pipl_crossborder: false,
    refused: true,
    timestamp: new Date().toISOString(),
    version: "v110.00.00",
  };

  localStorage.setItem("global_privacy_consent", "refused");
  localStorage.setItem("privacy_consent_record", JSON.stringify(consentRecord));
  localStorage.setItem("cnil_mic", "false");
  localStorage.setItem("cnil_cam", "false");

  const banner = document.getElementById("global-privacy-banner");
  if (banner) banner.remove();

  window.preventAppLaunch = false;

  alert(
    "Vous avez refusé les cookies optionnels. L'application fonctionnera avec des fonctionnalités limitées (pas de commandes vocales ni de réalité augmentée).",
  );
};

window.closePrivacyPolicy = function () {
  const modal = document.getElementById("privacy-policy-modal");
  if (modal) modal.classList.add("hidden");
};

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

// Profil enregistré sur le serveur (Firestore, users/{uid}) : son propriétaire peut le lire.
async function readServerProfile() {
  try {
    const user = window.auth && window.auth.currentUser;
    if (!user || !window.db) return null;
    const snap = await window.db.collection("users").doc(user.uid).get();
    if (!snap.exists) return null;
    return JSON.parse(JSON.stringify(snap.data())); // dates Firestore → objets simples
  } catch (e) {
    return { indisponible: "Profil serveur illisible pour le moment : demandez-le à contact@mon50ccetmoi.com." };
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
      profil_serveur: await readServerProfile(),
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

    alert(
      "✅ Export terminé : vos données de ce téléphone et votre profil ont été téléchargés.",
    );
  } catch (e) {
    console.error("Erreur export:", e);
    alert("Erreur lors de l'export.");
  }
};

// ─── Vérification au chargement ─────────────────
document.addEventListener("DOMContentLoaded", () => {
  if (!localStorage.getItem("global_privacy_consent")) {
    setTimeout(window.checkGlobalPrivacy, 500);
  } else {
    window.checkGlobalPrivacy();
  }
});

// --- Action Registry (ESM) ---
registerAction('injectPrivacyBanner', injectPrivacyBanner);
registerAction('exportMyData', () => window.exportMyData());
registerAction('revokeAndEraseData', () => window.revokeAndEraseData());
registerAction('closePrivacyPolicy', () => window.closePrivacyPolicy());
registerAction('requestRgpdByEmail', () => { window.location.href = rgpdMailto("Exercice de mes droits RGPD"); });
