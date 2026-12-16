import { db, auth, CONFIG, secureGetItem, secureSetItem } from './config.js';
import { registerAction } from './actionRegistry.js';


// Ajout pour la sécurité XSS
function escapeHTML(str) {
  if (typeof str !== 'string') return str;
  return str.replace(/[&<>'"]/g, function(s) {
    const entityMap = { '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' };
    return entityMap[s];
  });
}

﻿/**
 * 🏆 SAFE RIDER CHALLENGES
 * Gamification et récompenses BVC basées sur le kilométrage
 */

window.SafeRider = {
  currentDistance: 0,
  milestones: [
    { km: 50, reward: 10, name: "Pilote Prudent - 50 km" },
    { km: 100, reward: 25, name: "Endurance - 100 km" },
    { km: 500, reward: 100, name: "Vétéran - 500 km" },
    { km: 1000, reward: 500, name: "Maître de la Route - 1000 km" },
  ],

  init: function () {
    if (!localStorage.getItem("safe_rider_claimed")) {
      localStorage.setItem("safe_rider_claimed", JSON.stringify([]));
    }

    // Polling de la distance
    setInterval(() => {
      this.checkMilestones();
    }, 5000); // Check every 5s
  },

  getAppDistance: function () {
    return window.session?.totalDistance || 0; // odomètre de l'appli (app-features.js)
  },

  checkMilestones: function () {
    const distance = this.getAppDistance();
    const claimed = JSON.parse(
      localStorage.getItem("safe_rider_claimed") || "[]",
    );

    for (const milestone of this.milestones) {
      if (distance >= milestone.km && !claimed.includes(milestone.km)) {
        this.awardMilestone(milestone);
      }
    }
  },

  // Un seul essai par ouverture de l'appli ; un refus ou une panne sera retenté à la suivante
  tried: new Set(),

  awardMilestone: async function (milestone) {
    if (typeof window.BVCManager === "undefined" || this.tried.has(milestone.km)) return;
    this.tried.add(milestone.km);

    const ok = await window.BVCManager.add(milestone.reward, "SAFE_RIDER_MILESTONE", { milestoneKm: milestone.km });
    if (!ok) return; // pas accordé : ni marqué « reçu », ni annoncé
    const claimed = JSON.parse(localStorage.getItem("safe_rider_claimed") || "[]");
    localStorage.setItem("safe_rider_claimed", JSON.stringify([...claimed, milestone.km]));
    if (ok === "deja") return; // déjà versé (autre téléphone)

    // Notification UI
    const msg = `🏆 Challenge Réussi : ${milestone.name} ! Vous avez gagné ${milestone.reward} Pts mon50cc !`;
    if (typeof speak === "function") speak(msg);

    // Afficher popup
    this.showPopup(msg);
  },

  showPopup: function (message) {
    const popup = document.createElement("div");
    popup.style = `
            position: fixed; top: 20px; left: 50%; transform: translateX(-50%);
            background: linear-gradient(90deg, #cca300, #b38f00); color: #000;
            padding: 15px 25px; border-radius: 30px; font-weight: bold;
            box-shadow: 0 5px 15px rgba(0,0,0,0.5); z-index: 60000;
            animation: slideDown 0.5s ease-out, fadeOut 0.5s ease-in 4s forwards;
            display: flex; align-items: center; gap: 15px;
        `;
    // eslint-disable-next-line no-restricted-syntax
popup.innerHTML = `<i class="fa-solid fa-trophy" style="font-size: 1.5rem;"></i> <span>${escapeHTML(message)}</span>`;

    const style = document.createElement("style");
    // eslint-disable-next-line no-restricted-syntax
style.innerHTML = `
            @keyframes slideDown { from { top: -50px; opacity: 0; } to { top: 20px; opacity: 1; } }
            @keyframes fadeOut { from { opacity: 1; } to { opacity: 0; display: none; } }
        `;
    document.head.appendChild(style);
    document.body.appendChild(popup);

    setTimeout(() => {
      if (document.body.contains(popup)) document.body.removeChild(popup);
    }, 4500);
  },
};

document.addEventListener("DOMContentLoaded", () => {
  SafeRider.init();
});

// --- Action Registry (ESM) ---
registerAction('escapeHTML', escapeHTML);
