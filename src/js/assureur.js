// Portail assureur (assureur.html) : connexion, vérification de l'entreprise par SIREN et recherche
// d'un dossier par son code.
//
// Tout passe par le serveur souverain (/api/v1/insurer/*, depuis le 11/12/2026) : il ne renvoie
// qu'un aperçu, sans rien qui identifie le conducteur. La vente des rapports n'est pas ouverte :
// ni offre ni paiement sur cette page (retirés le 11/12/2026, voir l'historique git pour les remettre).
// Remplace une ancienne page de démonstration (faux dossier chiffré, « paiement » validé au bout
// de 2 s, clé de démo écrite dans le code), retirée le 8/11/2026.
import { registerAction } from "./actionRegistry.js";
import { comptes, onAuthChange, comptesErrorMessage } from "./comptes.js";
import { authFetch } from "./api-client.js";
import { normalizeCaseCode } from "./insurer-reports.js";

const $ = (id) => document.getElementById(id);

const state = {
  company: null, // { name, siren } une fois le SIREN trouvé dans l'annuaire
};

function show(id, visible) {
  const el = $(id);
  if (el) el.hidden = !visible;
}

/** Message d'état : kind = "info" | "success" | "error". Texte brut uniquement. */
function setStatus(id, text, kind = "info") {
  const el = $(id);
  if (!el) return;
  el.textContent = text || "";
  el.className = `status-msg ${text ? kind : ""}`.trim();
}

// ──────────────────────────────────────────────
// 1. Connexion
// ──────────────────────────────────────────────

const LOGIN_ERRORS = {
  "auth/invalid-email": "Adresse email invalide.",
  "auth/invalid-credential": "Email ou mot de passe incorrect.",
  "auth/wrong-password": "Email ou mot de passe incorrect.",
  "auth/user-not-found": "Email ou mot de passe incorrect.",
  "auth/user-disabled": "Ce compte est désactivé. Écrivez à contact@mon50ccetmoi.com.",
  "auth/too-many-requests": "Trop de tentatives. Réessayez dans quelques minutes.",
  "auth/network-request-failed": "Connexion impossible : vérifiez votre réseau.",
};

async function authenticateInsurer() {
  const email = $("insurer-email").value.trim();
  const password = $("insurer-password").value;
  if (!email || !password) {
    setStatus("login-status", "Saisissez votre email et votre mot de passe.", "error");
    return;
  }
  setStatus("login-status", "Connexion…");
  try {
    // Firebase ou serveur souverain selon CONFIG.BACKEND_MODE.comptes (comptes.js)
    await comptes.seConnecter(email, password);
    $("insurer-password").value = "";
    setStatus("login-status", "");
    // La suite est gérée par onAuthChange
  } catch (err) {
    setStatus("login-status", LOGIN_ERRORS[err?.code] || (err?.status ? comptesErrorMessage(err) : "Connexion impossible. Réessayez."), "error");
  }
}

async function logoutInsurer() {
  await comptes.seDeconnecter();
}

function resetPortal() {
  state.company = null;
  $("input-case-code").value = "";
  setStatus("search-status", "");
  show("case-preview", false);
}

async function onSignedIn(user) {
  $("insurer-account").textContent = user.email || "compte connecté";
  show("login-screen", false);
  show("portal-content", true);
  await loadCompany();
}

// ──────────────────────────────────────────────
// 2. Entreprise (SIREN) : servira à la facture quand la vente des rapports ouvrira
// ──────────────────────────────────────────────

function renderCompany() {
  const c = state.company;
  $("company-name").textContent = c ? `${c.name} (SIREN ${c.siren})` : "non enregistrée";
  show("company-form", !c);
}

async function loadCompany() {
  try {
    const res = await authFetch("getInsurerProfile", { method: "GET" });
    state.company = res && res.registered ? res : null;
  } catch (err) {
    console.warn("[Assureur] Profil entreprise indisponible :", err);
    state.company = null;
  }
  renderCompany();
}

async function registerCompany() {
  const siren = $("company-siren").value.replace(/\s+/g, "");
  const billingEmail = $("company-billing-email").value.trim();
  if (!/^\d{9}$/.test(siren)) {
    setStatus("company-status", "Le SIREN compte 9 chiffres.", "error");
    return;
  }
  if (!billingEmail) {
    setStatus("company-status", "Indiquez l'adresse email où recevoir les factures.", "error");
    return;
  }
  setStatus("company-status", "Vérification dans l'annuaire officiel des entreprises…");
  try {
    const res = await authFetch("registerInsurerProfile", { method: "POST", body: { siren, billingEmail } });
    state.company = res;
    setStatus("company-status", `Entreprise trouvée dans l'annuaire officiel : ${res.name} (${res.nafLabel}).`, "success");
    renderCompany();
  } catch (err) {
    setStatus("company-status", err?.message || "Vérification de l'entreprise impossible.", "error");
  }
}

// ──────────────────────────────────────────────
// 3. Recherche du dossier
// ──────────────────────────────────────────────

/** Aperçu du dossier vu par le serveur, ou null s'il est introuvable ou expiré. */
async function fetchCase(code) {
  try {
    return await authFetch("getLitigationCase", { method: "GET", query: { code } });
  } catch (err) {
    if (err?.status === 404) return null;
    throw err;
  }
}

async function searchCase() {
  const code = normalizeCaseCode($("input-case-code").value);
  show("case-preview", false);
  if (!code) {
    setStatus("search-status", "Code invalide. Format attendu : LITIGE-XXXX-XXXX-XXXX-XXXX.", "error");
    return;
  }
  $("input-case-code").value = code;
  setStatus("search-status", "Recherche du dossier…");

  let preview;
  try {
    preview = await fetchCase(code);
  } catch (err) {
    console.error("[Assureur] Lecture du dossier :", err);
    setStatus("search-status", err?.status === 429 ? "Trop de recherches. Réessayez dans quelques minutes."
      : "Erreur de connexion au serveur. Réessayez.", "error");
    return;
  }
  if (!preview) {
    setStatus("search-status",
      "Dossier introuvable ou expiré (un code est valable 72 h). Vérifiez le code transmis par le conducteur.", "error");
    return;
  }
  setStatus("search-status", "Dossier trouvé.", "success");
  renderPreview(preview);
}

function renderPreview(p) {
  $("preview-date").textContent = p.impactAt ? new Date(p.impactAt).toLocaleString("fr-FR")
    : p.receivedAt ? `Heure du choc inconnue (pas de signal GPS) ; reçu par le serveur le ${new Date(p.receivedAt).toLocaleString("fr-FR")}` : "—";
  $("preview-severity").textContent = p.signedByUnit ? "Accident signé par le boîtier, scellé sur notre serveur" : "—";
  show("case-preview", true);
}

// ──────────────────────────────────────────────

registerAction("authenticateInsurer", authenticateInsurer);
registerAction("logoutInsurer", logoutInsurer);
registerAction("registerCompany", registerCompany);
registerAction("searchCase", searchCase);

onAuthChange((user) => {
  if (user) {
    onSignedIn(user);
  } else {
    resetPortal();
    show("portal-content", false);
    show("login-screen", true);
  }
});
