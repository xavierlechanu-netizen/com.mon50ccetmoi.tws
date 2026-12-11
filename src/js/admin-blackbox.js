/**
 * Console des boîtiers (admin-blackbox.html) : liste, fiche, historique, état, attribution.
 * Tout passe par le serveur souverain (/api/v1/admin/blackbox/units, réservé aux administrateurs) ;
 * les règles sont vérifiées là-bas (sovereign-core/server/blackbox-admin.js).
 * Un boîtier apparaît ici une fois mis en service (npm run firmware:provision) : pas de création à la main.
 * Pas d'innerHTML avec des données : textContent seulement.
 */

import { sovereignSession } from './sovereign.js';
import * as core from './blackbox-core.js';

const API = "/admin/blackbox/units"; // le client ajoute /api/v1
const state = { units: [], selectedSerial: null, filters: { type: "ALL", status: "ALL", search: "" } };

function api(path = "", body) {
  if (!sovereignSession || !sovereignSession.hasAccount()) return Promise.reject(new Error("Connectez-vous avec un compte administrateur."));
  return sovereignSession.client.request(API + path, body ? { method: "POST", body } : { method: "GET" });
}

const typeOf = (serial) => core.parseSerial(serial)?.type || "";
const frDate = (iso) => (iso ? new Date(iso).toLocaleDateString("fr-FR") : "-");

document.addEventListener("DOMContentLoaded", async () => {
  if (typeof window.checkAuth === "function") {
    const session = await window.checkAuth(true);
    if (!session) return;
  }
  setupEventListeners();
  await loadUnits();
});

function setupEventListeners() {
  document.getElementById("bb-search-input")?.addEventListener("input", (e) => {
    state.filters.search = e.target.value.trim().toUpperCase();
    renderUnitsTable();
  });
  document.getElementById("bb-filter-type")?.addEventListener("change", (e) => {
    state.filters.type = e.target.value;
    renderUnitsTable();
  });
  document.getElementById("bb-filter-status")?.addEventListener("change", (e) => {
    state.filters.status = e.target.value;
    renderUnitsTable();
  });
  document.getElementById("bb-btn-refresh")?.addEventListener("click", loadUnits);
  document.getElementById("bb-btn-export-csv")?.addEventListener("click", exportCSV);

  document.getElementById("bb-btn-close-drawer")?.addEventListener("click", closeDrawer);
  document.getElementById("bb-btn-save-drawer-info")?.addEventListener("click", handleSaveDrawerInfo);

  document.getElementById("bb-btn-close-status-modal")?.addEventListener("click", closeStatusModal);
  document.getElementById("bb-btn-cancel-status")?.addEventListener("click", closeStatusModal);
  document.getElementById("bb-form-status")?.addEventListener("submit", handleStatusSubmit);

  document.getElementById("bb-btn-close-assign-modal")?.addEventListener("click", closeAssignModal);
  document.getElementById("bb-btn-cancel-assign")?.addEventListener("click", closeAssignModal);
  document.getElementById("bb-form-assign")?.addEventListener("submit", handleAssignSubmit);
}

function tableMessage(text, color) {
  const tbody = document.getElementById("bb-table-body");
  if (!tbody) return;
  tbody.textContent = "";
  const tr = document.createElement("tr");
  const td = document.createElement("td");
  td.colSpan = 7;
  td.style.textAlign = "center";
  td.style.padding = "40px";
  td.style.color = color;
  td.textContent = text;
  tr.appendChild(td);
  tbody.appendChild(tr);
}

async function loadUnits() {
  try {
    const res = await api();
    state.units = res.units || [];
    updateKPIs();
    renderProtoBar();
    renderUnitsTable();
  } catch (error) {
    console.error("[BlackboxAdmin] Erreur chargement :", error);
    tableMessage(`Chargement impossible : ${error.message}`, "var(--bb-red)");
  }
}

function updateKPIs() {
  const count = (...st) => state.units.filter((u) => st.includes(u.status)).length;
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = String(v); };
  set("bb-kpi-total", state.units.length);
  set("bb-kpi-proto", `${state.units.filter((u) => typeOf(u.serial) === core.UNIT_TYPES.PROTOTYPE).length} / ${core.MAX_PROTOTYPES}`);
  set("bb-kpi-stock", count("IN_STOCK"));
  set("bb-kpi-sold", count("SOLD", "ACTIVE"));
  set("bb-kpi-rma", count("RMA", "STOLEN"));
}

