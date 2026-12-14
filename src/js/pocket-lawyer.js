import { db, auth, CONFIG, secureGetItem, secureSetItem } from './config.js';
import { registerAction } from './actionRegistry.js';
import { analyseContract, contractSummary, readPdfText } from './contract-reader.js';

/**
 * ⚖️ NEXUS ATLAS JURIDIQUE - MODULE D'INFORMATION JURIDIQUE
 * Questions sur le droit français (legal-database.js) et lecture de contrat. « Vérifier mon stationnement » retiré le 10/12/2026 : rien n'était vérifié.
 */

window.PocketLawyer = {
  isOpen: false,
  toggleLawyer: function () {
    if (this.isOpen) {
      this.closeLawyer();
    } else {
      this.openLawyer();
    }
  },

  open: function () {
    return this.openLawyer();
  },

  openLawyer: function () {
    const isAdmin = (typeof window.session !== "undefined" && window.session?.role === "admin") || 
                    (typeof window.session !== "undefined" && window.session?.email === "admin@mon50ccetmoi.com") ||
                    (typeof window.isAdmin === "function" && window.isAdmin());

    // Pour la consultation informative de la jurisprudence et des textes, l'accès est libre (AI Act & transparence juridique)
    // Seule la génération d'un recours officiel déduit des BVC Points.
    if (!isAdmin && typeof window.BVCManager !== "undefined") {
      const price = 5;
      if (window.BVCManager.balance < price && window.BVCManager.balance > 0) {
        console.info(`[PocketLawyer] Solde BVC : ${window.BVCManager.balance} Pts`);
      }
    }

    this.isOpen = true;
    let overlay = document.getElementById("lawyer-overlay");

    if (!overlay) {
      overlay = document.createElement("div");
      overlay.id = "lawyer-overlay";
      overlay.style = `
                position: fixed; top: 0; left: 0; width: 100vw; height: 100vh;
                background: rgba(10, 15, 25, 0.95); z-index: 50000;
                display: flex; flex-direction: column; align-items: center; justify-content: flex-start;
                padding-top: 50px; overflow-y: auto; color: #fff; font-family: 'Inter', sans-serif;
                backdrop-filter: blur(15px);
            `;
      document.body.appendChild(overlay);
    } else {
      overlay.style.display = "flex";
    }

    // eslint-disable-next-line no-restricted-syntax
overlay.innerHTML = `
            <button data-action="PocketLawyer.closeLawyer()" style="position: absolute; top: 20px; right: 20px; background: none; border: none; color: #fff; font-size: 2rem; cursor: pointer;"><i class="fa-solid fa-xmark"></i></button>
            <i class="fa-solid fa-scale-balanced fa-beat-fade" style="font-size: 3rem; color: #cca300; filter: drop-shadow(0 0 10px #cca300); margin-bottom: 5px;"></i>
            <h1 style="font-size: 1.5rem; margin: 0; text-transform: uppercase; color: #cca300;">Nexus Atlas Juridique</h1>
            <div style="background: rgba(0,210,255,0.1); border: 1px solid #00d2ff; color: #00d2ff; font-size: 0.7rem; padding: 3px 10px; border-radius: 10px; margin-top: 5px; margin-bottom: 10px; font-weight: bold; letter-spacing: 1px; display: inline-block;"><i class="fa-solid fa-microchip"></i> Propulsé par Nexus Atlas</div>
            <div style="color: #ffaa00; font-size: 0.75rem; margin-bottom: 15px; text-align: center; width: 90%; max-width: 450px; border: 1px solid rgba(255,170,0,0.4); padding: 8px; border-radius: 8px; background: rgba(255,170,0,0.05); line-height: 1.3;">
                <strong><i class="fa-solid fa-scale-balanced"></i> Conformité Légale (AI Act & CCPA)</strong><br>
                <strong>Nexus Atlas n'est pas un avocat.</strong> Informations générales générées par IA, <strong>soumises à contrôle humain</strong>. Pour une situation précise (amende contestée, accident, procédure), consultez un avocat.<br>
                <em style="color:#aaa;">Do Not Sell My Personal Information : Vos données (dont la télémétrie locale) ne sont jamais vendues.</em>
            </div>
            
            <div id="lawyer-chat-box" style="flex: 1; width: 90%; max-width: 500px; background: rgba(0,0,0,0.5); border-radius: 15px; padding: 15px; overflow-y: auto; display: flex; flex-direction: column; gap: 10px; margin-bottom: 10px; scroll-behavior: smooth;">
                <div style="background: rgba(204,163,0,0.2); padding: 10px 15px; border-radius: 15px; align-self: flex-start; max-width: 85%; border-left: 3px solid #cca300; line-height: 1.4;">
                    Je réponds sur le <strong>droit français</strong>, avec la référence du texte (Légifrance). Essayez :<br>
                    • Casque<br>
                    • Débridage<br>
                    • Plaque d'immatriculation<br>
                    • Stationnement
                </div>
            </div>
            
            <div style="width: 90%; max-width: 500px; display: flex; gap: 10px; margin-bottom: 15px;">
                <input type="text" id="lawyer-input" placeholder="Votre question..." style="flex: 1; padding: 12px; border-radius: 20px; border: 1px solid #555; background: #222; color: #fff; outline: none;">
                <button data-action="PocketLawyer.sendMessage()" style="background: #cca300; color: #000; border: none; border-radius: 50%; width: 45px; height: 45px; cursor: pointer; display: flex; align-items: center; justify-content: center;"><i class="fa-solid fa-paper-plane"></i></button>
            </div>
            
            <button data-action="PocketLawyer.readContract()" style="margin-bottom: 15px; background: #cca300; border: none; color: #000; font-weight: bold; padding: 10px 20px; border-radius: 20px; cursor: pointer;"><i class="fa-solid fa-file-contract"></i> Lire mon contrat d'assurance (PDF)</button>
            <button data-action="PocketLawyer.appealBan()" style="margin-bottom: 15px; background: rgba(231, 76, 60, 0.15); border: 1px solid #e74c3c; color: #e74c3c; padding: 10px 20px; border-radius: 20px; cursor: pointer; transition: 0.2s;"><i class="fa-solid fa-scale-balanced"></i> Contester un Bannissement Temporaire (Vérification Humaine)</button>
            <button disabled title="Bientôt disponible" style="margin-bottom: 15px; background: rgba(255,51,51,0.1); border: 1px solid #ff3333; color: #ff3333; padding: 10px 20px; border-radius: 20px; cursor: not-allowed; opacity: 0.5;"><i class="fa-solid fa-bullhorn"></i> Signaler un litige assureur · Bientôt disponible</button>
            <button data-action="window.open('https://www.legifrance.gouv.fr/', '_blank')" style="margin-bottom: 30px; background: rgba(0, 51, 153, 0.2); border: 1px solid #0055ff; color: #88bbff; padding: 10px 20px; border-radius: 20px; cursor: pointer; transition: 0.2s;"><i class="fa-solid fa-book-section"></i> Base Légifrance (Textes Officiels)</button>
            
            <style>
                @keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }
                .lawyer-card { background: rgba(255,255,255,0.05); border-radius: 15px; margin-top: 10px; box-shadow: 0 5px 15px rgba(0,0,0,0.5); }
                .lawyer-btn { padding: 10px 20px; border-radius: 30px; border: none; font-weight: bold; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 10px; margin-top: 15px; }
            </style>
        `;

    // B-04 Fix: Attach Enter key listener AFTER DOM injection (survives DOMPurify)
    setTimeout(() => {
      const lawyerInput = document.getElementById('lawyer-input');
      if (lawyerInput) {
        lawyerInput.addEventListener('keypress', (e) => {
          if (e.key === 'Enter') PocketLawyer.sendMessage();
        });
        lawyerInput.focus();
      }
    }, 50);
  },

  devClearReports: async function () {
    if (
      confirm(
        "⚠️ DANGER ADMIN : Êtes-vous sûr de vouloir supprimer TOUS les signalements assureurs de la base de données de production ?",
      )
    ) {
      try {
        if (typeof firebase === "undefined")
          return alert("Erreur: Firebase non initialisé");
        const snapshot = await firebase
          .firestore()
          .collection("insurer_reports")
          .get();
        if (snapshot.empty) {
          alert("La base de données des signalements est déjà vide !");
          return;
        }
        const batch = firebase.firestore().batch();
        snapshot.docs.forEach((doc) => {
          batch.delete(doc.ref);
        });
        await batch.commit();
        alert(
          `✅ Succès : ${snapshot.size} signalement(s) effacé(s) de la base de données.`,
        );
      } catch (e) {
        console.error(e);
        alert("Erreur lors de la purge de la base de données : " + e.message);
      }
    }
  },

  sendMessage: async function (text = null) {
    const input = document.getElementById("lawyer-input");
    if (!input && !text) return;
    const message = text || (input ? input.value.trim() : "");
    if (!message) return;

    if (!text && input) input.value = "";

    const chatBox = document.getElementById("lawyer-chat-box");
    if (!chatBox) return;

    // Add user message
    const userMsg = document.createElement("div");
    userMsg.style =
      "background: rgba(255,255,255,0.1); padding: 10px 15px; border-radius: 15px; align-self: flex-end; max-width: 85%; color: #fff;";
    userMsg.textContent = message;
    chatBox.appendChild(userMsg);
    chatBox.scrollTop = chatBox.scrollHeight;

    // Add typing indicator
    const typingMsg = document.createElement("div");
    typingMsg.style =
      "color: #cca300; font-size: 0.9rem; align-self: flex-start; margin-top: 5px;";
    // eslint-disable-next-line no-restricted-syntax
typingMsg.innerHTML = '<i class="fa-solid fa-ellipsis fa-fade"></i> Analyse en cours...';
    chatBox.appendChild(typingMsg);
    chatBox.scrollTop = chatBox.scrollHeight;

    try {
      const reply = await this.processChatQuery(message);
      if (chatBox.contains(typingMsg)) chatBox.removeChild(typingMsg);
      this.addBotMessage(reply);
    } catch(e) {
      if (chatBox.contains(typingMsg)) chatBox.removeChild(typingMsg);
      this.addBotMessage("Désolé, une erreur s'est produite lors de la recherche.");
      console.error(e);
    }
  },

  /** Texte brut dans une bulle de Nexus (jamais de HTML : le texte vient d'un document de l'utilisateur). */
  addBotText: function (text) {
    const chatBox = document.getElementById("lawyer-chat-box");
    if (!chatBox) return;
    const msg = document.createElement("div");
    msg.style = "background: rgba(204,163,0,0.1); padding: 10px 15px; border-radius: 15px; align-self: flex-start; max-width: 92%; border-left: 3px solid #cca300; line-height: 1.4; color: #fff; white-space: pre-wrap;";
    msg.textContent = text;
    chatBox.appendChild(msg);
    chatBox.scrollTop = chatBox.scrollHeight;
  },

  /** Nexus lit un contrat d'assurance en PDF, dans le téléphone : rien n'est envoyé (contract-reader.js). */
  readContract: function () {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "application/pdf,.pdf";
    input.addEventListener("change", async () => {
      const file = input.files && input.files[0];
      if (!file) return;
      if (file.size > 20 * 1024 * 1024) {
        this.addBotText("Ce fichier est trop lourd (plus de 20 Mo). Prenez seulement les conditions particulières de votre contrat.");
        return;
      }
      this.addBotText(`📄 Je lis « ${file.name} » dans votre téléphone. Il n'est envoyé nulle part.`);
      try {
        this.addBotText(contractSummary(analyseContract(await readPdfText(file))));
      } catch (e) {
        console.warn("[PocketLawyer] Lecture du contrat :", e);
        this.addBotText("Je n'arrive pas à ouvrir ce fichier. Vérifiez que c'est bien un PDF, sans mot de passe.");
      }
    });
    input.click();
  },

  addBotMessage: function (htmlContent) {
    const chatBox = document.getElementById("lawyer-chat-box");
    if (!chatBox) return;
    const botMsg = document.createElement("div");
    botMsg.style =
      "background: rgba(204,163,0,0.1); padding: 10px 15px; border-radius: 15px; align-self: flex-start; max-width: 85%; border-left: 3px solid #cca300; line-height: 1.4; color: #fff;";
    // eslint-disable-next-line no-restricted-syntax
botMsg.innerHTML = htmlContent;
    chatBox.appendChild(botMsg);
    chatBox.scrollTop = chatBox.scrollHeight;

    if (typeof speak === "function") {
      const tempDiv = document.createElement("div");
      // eslint-disable-next-line no-restricted-syntax
tempDiv.innerHTML = htmlContent;
      speak(tempDiv.textContent || tempDiv.innerText || "");
    }
  },

  processChatQuery: async function (text) {
    const t = text.toLowerCase();

    // ── Recours & Vérification Humaine (Bannissement Temporaire) ──
    // Mots entiers : « bande cyclable », « banque » ou « banlieue » ne parlent pas d'un bannissement, et
    // « quelle sanction sans casque ? » est une question de loi (audit du 12/12/2026)
    if (/(?<![\p{L}\p{N}])(ban|bannie?s?|bannissement|réexamen|reexamen)(?![\p{L}\p{N}])/u.test(t)) {
      return `⚖️ <strong>Procédure de Réexamen des Sanctions (Vérification Humaine)</strong><br><br>` +
        `En cas de bannissement temporaire, vous avez le droit légal de contester la sanction auprès d'un modérateur humain.<br><br>` +
        `<div style="background: rgba(0,230,118,0.1); border-left: 3px solid #00e676; padding: 10px; border-radius: 8px; margin-bottom: 12px; font-size: 0.85rem;">` +
        `<strong>Règle formelle :</strong> L'annulation du bannissement et la réinitialisation intégrale du compteur de sanctions à zéro (0) seront déclenchées dès que la vérification humaine validera le rejet de la sanction.` +
        `</div>` +
        `<button data-action="PocketLawyer.appealBan()" style="background: linear-gradient(90deg, #cca300, #ffaa00); color: #000; border: none; border-radius: 20px; padding: 10px 18px; font-weight: bold; cursor: pointer; width: 100%;">` +
        `<i class="fa-solid fa-scale-balanced"></i> Déposer une demande de réexamen humain</button>`;
    }

    // ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═
    // 🌍  MOTEUR JURIDIQUE MONDIAL (LegalDatabase)
    // ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═ ═
    // Base de textes de loi (≈ 48 Ko) chargée à la première question seulement, pas au démarrage
    if (!window.LegalDatabase) {
      try {
        await import("./legal-database.js");
      } catch (e) {
        console.warn("[Nexus Atlas Juridique] Base juridique indisponible :", e.message);
      }
    }
    if (
      window.LegalDatabase &&
      typeof window.LegalDatabase.search === "function"
    ) {
      const results = window.LegalDatabase.search(text);
      if (results.length > 0) {
        const r = results[0];
        // Build a full HTTPS URL from the stored domain
        const fullUrl = r.url && !r.url.startsWith("http")
          ? `https://${r.url}`
          : (r.url || "https://www.legifrance.gouv.fr");
        let html = `<strong>${r.title}</strong><br>${r.content}`;
        // Render source as clickable link (required by Google Play Misleading Claims policy)
        html += `<br><em style="color:#888; font-size:0.8em;">Source officielle : <a href="${fullUrl}" target="_blank" rel="noopener noreferrer" style="color:#00f0ff;text-decoration:underline;">${r.source}</a></em>`;

        if (results.length > 1) {
          html += `<br><br><span style="color:#cca300; font-size:0.85em;">&#x1F4DA; ${results.length - 1} autre(s) resultat(s) trouve(s). Precisez votre question pour affiner.</span>`;
        }

        if (t.includes("accident") || t.includes("litige") || t.includes("assurance") || t.includes("accrochage") || t.includes("constat") || t.includes("sinistre")) {
          html += `<br><br><div style="background:rgba(255, 51, 51, 0.1); border:1px solid #ff3333; border-radius:10px; padding:10px; margin-top:10px;">
                        <p style="margin:0 0 10px 0; color:#ffcccc; font-size:0.9rem;"><strong>Dossier d'Expertise (Boite Noire)</strong><br>Avez-vous besoin de generer un Code Litige pour votre assureur ?</p>
                        <button data-action="window.DisputeAutomation.initiateDispute()" style="background:#ff3333; color:#fff; border:none; border-radius:20px; padding:8px 15px; cursor:pointer; font-weight:bold; width:100%;"><i class="fa-solid fa-gavel"></i> Generer mon Code Litige</button>
                    </div>`;
        }

        // Google Play Misleading Claims policy — mandatory disclaimer
        html += '<br><div style="background:rgba(255,183,3,0.08);border:1px solid rgba(255,183,3,0.3);border-radius:8px;padding:8px 12px;margin-top:10px;font-size:0.72rem;color:#aaa;">' +
          '&#x26A0;&#xFE0F; <strong style="color:#ffb703;">Application independante &mdash; Non affiliee au gouvernement.</strong> ' +
          'Informations a titre indicatif uniquement. ' +
          '<a href="https://www.legifrance.gouv.fr" target="_blank" rel="noopener noreferrer" style="color:#00f0ff;text-decoration:underline;">legifrance.gouv.fr</a>' +
          '</div>';

        return html;
      }

    }

    if (t.includes("pays") || t.includes("monde") || t.includes("mondial") || t.includes("international") || (t.includes("quel") && t.includes("droit"))) {
      return "Je réponds seulement sur le <strong>droit français</strong> pour l'instant. Posez votre question avec un thème (casque, débridage, assurance, stationnement...).";
    }

    // La recherche Légifrance en direct passait par une fonction Google, coupée depuis le 14/11/2026 :
    // on ne répond qu'avec les textes officiels de la base ci-dessus, sinon on renvoie vers le site officiel.
    let baseMsg = `Cette question n'est pas encore dans ma base de textes officiels.<br><br>
      <a href="https://www.legifrance.gouv.fr/search/all?tab_selection=all&searchField=ALL&query=${encodeURIComponent(text)}" target="_blank" rel="noopener noreferrer" style="display:inline-block; padding:10px 15px; background:rgba(0, 51, 153, 0.3); border:1px solid #0055ff; color:#88bbff; border-radius:15px; text-decoration:none; margin-top:10px;"><i class="fa-solid fa-magnifying-glass"></i> Chercher sur Légifrance</a>`;

    if (t.includes("accident") || t.includes("litige") || t.includes("assurance") || t.includes("accrochage") || t.includes("constat") || t.includes("sinistre")) {
      baseMsg += `<br><br><div style="background:rgba(255, 51, 51, 0.1); border:1px solid #ff3333; border-radius:10px; padding:10px; margin-top:10px;">
                <p style="margin:0 0 10px 0; color:#ffcccc; font-size:0.9rem;"><strong>Dossier d'Expertise (Boîte Noire)</strong><br>Avez-vous besoin de générer un Code Litige pour votre assureur ?</p>
                <button data-action="window.DisputeAutomation.initiateDispute()" style="background:#ff3333; color:#fff; border:none; border-radius:20px; padding:8px 15px; cursor:pointer; font-weight:bold; width:100%;"><i class="fa-solid fa-gavel"></i> Générer mon Code Litige</button>
            </div>`;
    }

    return baseMsg;
  },

  closeLawyer: function () {
    this.isOpen = false;
    const overlay = document.getElementById("lawyer-overlay");
    if (overlay) overlay.style.display = "none";
  },

  startAudioDefense: function () {
    if (typeof speak === "function") {
      speak(
        "Mode Défense Juridique activé. Règle numéro 1 : Ne reconnaissez aucun tort à l'oral. Règle numéro 2 : Prenez des photos de la situation et de la plaque adverse. Règle numéro 3 : Remplissez le constat factuellement. En cas de délit de fuite, relevez la plaque et contactez la police.",
      );
    } else {
      console.warn(
        "L'assistant vocal (speak) n'est pas disponible pour dicter la défense.",
      );
    }
  },

  /**
   * Recours contre une sanction : gratuit, réexaminé par une personne (DSA art. 20, CGU art. 8).
   * Par e-mail : la demande dans l'appli s'enregistrait dans Firebase, fermé le 24/11/2026.
   */
  appealBan: function () {
    const pseudo = (window.session && window.session.username) || "";
    const sujet = "Recours contre une sanction" + (pseudo ? " - " + pseudo : "");
    const corps = `Pseudo : ${pseudo}\nSanction contestée (date, espace) :\nPourquoi je la conteste :\n`;
    const lien = `mailto:contact@mon50ccetmoi.com?subject=${encodeURIComponent(sujet)}&body=${encodeURIComponent(corps)}`;
    this.addBotMessage(
      `⚖️ <strong>Le recours est gratuit.</strong> Vous avez 6 mois après la sanction pour le demander ; une personne la réexamine.<br><br>` +
      `<a href="${lien}" style="color:#ffaa00;font-weight:bold;">✉️ Écrire à contact@mon50ccetmoi.com</a><br><br>` +
      `Si la sanction est annulée : interdiction levée, compteur de sanctions remis à zéro et 50 points mon50cc de compensation.`
    );
  }
};

