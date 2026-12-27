import { registerAction } from './actionRegistry.js';
import { escapeHtml, safeId } from './html-escape.js';
import { sovereignRequest } from './sovereign.js';

/**
 * 🏍️ GARAGE VIRTUEL
 * Suivi d'entretien et état des pièces en fonction du kilométrage.
 */

const PARTS = {
  oil: { name: "Huile moteur", color: "#ff9f1c" },
  gearOil: { name: "Huile de transmission", color: "#b388ff" },
  airFilter: { name: "Filtre à air", color: "#80cbc4" },
  plug: { name: "Bougie", color: "#ffe066" },
  belt: { name: "Courroie", color: "#00e676" },
  rollers: { name: "Galets", color: "#00d2ff" },
  tires: { name: "Pneus", color: "#ffb703" },
  brakes: { name: "Plaquettes", color: "#ff4d4d" },
};

/** Manuel du Jordon Jog 50 modèle 2026, corrections acceptées par Baotian France le 09/12/2026. Jamais de chiffre sans source. */
const JOG_MANUAL = {
  oil: { km: 2000, text: "à changer à 500 km, puis tous les 2 000 km" },
  gearOil: { km: 12000, text: "à changer à 12 000 km" },
  airFilter: { km: 5000, text: "à remplacer tous les 5 000 km" },
  plug: { km: 6000, text: "à remplacer tous les 6 000 km" },
  belt: { km: 12000, text: "à remplacer à 12 000 km" },
  tires: { text: "à vérifier à chaque révision" },
  brakes: { text: "freins à vérifier à chaque révision" },
};

const formatKm = (km) => Math.floor(km).toLocaleString("fr-FR");

