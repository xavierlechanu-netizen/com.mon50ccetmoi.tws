import { db, auth, CONFIG, secureGetItem, secureSetItem } from './config.js';
import { registerAction } from './actionRegistry.js';
import { deconnecterCeTelephone } from './comptes.js';

function logout() {
  deconnecterCeTelephone().then(() => {
    window.location.href = "login.html";
  });
}

// --- Action Registry (ESM) ---
registerAction('logout', logout);