// Auto-ouverture en cas de paramètre d'URL (ex: depuis banned.html)
if (typeof window !== "undefined" && window.location && window.location.search) {
  if (window.location.search.includes("appeal=true") || window.location.search.includes("openLawyer=appeal")) {
    const openAppeal = () => {
      setTimeout(() => {
        if (window.PocketLawyer) {
          window.PocketLawyer.openLawyer();
          window.PocketLawyer.appealBan();
        }
      }, 600);
    };
    // Module chargé à la demande (lazy-features.js) : la page peut être déjà prête
    if (document.readyState === "loading") window.addEventListener("DOMContentLoaded", openAppeal);
    else openAppeal();
  }
}

// Enregistrement des actions auprès de l'Event Delegator (Phase 3 & 5)
registerAction('PocketLawyer.toggleLawyer', () => window.PocketLawyer.toggleLawyer());
registerAction('PocketLawyer.openLawyer', () => window.PocketLawyer.openLawyer());
registerAction('PocketLawyer.closeLawyer', () => window.PocketLawyer.closeLawyer());
registerAction('PocketLawyer.sendMessage', () => window.PocketLawyer.sendMessage());
registerAction('PocketLawyer.appealBan', () => window.PocketLawyer.appealBan());
registerAction('toggleLawyer', () => window.PocketLawyer.toggleLawyer());
registerAction('openLawyer', () => window.PocketLawyer.openLawyer());
registerAction('PocketLawyer.open', () => window.PocketLawyer.openLawyer());
registerAction('open', () => window.PocketLawyer.openLawyer());

