/**
 * Branchement de l'appli sur le serveur souverain (OVHcloud) : connexion (comptes.js) et alerte SOS automatique.
 * Logique : sovereign-session.js.
 */
import { SovereignClient } from '../../sovereign-core/client/sovereign-sdk.js';
import { CONFIG } from './config.js';
import { createSovereignSession, SOS_TOKEN_KEY, SESSION_KEY } from './sovereign-session.js';

function localStore() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export const sovereignSession = createSovereignSession({
  client: new SovereignClient({ apiBaseUrl: CONFIG.SOVEREIGN.API_URL }), storage: localStore(),
});

// Lu par sos-alert.js au moment de l'alerte
window.sovereignClient = sovereignSession.client;
if (sovereignSession.restore()) sovereignSession.renewIfDue();

/**
 * Profil du pilote sur le serveur souverain : sans argument le lit, avec des changements
 * ({brand, model, department, ghostMode}) les enregistre. null si pas de compte ou serveur muet.
 */
export async function sovereignProfile(changes = null) {
  if (!sovereignSession.hasAccount()) return null;
  try {
    const res = await sovereignSession.client.request('/profile', changes ? { method: 'PATCH', body: changes } : { method: 'GET' });
    return res.profile || null;
  } catch (e) {
    console.warn('[Profil] serveur souverain :', e?.status || e?.message);
    return null;
  }
}

/** Appel au serveur souverain avec la session du pilote (SOS communautaire, cortège, convoi). */
export function sovereignRequest(endpoint, options) {
  if (!sovereignSession.hasAccount()) {
    return Promise.reject(Object.assign(new Error('Connectez-vous pour utiliser cette fonction.'), { status: 401 }));
  }
  return sovereignSession.client.request(endpoint, options);
}

/** Vrai si ce téléphone peut envoyer l'alerte SOS automatique. */
export function isSovereignSosReady() {
  return sovereignSession.isReady();
}