window.VirtualGarage = {
  data: {
    model: "Mon 50cc",
    initialKm: 0,
  },

  init: function () {
    this.loadData();
  },

  loadData: function () {
    const saved = localStorage.getItem("virtual_garage");
    if (saved) {
      try {
        this.data = JSON.parse(saved);
      } catch (e) {}
    }
  },

  saveData: function () {
    localStorage.setItem("virtual_garage", JSON.stringify(this.data));
  },

  /** Véhicule enregistré dans le profil (marque et modèle) */
  getProfileModel: function () {
    return [window.session?.brand, window.session?.model].filter(Boolean).join(" ");
  },

  /** Modèle affiché : celui saisi ici, sinon le véhicule du profil (« Mon 50cc » = rien n'a été saisi) */
  getModel: function () {
    const typed = this.data.model;
    return (typed && typed !== "Mon 50cc" ? typed : this.getProfileModel()) || "Mon 50cc";
  },

  getAppDistance: function () {
    return window.session?.totalDistance || 0; // odomètre de l'appli (app-features.js)
  },

  getTotalKm: function () {
    // Le compteur saisi contient déjà les km roulés avant la saisie : on n'ajoute que la suite
    if (this.data.appKmBase === undefined && window.session) {
      this.data.appKmBase = this.getAppDistance();
      this.saveData();
    }
    return this.data.initialKm + Math.max(0, this.getAppDistance() - (this.data.appKmBase ?? this.getAppDistance()));
  },

  updateVehicle: function () {
    // Les champs sont lus ici : un data-action ne sait pas passer leur valeur
    const typed = document.getElementById("garage-model").value.trim();
    this.data.model = typed === this.getProfileModel() ? "" : typed; // même véhicule : le profil reste la référence
    this.data.initialKm = parseFloat(document.getElementById("garage-initial-km").value) || 0;
    this.data.appKmBase = this.getAppDistance();
    this.saveData();
    this.renderUI();
  },

  /** Carnet amateur : gardé sur le compte, lu par les garages autorisés ; une copie reste ici pour les endroits sans réseau */
  loadLogs: async function () {
    let logs;
    try {
      logs = (await sovereignRequest("/maintenance", { method: "GET" })).logs.filter((log) => !log.certified);
    } catch (e) {
      if (e?.status !== 401) return;
      logs = []; // déconnecté : ne pas laisser le carnet d'un autre compte
    }
    const ids = (list) => (list || []).map((log) => log.id).join();
    if (ids(logs) === ids(this.data.logs)) return; // rien de neuf : ne pas effacer ce qui est en train d'être tapé
    this.data.logs = logs;
    this.saveData();
    this.renderUI();
  },

  addLog: async function (category, description = "") {
    const km = Math.floor(this.getTotalKm());
    if (!km) return alert("Entrez d'abord le kilométrage de votre compteur, puis Enregistrer."); // noté à 0 km, le suivi serait faux
    try {
      await sovereignRequest("/maintenance", { method: "POST", body: { category, description, km } });
    } catch (e) {
      return alert(e?.status ? e.message : "Pas de réseau : entretien non enregistré. Réessayez plus tard.");
    }
    if (typeof speak === "function") speak(`Entretien enregistré pour : ${description || category}.`);
    await this.loadLogs();
  },

  resetPart: function (partKey) {
    return this.addLog(PARTS[partKey].name);
  },

  addOther: async function () {
    const what = document.getElementById("garage-other").value.trim();
    if (what) await this.addLog("Autre", what);
  },

  deleteLog: async function (id) {
    if (!confirm("Effacer cet entretien de votre carnet ?")) return;
    try {
      await sovereignRequest(`/maintenance?id=${id}`, { method: "DELETE" });
    } catch (e) {
      alert(e?.status ? e.message : "Pas de réseau : entretien non effacé. Réessayez plus tard.");
    }
    await this.loadLogs();
  },

  /** Usure depuis le dernier changement noté, ou null s'il n'y en a pas (partsOffsets : notés avant le carnet) */
  getPartWear: function (partKey, limit) {
    const lastKm = this.data.logs?.find((log) => log.category === PARTS[partKey].name)?.km ?? this.data.partsOffsets?.[partKey];
    if (!lastKm) return null;
    const distance = Math.max(0, this.getTotalKm() - lastKm);
    return { distance, percentage: limit ? Math.min(100, (distance / limit) * 100) : 0, isOver: limit !== undefined && distance >= limit };
  },

  openUI: function () {
    let overlay = document.getElementById("garage-overlay");
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.id = "garage-overlay";
      overlay.style = `
                position: fixed; top: 0; left: 0; width: 100vw; height: 100vh;
                background: rgba(10, 15, 25, 0.95); z-index: 50000;
                display: flex; flex-direction: column; align-items: center; justify-content: flex-start;
                padding-top: 40px; overflow-y: auto; color: #fff; font-family: 'Inter', sans-serif;
                backdrop-filter: blur(15px);
            `;
      document.body.appendChild(overlay);
    } else {
      overlay.style.display = "flex";
    }
    this.renderUI();
    this.loadLogs();
  },

  closeUI: function () {
    const overlay = document.getElementById("garage-overlay");
    if (overlay) overlay.style.display = "none";
  },

  renderUI: function () {
    const overlay = document.getElementById("garage-overlay");
    if (!overlay) return;

    const manual = /\bjordon\b.*\bjog\b/i.test(this.getModel()) ? JOG_MANUAL : null;

    let partsHTML = "";
    for (const key in PARTS) {
      const part = PARTS[key];
      const advice = manual?.[key];
      const limit = advice?.km;
      const wear = this.getPartWear(key, limit);

      partsHTML += `
                <div style="background: rgba(255,255,255,0.05); padding: 15px; border-radius: 15px; margin-bottom: 15px; border-left: 4px solid ${part.color};">
                    <div style="display: flex; justify-content: space-between; gap: 10px; margin-bottom: 8px;">
                        <strong style="color: #fff;"><i class="fa-solid fa-wrench" style="color: #777; margin-right: 5px;"></i> ${escapeHtml(part.name)}</strong>
                        <span style="color: ${wear?.isOver ? "#ff4d4d" : "#ccc"};">${wear ? `${formatKm(wear.distance)}${limit ? ` / ${formatKm(limit)}` : ""} km` : "Pas encore noté"}</span>
                    </div>
                    ${wear && limit ? `<div style="width: 100%; background: #333; height: 10px; border-radius: 5px; overflow: hidden; margin-bottom: 10px;">
                        <div style="width: ${wear.percentage}%; height: 100%; background: ${wear.isOver ? "#ff4d4d" : part.color}; transition: width 0.5s;"></div>
                    </div>` : ""}
                    ${advice ? `<p style="color: #aaa; font-size: 0.8rem; margin: 0 0 10px;">Manuel : ${escapeHtml(advice.text)}</p>` : ""}
                    <button data-action="VirtualGarage.resetPart('${key}')" style="background: transparent; border: 1px solid ${part.color}; color: ${part.color}; padding: 5px 15px; border-radius: 15px; font-size: 0.8rem; cursor: pointer;">
                        <i class="fa-solid fa-rotate"></i> Remplacé
                    </button>
                    ${wear?.isOver ? '<p style="color: #ff4d4d; font-size: 0.8rem; margin: 10px 0 0 0;"><i class="fa-solid fa-triangle-exclamation"></i> Limite du manuel atteinte : à remplacer.</p>' : ""}
                </div>
            `;
    }

    const logsHTML = (this.data.logs || []).map((log) => `
                <div style="display: flex; justify-content: space-between; align-items: center; gap: 10px; background: rgba(255,255,255,0.05); padding: 12px 15px; border-radius: 10px; margin-top: 10px;">
                    <div style="min-width: 0; overflow-wrap: anywhere;">
                        <div style="color: #aaa; font-size: 0.8rem;">${escapeHtml(new Date(log.createdAt).toLocaleDateString("fr-FR"))} | ${escapeHtml(formatKm(log.km))} km</div>
                        <strong style="color: #fff;">${escapeHtml(log.description || log.category)}</strong>
                    </div>
                    <button data-action="VirtualGarage.deleteLog(${Number(log.id)})" aria-label="Effacer cet entretien" style="background: none; border: none; color: #ff4d4d; font-size: 1rem; padding: 10px; cursor: pointer;"><i class="fa-solid fa-trash"></i></button>
                </div>`).join("");

    // eslint-disable-next-line no-restricted-syntax
overlay.innerHTML = `
            <button data-action="VirtualGarage.closeUI()" aria-label="Fermer" style="position: absolute; top: 20px; right: 20px; background: none; border: none; color: #fff; font-size: 2rem; cursor: pointer;"><i class="fa-solid fa-xmark"></i></button>
            <i class="fa-solid fa-motorcycle" style="font-size: 3rem; color: #00d2ff; filter: drop-shadow(0 0 10px #00d2ff); margin-bottom: 10px;"></i>
            <h1 style="font-size: 1.5rem; margin: 0; text-transform: uppercase; color: #00d2ff;">Mon Garage</h1>
            <p style="color: #aaa; margin-bottom: 20px; text-align: center;">Suivi d'entretien kilométrique</p>
            
            <div style="width: 90%; max-width: 500px; background: rgba(0,0,0,0.4); border-radius: 20px; padding: 20px; margin-bottom: 20px; box-shadow: 0 5px 15px rgba(0,0,0,0.5);">
                <div style="display: flex; gap: 10px; margin-bottom: 15px;">
                    <div style="flex: 1;">
                        <label for="garage-model" style="font-size: 0.8rem; color: #777;">Modèle du scooter</label>
                        <input type="text" id="garage-model" value="${escapeHtml(this.getModel())}" style="width: 100%; background: #222; border: 1px solid #444; color: #fff; padding: 10px; border-radius: 10px; box-sizing: border-box; margin-top: 5px; outline: none;">
                    </div>
                </div>
                <div style="display: flex; gap: 10px; margin-bottom: 15px;">
                    <div style="flex: 1;">
                        <label for="garage-initial-km" style="font-size: 0.8rem; color: #777;">Kilométrage initial (compteur)</label>
                        <input type="number" id="garage-initial-km" value="${this.data.initialKm}" style="width: 100%; background: #222; border: 1px solid #444; color: #fff; padding: 10px; border-radius: 10px; box-sizing: border-box; margin-top: 5px; outline: none;">
                    </div>
                </div>
                <button data-action="VirtualGarage.updateVehicle()" style="width: 100%; background: #00d2ff; color: #000; font-weight: bold; padding: 12px; border: none; border-radius: 10px; cursor: pointer;">
                    <i class="fa-solid fa-floppy-disk"></i> Enregistrer
                </button>
            </div>
            
            <div style="width: 90%; max-width: 500px; padding-bottom: 30px;">
                <h3 style="color: #fff; margin-bottom: 15px; border-bottom: 1px solid #333; padding-bottom: 10px; display: flex; justify-content: space-between;">
                    <span>Entretien</span>
                    <span style="color: #00d2ff;">${formatKm(this.getTotalKm())} km</span>
                </h3>
                ${partsHTML}
                <p style="color: #aaa; font-size: 0.8rem;">${manual ? "Kilométrages du manuel du Jordon Jog 50, modèle 2026. Pour une autre année, suivez votre notice." : "Le bon kilométrage dépend du véhicule : suivez votre notice."}</p>

                <h3 style="color: #fff; margin: 30px 0 10px; border-bottom: 1px solid #333; padding-bottom: 10px;">Mon carnet amateur</h3>
                <p style="color: #aaa; font-size: 0.8rem;">Ce que vous notez vous-même. Un garage ne le voit que si vous lui donnez accès, et il ne peut pas le modifier. L'accès des garages et le carnet qu'ils remplissent sont dans « Mon Véhicule ».</p>
                <label for="garage-other" style="font-size: 0.8rem; color: #aaa;">Autre entretien fait</label>
                <div style="display: flex; gap: 10px; margin-top: 5px;">
                    <input type="text" id="garage-other" maxlength="100" placeholder="Batterie, ampoule…" data-enter-action="VirtualGarage.addOther()" style="flex: 1; min-width: 0; background: #222; border: 1px solid #444; color: #fff; padding: 10px; border-radius: 10px; font-size: 16px;">
                    <button data-action="VirtualGarage.addOther()" style="background: #00d2ff; color: #000; font-weight: bold; padding: 10px 15px; border: none; border-radius: 10px; cursor: pointer;">Ajouter</button>
                </div>
                ${logsHTML}
            </div>
        `;
  },
};