/** Les 10 prototypes P01 à P10 : pris ou libres */
function renderProtoBar() {
  const grid = document.getElementById("bb-proto-grid");
  if (!grid) return;
  grid.textContent = "";
  for (let i = 1; i <= core.MAX_PROTOTYPES; i++) {
    const code = `P${String(i).padStart(2, "0")}`;
    const serial = `${core.SERIAL_PREFIX}V1-${code}`;
    const unit = state.units.find((u) => u.serial === serial);
    const label = unit ? (core.STATUS_LABELS[unit.status] || unit.status) : "Libre";

    const card = document.createElement("div");
    card.className = `bb-proto-slot ${unit ? "allocated" : ""}`;
    card.title = unit ? `${serial} (${label})` : `${serial} (pas encore mis en service)`;
    const numSpan = document.createElement("span");
    numSpan.className = "bb-proto-num";
    numSpan.textContent = code;
    const statusSpan = document.createElement("span");
    statusSpan.className = "bb-proto-status";
    statusSpan.textContent = label;
    statusSpan.style.color = unit ? "var(--bb-gold)" : "#64748b";
    card.append(numSpan, statusSpan);
    if (unit) card.addEventListener("click", () => openDrawer(serial));
    grid.appendChild(card);
  }
}

function iconButton(title, icon, onClick, color) {
  const btn = document.createElement("button");
  btn.className = "bb-icon-btn";
  btn.title = title;
  btn.setAttribute("aria-label", title);
  if (color) btn.style.color = color;
  const i = document.createElement("i");
  i.className = `fa-solid ${icon}`;
  btn.appendChild(i);
  btn.addEventListener("click", onClick);
  return btn;
}

function statusBadge(status) {
  const cfg = core.STATUS_BADGES[status] || { color: "#fff", bg: "rgba(255,255,255,0.1)", icon: "fa-cube" };
  const badge = document.createElement("span");
  badge.className = "bb-badge-status";
  badge.style.color = cfg.color;
  badge.style.background = cfg.bg;
  badge.style.border = `1px solid ${cfg.color}40`;
  const icon = document.createElement("i");
  icon.className = `fa-solid ${cfg.icon}`;
  const label = document.createElement("span");
  label.textContent = core.STATUS_LABELS[status] || status;
  badge.append(icon, label);
  return badge;
}

function cell(text, style = {}) {
  const td = document.createElement("td");
  const span = document.createElement("span");
  Object.assign(span.style, style);
  span.textContent = text;
  td.appendChild(span);
  return td;
}

function renderUnitsTable() {
  const tbody = document.getElementById("bb-table-body");
  if (!tbody) return;
  const { type, status, search } = state.filters;
  const filtered = state.units.filter((u) => {
    if (type !== "ALL" && typeOf(u.serial) !== type) return false;
    if (status !== "ALL" && u.status !== status) return false;
    if (search) return [u.serial, u.bleMac, u.ownerEmail].some((v) => v && v.toUpperCase().includes(search));
    return true;
  });
  if (filtered.length === 0) {
    tableMessage(state.units.length ? "Aucun boîtier ne correspond aux critères de recherche."
      : "Aucun boîtier mis en service pour l'instant.", "#94a3b8");
    return;
  }
  tbody.textContent = "";
  const mono = { fontFamily: "'JetBrains Mono', monospace", fontSize: "0.78rem" };
  filtered.forEach((unit) => {
    const tr = document.createElement("tr");
    const tdSerial = cell(unit.serial);
    tdSerial.firstChild.className = "bb-serial-tag";
    tr.appendChild(tdSerial);
    tr.appendChild(cell(unit.bleMac || "Non renseignée", mono));
    const isProto = typeOf(unit.serial) === core.UNIT_TYPES.PROTOTYPE;
    tr.appendChild(cell(isProto ? "★ Prototype (P)" : "Série",
      { fontSize: "0.75rem", fontWeight: "600", color: isProto ? "var(--bb-purple)" : "var(--bb-cyan)" }));
    const tdStatus = document.createElement("td");
    tdStatus.appendChild(statusBadge(unit.status));
    tr.appendChild(tdStatus);
    tr.appendChild(cell(unit.firmwareVersion || "-", mono));
    tr.appendChild(cell(unit.ownerEmail || "Non attribué", unit.ownerEmail ? { color: "var(--bb-gold)", fontSize: "0.8rem" } : { color: "#64748b" }));

    const tdActions = document.createElement("td");
    const group = document.createElement("div");
    group.className = "bb-action-btns";
    group.appendChild(iconButton("Consulter la fiche & historique", "fa-eye", () => openDrawer(unit.serial)));
    if (core.manualTransitions(unit.status).length > 0) {
      group.appendChild(iconButton("Changer l'état", "fa-arrows-rotate", () => openStatusModal(unit.serial, unit.status)));
    }
    if (unit.status === core.STATUSES.IN_STOCK) {
      group.appendChild(iconButton("Attribuer à un client", "fa-handshake", () => openAssignModal(unit.serial), "var(--bb-green)"));
    }
    if (unit.status === core.STATUSES.SOLD || unit.status === core.STATUSES.ACTIVE) {
      group.appendChild(iconButton("Retirer au client / retour en stock", "fa-user-xmark", () => handleUnassign(unit.serial), "var(--bb-red)"));
    }
    tdActions.appendChild(group);
    tr.appendChild(tdActions);
    tbody.appendChild(tr);
  });
}

