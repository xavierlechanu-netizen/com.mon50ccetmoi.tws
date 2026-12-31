import { registerAction } from './actionRegistry.js';
import { comptes } from './comptes.js';
import { sovereignRequest } from './sovereign.js';
import { authFetch } from './api-client.js';
import { geocodeAddress } from './map-engine.js';

/**
 * Tableau de bord du garage (serveur souverain, sovereign-core/server/garages.js, 25/11/2026).
 * - Compte pas encore partenaire : paiement du droit d'entrée (50 € TTC, prix venu du serveur).
 * - Partenaire : fiche publique (carte des pilotes), clients ajoutés avec le code que le pilote
 *   montre (son accord), interventions scellées dans leur carnet.
 */

let state = { profile: null, clients: [], logs: [], notes: [] };
// Version de la charte des garages partenaires (charte-garages.html), la même que le serveur (payments.js)
const CHARTE_GARAGES = "2026-12-31";

const $ = (id) => document.getElementById(id);

function showError(msg) {
  const box = $("garage-error");
  box.textContent = msg;
  box.hidden = !msg;
}

async function loadGarageData() {
  showError("");
  try {
    state = await sovereignRequest("/garage/dashboard", { method: "GET" });
  } catch (e) {
    if (e && e.status === 401) {
      window.location.href = "garage.html";
      return;
    }
    if (e && e.status === 403) {
      $("join-panel").hidden = false;
      $("garage-space").hidden = true;
      $("garage-name").textContent = "Votre compte n'est pas encore un garage partenaire.";
      return;
    }
    showError("Espace garage indisponible pour le moment. Réessayez plus tard.");
    return;
  }
  $("join-panel").hidden = true;
  $("garage-space").hidden = false;
  render();
}

function render() {
  const { profile, clients, logs, notes = [] } = state; // notes : absentes tant que l'API n'est pas à jour
  $("garage-name").textContent = profile ? `Bienvenue, ${profile.name}` : "Remplissez votre fiche pour apparaître sur la carte des pilotes.";
  $("profile-name").value = profile?.name || "";
  $("profile-address").value = profile?.address || "";
  $("profile-phone").value = profile?.phone || "";
  $("profile-email").value = profile?.email || "";

  $("kpi-clients").textContent = clients.length;
  $("kpi-interventions").textContent = logs.length;

  const select = $("maint-client");
  select.replaceChildren(...clients.map((c) => {
    const o = document.createElement("option");
    o.value = c.pilotUid;
    o.textContent = [c.username, c.brand, c.model].filter(Boolean).join(" · ");
    return o;
  }));
  $("maint-form").hidden = clients.length === 0;

  renderLogs("logs-tbody", logs.slice(0, 20), "Aucune intervention scellée pour le moment.");
  // shortcut: tous les clients mélangés, 200 entretiens au plus ; trier par client quand un garage en aura beaucoup
  renderLogs("notes-tbody", notes, "Aucun entretien noté par vos clients pour le moment.");
}

/** Cases créées une à une : dom-security.js retire les <td> d'un innerHTML posé sur une ligne seule. */
function renderLogs(tbodyId, logs, emptyText) {
  const tbody = $(tbodyId);
  tbody.replaceChildren();
  if (logs.length === 0) {
    const cell = tbody.insertRow().insertCell();
    cell.colSpan = 4;
    cell.textContent = emptyText;
  }
  for (const log of logs) {
    const row = tbody.insertRow();
    for (const value of [
      new Date(log.createdAt).toLocaleDateString("fr-FR"),
      log.clientName,
      [log.category, log.description].filter(Boolean).join(" - "),
      log.km === null ? "—" : `${log.km.toLocaleString("fr-FR")} km`,
    ]) row.insertCell().textContent = value;
  }
}

/** Fiche publique : l'adresse est cherchée sur la carte IGN pour placer le garage. */
async function saveGarageProfile() {
  const address = $("profile-address").value.trim();
  let place;
  try {
    [place] = await geocodeAddress(address, { limit: 1 });
  } catch {
    place = null;
  }
  if (!place) {
    showError("Adresse introuvable sur la carte : précisez le numéro, la rue et la ville.");
    return;
  }
  // Le premier résultat peut être une commune voisine au nom proche : le garage confirme
  if (!confirm(`Adresse trouvée sur la carte : ${place.label || address}\n\nEst-ce bien l'adresse de votre garage ?`)) {
    showError("Précisez l'adresse (numéro, rue, code postal et ville), puis réessayez.");
    return;
  }
  try {
    const res = await sovereignRequest("/garage/profile", { method: "PATCH", body: {
      name: $("profile-name").value, address: place.label || address, phone: $("profile-phone").value.trim() || null,
      email: $("profile-email").value.trim() || null,
      lat: place.lat, lng: place.lng,
    } });
    state.profile = res.profile;
    render();
    alert("Fiche enregistrée : votre garage apparaît sur la carte des pilotes.");
  } catch (e) {
    showError(e?.message || "Fiche non enregistrée.");
  }
}

