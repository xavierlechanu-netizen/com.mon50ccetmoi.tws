/**
 * Branchement des comptes sur le serveur souverain (logique : comptes-core.js).
 *
 *   import { comptes, onAuthChange } from './comptes.js';
 *   onAuthChange((user) => { ... });
 *   await comptes.seConnecter(email, motDePasse);
 *   await comptes.seDeconnecter();
 */
import { auth, localforage } from './config.js';
import { sovereignSession } from './sovereign.js';
import { createComptes, comptesErrorMessage } from './comptes-core.js';

export const comptes = createComptes({ sovereign: sovereignSession });

// auth.currentUser est le pilote du serveur souverain (mêmes champs : uid, displayName, getIdToken…)
// pour les écrans qui le lisent encore directement.
Object.defineProperty(auth, 'currentUser', { configurable: true, get: () => comptes.utilisateurActuel() });

export const onAuthChange = (callback) => comptes.onAuthChange(callback);
export { comptesErrorMessage };

/**
 * Déconnexion complète, pour tous les boutons « Déconnexion » : session, jeton SOS et profil
 * gardé sur ce téléphone, dans localStorage et sa copie IndexedDB (secureSetItem).
 */
export async function deconnecterCeTelephone() {
  await comptes.seDeconnecter();
  try {
    localStorage.removeItem('session');
  } catch {
    /* stockage indisponible : rien à effacer */
  }
  await localforage.removeItem('session').catch(() => {});
}

if (typeof window !== 'undefined') {
  window.comptes = comptes;
  window.onAuthChange = onAuthChange;
}
