/**
 * API Client — mon50ccetmoi
 * Appels authentifiés au serveur souverain pour les paiements et l'espace assureur.
 */

import { sovereignSession } from './sovereign.js';

export class AuthRequiredError extends Error {
  constructor(message = "Authentification requise pour cette opération.") {
    super(message);
    this.name = "AuthRequiredError";
  }
}

// Mêmes noms et mêmes réponses que les anciennes Cloud Functions : les écrans d'achat ne changent pas.
// Réponse de la commande : { order_id, order_token, amount, currency, status, case_id, mode }.
const SOVEREIGN_PAYMENT_ROUTES = {
  createRevolutOrder: (o) => ({ method: "POST", endpoint: "/payments/orders", body: o.body || {} }),
  checkPaymentStatus: (o) => ({
    method: "GET",
    endpoint: `/payments/orders?case_id=${encodeURIComponent(String((o.query && o.query.case_id) || ""))}`,
  }),
  // Espace assureur (assureur.html) : entreprise vérifiée par SIREN, dossier retrouvé par son code
  getInsurerProfile: () => ({ method: "GET", endpoint: "/insurer/profile" }),
  registerInsurerProfile: (o) => ({ method: "POST", endpoint: "/insurer/profile", body: o.body || {} }),
  getLitigationCase: (o) => ({
    method: "GET",
    endpoint: `/insurer/cases/${encodeURIComponent(String((o.query && o.query.code) || ""))}`,
  }),
};

/** Appel correspondant à ce nom, ou null s'il n'y en a pas. */
export function sovereignPaymentRequest(functionName, options = {}) {
  const route = Object.prototype.hasOwnProperty.call(SOVEREIGN_PAYMENT_ROUTES, functionName)
    ? SOVEREIGN_PAYMENT_ROUTES[functionName] : null;
  return route ? route(options) : null;
}

async function sovereignFetch(request, functionName, timeoutMs) {
  if (!sovereignSession.hasAccount()) {
    throw new AuthRequiredError("Reconnectez-vous : votre session a expiré.");
  }
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const e = new Error(`Délai d'attente dépassé pour ${functionName} (${timeoutMs}ms)`);
      e.status = 408;
      reject(e);
    }, timeoutMs);
  });
  try {
    return await Promise.race([
      sovereignSession.client.request(request.endpoint, { method: request.method, body: request.body || null }),
      timeout,
    ]);
  } catch (e) {
    if (e && e.status === 401) throw new AuthRequiredError("Reconnectez-vous : votre session a expiré.");
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Appel authentifié. @param {string} functionName un nom de SOVEREIGN_PAYMENT_ROUTES (ex. 'createRevolutOrder')
 * @param {{body?: object, query?: object, timeoutMs?: number}} options
 */
export async function authFetch(functionName, options = {}) {
  const request = sovereignPaymentRequest(functionName, options);
  if (!request) throw new Error(`Appel inconnu : ${functionName}`);
  return sovereignFetch(request, functionName, options.timeoutMs || 15000);
}

// Exposition globale pour compatibilité avec l'existant
if (typeof window !== "undefined") {
  window.ApiClient = {
    authFetch,
    AuthRequiredError
  };
}