async function openDrawer(serial) {
  const unit = state.units.find((u) => u.serial === serial);
  if (!unit) return;
  state.selectedSerial = serial;
  const setText = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
  setText("bb-drawer-serial", unit.serial);
  setText("bb-drawer-created", frDate(unit.createdAt));
  setText("bb-drawer-owner", unit.ownerEmail || "Non attribué");
  setVal("bb-drawer-mac", unit.bleMac || "");
  setVal("bb-drawer-firmware", unit.firmwareVersion || "");
  setVal("bb-drawer-notes", unit.notes || "");
  const badgeContainer = document.getElementById("bb-drawer-badge");
  if (badgeContainer) {
    badgeContainer.textContent = "";
    badgeContainer.appendChild(statusBadge(unit.status));
  }
  await loadTimeline(serial);
  document.getElementById("bb-drawer-details")?.classList.add("active");
}

function closeDrawer() {
  document.getElementById("bb-drawer-details")?.classList.remove("active");
  state.selectedSerial = null;
}

const HISTORY_LABELS = {
  FACTORY_REGISTERED: "Mis en service (usine)",
  REGISTERED: "Enregistré par l'administrateur",
  STATUS_CHANGED: "Changement d'état",
  ASSIGNED_TO_OWNER: "Attribué à un client",
  UNASSIGNED: "Retiré au client",
  INFO_UPDATED: "Infos modifiées",
};

function historyDetail(h) {
  const d = h.details || {};
  if (h.action === "STATUS_CHANGED") {
    const s = `${core.STATUS_LABELS[d.from] || d.from} → ${core.STATUS_LABELS[d.to] || d.to}`;
    return d.reason ? `${s} : ${d.reason}` : s;
  }
  if (h.action === "INFO_UPDATED") return (d.changed || []).join(", ");
  return d.reason || "";
}

async function loadTimeline(serial) {
  const ul = document.getElementById("bb-drawer-timeline");
  if (!ul) return;
  ul.textContent = "";
  try {
    const { history } = await api(`/${encodeURIComponent(serial)}/history`);
    if (!history.length) {
      const li = document.createElement("li");
      li.style.color = "#94a3b8";
      li.style.fontSize = "0.8rem";
      li.textContent = "Aucun événement enregistré.";
      ul.appendChild(li);
      return;
    }
    history.forEach((h) => {
      const li = document.createElement("li");
      li.className = "bb-timeline-item";
      const dot = document.createElement("div");
      dot.className = "bb-timeline-dot";
      const time = document.createElement("div");
      time.className = "bb-timeline-time";
      time.textContent = h.createdAt ? new Date(h.createdAt).toLocaleString("fr-FR") : "Date inconnue";
      const act = document.createElement("div");
      act.className = "bb-timeline-action";
      act.textContent = HISTORY_LABELS[h.action] || h.action;
      li.append(dot, time, act);
      const detail = historyDetail(h);
      if (detail) {
        const desc = document.createElement("div");
        desc.className = "bb-timeline-desc";
        desc.textContent = detail;
        li.appendChild(desc);
      }
      ul.appendChild(li);
    });
  } catch (e) {
    console.error("[BlackboxAdmin] Erreur historique :", e);
  }
}

