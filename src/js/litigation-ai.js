/**
 * Dossier pour l'assureur (bouton de l'écran Boîte Noire).
 * Le pilote choisit un accident que son boîtier a signé et que le serveur a vérifié et scellé
 * (« Envoyer un accident ») ; le serveur crée un code LITIGE-… valable 72 h. L'assureur saisit ce
 * code sur assureur.html et ne voit qu'un aperçu sans nom ni position.
 * Aucun chiffre calculé dans le téléphone : tout vient du serveur. Texte posé avec textContent.
 * (Remplace, le 11/12/2026, un écran qui n'envoyait rien et affichait un faux code.)
 */
import { sovereignSession } from './sovereign.js';

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

// Affiché sous le bouton, dans l'écran Boîte Noire (blackbox-ui-panel.html)
const box = () => document.getElementById("bb-litigation-box");

function closeButton(label = "Fermer") {
  const btn = el("button", label, "btn-close-litigation");
  btn.type = "button";
  btn.addEventListener("click", () => box()?.replaceChildren());
  return btn;
}

function render(...children) {
  box()?.replaceChildren(...children);
}

// Sans signal GPS, le boîtier compte depuis son allumage : on donne alors l'heure de réception par le serveur
const dateOf = (crash) => {
  if (crash.impactTimestamp >= 1704067200) return new Date(crash.impactTimestamp * 1000).toLocaleString("fr-FR");
  const ms = Date.parse(crash.createdAt);
  return Number.isFinite(ms) ? `reçu le ${new Date(ms).toLocaleString("fr-FR")}` : "date inconnue";
};

async function createCase(crash, btn) {
  btn.disabled = true;
  try {
    const { caseCode, expiresAt } = await sovereignSession.client.request("/litigation/cases", {
      method: "POST", body: { sessionId: crash.sessionId },
    });
    const code = el("strong", caseCode, "case-code-display");
    const copy = el("button", "Copier le code", "btn-litigation-start");
    copy.type = "button";
    copy.addEventListener("click", () => navigator.clipboard?.writeText(caseCode));
    render(
      el("p", `Accident du ${dateOf(crash)}. Code à donner à votre assureur :`),
      code,
      copy,
      el("p", `Valable jusqu'au ${new Date(expiresAt).toLocaleString("fr-FR")}. Votre assureur le saisit sur mon50ccetmoi.com/assureur.html. ` +
        "Il voit la date de l'accident et le fait qu'il est signé par votre boîtier, ni votre nom ni votre position."),
      closeButton("Terminer"),
    );
  } catch (err) {
    btn.disabled = false;
    render(el("p", err?.message || "Création du dossier impossible. Réessayez."), closeButton());
  }
}

window.LitigationAI = {
  async openPortal() {
    if (!box()) await window.ScreenManager?.open("blackbox-ui-panel"); // depuis Nexus Atlas Juridique
    if (!box()) return;
    if (!sovereignSession || !sovereignSession.hasAccount()) {
      render(el("p", "Connectez-vous pour créer un dossier."), closeButton());
      return;
    }
    render(el("p", "Recherche des accidents enregistrés par votre Boîte Noire…"));
    let crashes;
    try {
      ({ crashes } = await sovereignSession.client.request("/telemetry/crashes"));
    } catch (err) {
      render(el("p", err?.message || "Serveur injoignable. Réessayez."), closeButton());
      return;
    }
    if (!crashes.length) {
      render(
        el("p", "Aucun accident enregistré par votre Boîte Noire sur ce compte. Un dossier se crée à partir d'un accident " +
          "signé par le boîtier et envoyé au serveur (bouton « Envoyer un accident » de l'écran Boîte Noire)."),
        closeButton(),
      );
      return;
    }
    const list = el("div", "", "litigation-checklist");
    for (const crash of crashes) {
      const btn = el("button", `Accident du ${dateOf(crash)} (boîtier ${crash.hardwareId})`, "btn-litigation-start");
      btn.type = "button";
      btn.addEventListener("click", () => createCase(crash, btn));
      list.appendChild(btn);
    }
    render(el("p", "Choisissez l'accident pour lequel créer un code (valable 72 h) :"), list, closeButton("Annuler"));
  },
};