document.addEventListener("DOMContentLoaded", () => {
  VirtualGarage.init();
});

/**
 * Carnet d'entretien du pilote (serveur souverain, sovereign-core/server/garages.js, 25/11/2026).
 * Le pilote donne accès à son garage en lui montrant un code à 6 chiffres (15 minutes) et peut
 * retirer cet accès ; les interventions scellées par le garage restent dans son carnet.
 */
const card = (inner, color = "#333") =>
  `<div style="text-align:center; padding:20px; color:#aaa; border:1px dashed ${color}; border-radius:10px; font-size:0.9rem;">${inner}</div>`;

window.GarageClient = {
  loadMaintenanceLogs: async function () {
    const container = document.getElementById('maintenance-logs-container');
    if (!container) return;
    let data;
    try {
      data = await sovereignRequest('/maintenance', { method: 'GET' });
    } catch (e) {
      // eslint-disable-next-line no-restricted-syntax
      container.innerHTML = card(e && e.status === 401
        ? '<i class="fa-solid fa-triangle-exclamation"></i> Connectez-vous pour consulter votre carnet d\'entretien.'
        : '<i class="fa-solid fa-triangle-exclamation"></i> Carnet indisponible pour le moment.', '#ff3333');
      return;
    }

    let html = `<button data-action="GarageClient.giveAccess()" style="background:#00ff88; color:#000; font-weight:bold; border:none; border-radius:8px; padding:10px; cursor:pointer;">
        <i class="fa-solid fa-key"></i> Donner accès à mon garage</button>
      <div id="garage-access-code" role="status" aria-live="polite"></div>`;

    for (const g of data.garages) {
      const id = safeId(g.garageId);
      if (!id) continue;
      html += `<div style="display:flex; justify-content:space-between; align-items:center; gap:10px; font-size:0.85rem; color:#ccc;">
          <span><i class="fa-solid fa-wrench"></i> ${escapeHtml(g.name)} a accès à votre carnet</span>
          <button data-action="GarageClient.revoke('${id}')" style="background:transparent; border:1px solid #ff4d4d; color:#ff4d4d; border-radius:5px; padding:4px 8px; cursor:pointer;">Retirer</button>
        </div>`;
    }

    const logs = data.logs.filter((log) => log.certified); // les notes du pilote sont dans « Mon Garage »
    if (logs.length === 0) {
      html += card("Aucun entretien noté par un garage pour l'instant. Ceux que vous faites vous-même se notent dans « Garage Virtuel ».");
    }
    for (const log of logs) {
      html += `
          <div style="background: rgba(255,255,255,0.05); border: 1px solid #00ff88; border-radius: 10px; padding: 15px; position:relative;">
            <div style="position:absolute; top:-10px; right:10px; background:#00ff88; color:#000; font-weight:bold; font-size:0.6rem; padding:3px 8px; border-radius:10px; text-transform:uppercase;"><i class="fa-solid fa-check-circle"></i> ${escapeHtml(log.garageName)}</div>
            <div style="color: #aaa; font-size: 0.8rem; margin-bottom: 5px;">
              <i class="fa-regular fa-calendar"></i> ${escapeHtml(new Date(log.createdAt).toLocaleDateString('fr-FR'))}
              ${log.km === null ? '' : `&nbsp;|&nbsp; <i class="fa-solid fa-gauge-high"></i> ${escapeHtml(log.km.toLocaleString('fr-FR'))} km`}
            </div>
            <strong style="color: #fff; font-size: 1rem; display:block; margin-bottom: 5px;">${escapeHtml(log.category)}</strong>
            <p style="color: #ccc; font-size: 0.85rem; line-height: 1.4; margin: 0;">${escapeHtml(log.description)}</p>
          </div>`;
    }
    // eslint-disable-next-line no-restricted-syntax
    container.innerHTML = html;
  },

  /** Code à montrer au garage ; il voit le kilométrage saisi. */
  giveAccess: async function () {
    const answer = prompt("Votre garage verra les entretiens que vous notez vous-même, sans pouvoir les modifier. Il pourra aussi noter ses interventions. Chacune est gardée 5 ans comme preuve : elle ne pourra plus être modifiée ni effacée, même si vous supprimez votre compte.\n\nKilométrage au compteur (facultatif, visible par ce garage) :", "");
    if (answer === null) return;
    const km = answer.replace(/\s/g, "");
    try {
      const res = await sovereignRequest('/maintenance/code', { method: 'POST', body: { km: km === "" ? null : Number(km) } });
      const box = document.getElementById('garage-access-code');
      if (box) {
        box.textContent = `Code pour votre garage : ${res.code} (valable 15 minutes, une seule fois). Il pourra noter ses interventions dans votre carnet.`;
      }
    } catch (e) {
      alert(e?.message || "Code indisponible pour le moment.");
    }
  },

  revoke: async function (garageId) {
    if (!confirm("Retirer l'accès de ce garage à votre carnet ? Il ne verra plus les entretiens que vous notez vous-même. Les interventions qu'il a déjà notées restent dans votre carnet.")) return;
    try {
      await sovereignRequest(`/maintenance/garages?garage=${encodeURIComponent(garageId)}`, { method: 'DELETE' });
    } catch (e) {
      alert(e?.message || "Accès non retiré.");
    }
    await this.loadMaintenanceLogs();
  },
};

registerAction('GarageClient.giveAccess', () => window.GarageClient.giveAccess());
registerAction('GarageClient.revoke', (id) => window.GarageClient.revoke(id));