async function handleSaveDrawerInfo() {
  const serial = state.selectedSerial;
  if (!serial) return;
  const val = (id) => document.getElementById(id)?.value.trim() ?? "";
  try {
    await api(`/${encodeURIComponent(serial)}/info`, {
      bleMac: val("bb-drawer-mac"),
      firmwareVersion: val("bb-drawer-firmware"),
      notes: val("bb-drawer-notes"),
    });
    alert("✅ Informations enregistrées.");
    await loadUnits();
    await loadTimeline(serial);
  } catch (err) {
    alert("❌ Erreur : " + err.message);
  }
}

function openStatusModal(serial, currentStatus) {
  document.getElementById("bb-status-serial").value = serial;
  document.getElementById("bb-status-serial-display").textContent = `${serial} (Actuel : ${core.STATUS_LABELS[currentStatus] || currentStatus})`;
  const select = document.getElementById("bb-status-select");
  if (select) {
    select.textContent = "";
    core.manualTransitions(currentStatus).forEach((s) => {
      const opt = document.createElement("option");
      opt.value = s;
      opt.textContent = core.STATUS_LABELS[s] || s;
      select.appendChild(opt);
    });
  }
  const reasonInput = document.getElementById("bb-status-reason");
  if (reasonInput) reasonInput.value = "";
  document.getElementById("bb-modal-status")?.classList.add("active");
}

function closeStatusModal() {
  document.getElementById("bb-modal-status")?.classList.remove("active");
}

async function handleStatusSubmit(e) {
  e.preventDefault();
  const serial = document.getElementById("bb-status-serial")?.value;
  const status = document.getElementById("bb-status-select")?.value;
  const reason = document.getElementById("bb-status-reason")?.value.trim();
  if (!serial || !status) return;
  try {
    await api(`/${encodeURIComponent(serial)}/status`, { status, reason });
    alert("✅ État mis à jour.");
    closeStatusModal();
    await loadUnits();
  } catch (err) {
    alert("❌ Erreur : " + err.message);
  }
}

function openAssignModal(serial) {
  document.getElementById("bb-assign-serial").value = serial;
  document.getElementById("bb-assign-serial-display").textContent = serial;
  const email = document.getElementById("bb-assign-email");
  if (email) email.value = "";
  document.getElementById("bb-modal-assign")?.classList.add("active");
}

function closeAssignModal() {
  document.getElementById("bb-modal-assign")?.classList.remove("active");
}

async function handleAssignSubmit(e) {
  e.preventDefault();
  const serial = document.getElementById("bb-assign-serial")?.value;
  const email = document.getElementById("bb-assign-email")?.value.trim();
  const reason = document.getElementById("bb-assign-notes")?.value.trim();
  if (!email) {
    alert("Saisissez l'email du compte client.");
    return;
  }
  try {
    await api(`/${encodeURIComponent(serial)}/assign`, { email, reason });
    alert(`✅ Boîtier ${serial} attribué.`);
    closeAssignModal();
    await loadUnits();
  } catch (err) {
    alert("❌ Erreur attribution : " + err.message);
  }
}

async function handleUnassign(serial) {
  const reason = prompt(`Motif du retrait du boîtier ${serial} (ex : rétractation, SAV) :`);
  if (!reason || reason.trim().length < 5) {
    alert("Un motif d'au moins 5 caractères est requis.");
    return;
  }
  try {
    await api(`/${encodeURIComponent(serial)}/unassign`, { reason: reason.trim() });
    alert(`✅ Boîtier ${serial} remis en stock.`);
    await loadUnits();
  } catch (err) {
    alert("❌ Erreur : " + err.message);
  }
}

/** Export CSV (cellules protégées contre les formules) */
function exportCSV() {
  if (state.units.length === 0) {
    alert("Aucune donnée à exporter.");
    return;
  }
  const headers = ["Numero_Serie", "Type", "Revision", "Statut", "Adresse_MAC_BLE", "Version_Firmware",
    "Email_Client", "Mis_en_service", "Active_le", "Notes"];
  const rows = state.units.map((u) => [
    u.serial, typeOf(u.serial), u.revision, u.status, u.bleMac, u.firmwareVersion,
    u.ownerEmail, (u.createdAt || "").slice(0, 10), (u.activatedAt || "").slice(0, 10), u.notes,
  ].map((v) => core.escapeCSVCell(v ?? "")).join(","));
  const csvContent = "﻿" + headers.join(",") + "\n" + rows.join("\n");
  const url = URL.createObjectURL(new Blob([csvContent], { type: "text/csv;charset=utf-8;" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `registre_blackbox_${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
