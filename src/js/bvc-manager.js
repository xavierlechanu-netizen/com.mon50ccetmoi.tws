import { db, auth, CONFIG, secureGetItem, secureSetItem } from './config.js';
import { registerAction } from './actionRegistry.js';
import { pointsSouverains, messagePoints } from './points.js';

/**
 * BVC Manager (Brave Coins / Points de Bonne Conduite)
 * Le serveur décide de tout (barème, preuves, plafonds : functions/api/points-rules.js) ; l'appli
 * n'affiche que ce qu'il répond. Conforme OWASP ASVS v5.0.0-2.2.1, 2.2.2, 2.3.3.
 */
window.BVCManager = {
  balance: 0,

  init: async function() {
    await this.sync();
    // Pas d'écoute en temps réel sur le serveur : on relit le solde en revenant sur l'appli
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") this.sync();
    });
  },

  sync: async function() {
    if (!pointsSouverains.possible()) return;
    try {
      const { balance } = await pointsSouverains.soldeEtHistorique(1);
      this.setBalance(balance);
    } catch (e) {
      console.warn("[BVC] Solde indisponible :", e && e.message);
    }
  },

  setBalance: function(balance) {
    this.balance = balance;
    window.braveCoins = balance;
    this.updateUI();
  },

  /** Mouvement sur le serveur du VPS. Faux si refusé (message montré pour un plafond ou un solde). */
  mouvementSouverain: async function(action, reason, amount, metadata) {
    if (!pointsSouverains.possible()) return false;
    try {
      const res = await pointsSouverains.mouvement({ action, reason, amount, metadata });
      this.setBalance(res.balance);
      return res.idempotent ? "deja" : true;
    } catch (e) {
      console.warn(`[BVC] ${action} refusé :`, e && (e.status || ""), e && e.message);
      // Plafond du jour ou solde insuffisant : le pilote doit savoir pourquoi rien ne bouge
      if (e && (e.status === 429 || e.status === 402)) alert("ℹ️ " + messagePoints(e));
      return false;
    }
  },

  // Le serveur fixe le montant et vérifie la preuve : `amount` sert seulement à l'affichage immédiat.
  add: async function(amount, reason, metadata = {}) {
    if (!reason) {
      console.warn("[BVC] Gain de points ignoré : motif manquant.");
      return false;
    }
    if (amount <= 0) return false;
    return this.mouvementSouverain("AWARD", reason, amount, metadata);
  },

  deduct: async function(amount, reason = "GENERIC_SPEND", metadata = {}) {
    if (amount <= 0 || this.balance < amount) return false;
    return this.mouvementSouverain("DEDUCT", reason, amount, metadata);
  },

  getHistory: async function(limit = 30) {
    if (!pointsSouverains.possible()) return [];
    try {
      const { balance, history } = await pointsSouverains.soldeEtHistorique(limit);
      this.setBalance(balance);
      return history.map((h) => ({ ...h, amount: Math.abs(h.delta), created_at: h.createdAt }));
    } catch (e) {
      console.error("[BVC] Erreur chargement historique :", e);
      return [];
    }
  },

  updateUI: function() {
    const els = document.querySelectorAll(".bvc-balance-display");
    els.forEach(el => el.innerText = Math.floor(this.balance) + " Pts mon50cc");

    const balanceEl = document.getElementById("wallet-balance");
    if (balanceEl) balanceEl.innerText = Math.floor(this.balance) + " Pts mon50cc";

    const tokenEl = document.getElementById("bvc-count");
    if (tokenEl) tokenEl.innerText = Math.floor(this.balance);
  }
};
