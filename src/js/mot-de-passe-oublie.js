import { CONFIG } from './config.js';

const $ = (id) => document.getElementById(id);
const showOnly = (shown) => {
  for (const id of ['reset-demande', 'reset-envoye', 'reset-form', 'reset-ok']) $(id).hidden = id !== shown;
};

let token = null;
function readLink() {
  const fromLink = new URLSearchParams(location.hash.slice(1)).get('token');
  if (fromLink) {
    token = fromLink;
    // Le lien est secret : il ne reste ni dans la barre d'adresse ni dans l'historique
    history.replaceState(null, '', location.pathname);
  }
  showOnly(token ? 'reset-form' : 'reset-demande');
}
readLink();
// Lien ouvert dans un onglet déjà sur cette page : le navigateur ne la recharge pas
window.addEventListener('hashchange', readLink);

/** Envoie à l'API. Rend null si tout va bien, sinon le message à montrer. */
async function envoyer(route, body, bouton) {
  bouton.disabled = true;
  try {
    const res = await fetch(`${CONFIG.SOVEREIGN.API_URL}${route}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (res.ok) return null;
    const data = await res.json().catch(() => ({}));
    return data.error || 'Demande impossible. Réessaie.';
  } catch {
    return 'Serveur injoignable. Vérifie ton réseau et réessaie.';
  } finally {
    bouton.disabled = false;
  }
}

$('reset-demande').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('demande-error').textContent = '';
  const erreur = await envoyer('/auth/forgot-password', { identifier: $('reset-id').value.trim() }, $('demande-submit'));
  if (erreur) $('demande-error').textContent = erreur;
  else showOnly('reset-envoye');
});

$('reset-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const password = $('reset-pass').value;
  $('reset-error').textContent = '';
  if (password !== $('reset-pass2').value) {
    $('reset-error').textContent = 'Les deux mots de passe sont différents.';
    return;
  }
  const erreur = await envoyer('/auth/reset-password', { token, password }, $('reset-submit'));
  if (erreur) $('reset-error').textContent = erreur;
  else showOnly('reset-ok');
});