async function addClientByCode() {
  const code = $("client-code").value.trim();
  try {
    await sovereignRequest("/garage/clients", { method: "POST", body: { code } });
    $("client-code").value = "";
    await loadGarageData();
  } catch (e) {
    showError(e?.message || "Code refusé.");
  }
}

async function submitMaintenance() {
  const km = $("maint-km").value.trim();
  const body = {
    pilotUid: $("maint-client").value,
    category: $("maint-category").value,
    description: $("maint-desc").value.trim(),
    km: km === "" ? null : Number(km),
  };
  if (!confirm("Sceller cette intervention dans le carnet du pilote ? Elle sera gardée 5 ans comme preuve : ni modifiable ni effaçable.")) return;
  try {
    await sovereignRequest("/garage/maintenance", { method: "POST", body });
    $("maint-desc").value = "";
    $("maint-km").value = "";
    await loadGarageData();
  } catch (e) {
    showError(e?.message || "Intervention non enregistrée.");
  }
}

/** Attend que le serveur confirme le paiement (webhook Revolut ou vérification directe). */
function waitGaragePayment(caseId) {
  let attempts = 0;
  const timer = setInterval(async () => {
    attempts++;
    const data = await authFetch("checkPaymentStatus", { method: "GET", query: { case_id: caseId } }).catch(() => null);
    if (data && data.paid) {
      clearInterval(timer);
      alert("Paiement validé : votre espace garage est ouvert.");
      loadGarageData();
    } else if (attempts > 15) {
      clearInterval(timer);
      alert("Paiement en cours de confirmation par Revolut : rechargez la page dans quelques minutes.");
    }
  }, 2000);
}

/** Droit d'entrée : le montant affiché est celui de la commande créée par le serveur (catalogue). */
async function payGarageEntryFee() {
  if (!$("charte-ok").checked) {
    showError("Lisez et acceptez la charte des garages partenaires avant de payer.");
    return;
  }
  try {
    const orderData = await authFetch("createRevolutOrder", { method: "POST", body: { report_type: "GARAGE_FEE", charte: CHARTE_GARAGES } });
    const priceStr = Number.isFinite(orderData.amount) ? (orderData.amount / 100).toFixed(2).replace(".", ",") + " €" : null;
    if (!priceStr || !confirm(`Payer le droit d'entrée de ${priceStr} TTC pour devenir garage partenaire ?`)) return;
    // Page de paiement Revolut : Revolut Pay, carte, Apple Pay, Google Pay ; retour ici avec ?paiement=
    if (orderData.checkout_url) {
      window.location.href = orderData.checkout_url;
      return;
    }
    // Commande reprise (créée il y a quelques minutes) : pas d'adresse de page, fenêtre carte
    const instance = await window.RevolutCheckout(orderData.order_token, orderData.mode || "prod");
    instance.payWithPopup({
      onSuccess: () => waitGaragePayment(orderData.case_id),
      onError: (message) => alert("Erreur lors du paiement : " + message),
      onCancel: () => {},
    });
  } catch (e) {
    showError(e?.message || "Paiement impossible pour le moment.");
  }
}

async function logoutGarage() {
  await comptes.seDeconnecter().catch(() => {});
  window.location.href = "garage.html";
}

registerAction('loadGarageData', loadGarageData);
registerAction('saveGarageProfile', saveGarageProfile);
registerAction('addClientByCode', addClientByCode);
registerAction('submitMaintenance', submitMaintenance);
registerAction('payGarageEntryFee', payGarageEntryFee);
registerAction('logoutGarage', logoutGarage);

if (typeof document !== 'undefined') {
  // Retour de la page de paiement Revolut : on attend la confirmation du serveur
  const retourPaiement = new URLSearchParams(window.location.search).get("paiement");
  if (retourPaiement) {
    window.history.replaceState(null, "", window.location.pathname);
    waitGaragePayment(retourPaiement);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", loadGarageData);
  else loadGarageData();
}
