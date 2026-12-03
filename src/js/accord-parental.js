/** Page accord-parental.html : le pilote demande l'accord ; le parent (#t=jeton reçu par SMS) répond. */
import { SovereignClient } from '../../sovereign-core/client/sovereign-sdk.js';
import { CONFIG } from './config.js';
import { sovereignRequest } from './sovereign.js';

const $ = (id) => document.getElementById(id);
const say = (text) => { $('message').textContent = text; };
const token = new URLSearchParams(location.hash.slice(1)).get('t');

async function attempt(action) {
  say('');
  try {
    await action();
  } catch (e) {
    say(e.message || 'Réseau injoignable. Réessayez.');
  }
}

const onSubmit = (id, action) => $(id).addEventListener('submit', (event) => {
  event.preventDefault();
  attempt(action);
});

function show(status) {
  $('naissance').hidden = status.birthDateKnown;
  $('demande').hidden = !status.minor || status.consented;
  if (status.canShare) say('C\'est bon : tu peux partager avec les autres pilotes.');
}

if (token) {
  const client = new SovereignClient({ apiBaseUrl: CONFIG.SOVEREIGN.API_URL });
  const post = (step, body = {}) => client.request(`/parental/${step}`, { method: 'POST', body: { token, ...body } });
  const answer = async (accept) => {
    if (accept && !$('parental').checked) return say('Cochez la case pour donner votre accord.');
    await post('reponse', { accept, code: $('code').value.trim(), parentName: $('nom').value });
    say(accept ? 'Accord enregistré. Gardez ce SMS pour pouvoir le retirer.' : 'Accord retiré.');
  };
  attempt(async () => {
    const info = await post('lien');
    $('pseudo').textContent = info.pseudo;
    $('parent').hidden = false;
    if (info.consented) say('Votre accord est actuellement donné.');
  });
  $('envoyer-code').addEventListener('click', () => attempt(async () => {
    await post('code');
    say('Code envoyé par SMS (valable 10 minutes).');
  }));
  onSubmit('reponse', () => answer(true));
  $('retirer').addEventListener('click', () => attempt(() => answer(false)));
} else {
  attempt(async () => show(await sovereignRequest('/parental', { method: 'GET' })));
  onSubmit('naissance', async () => show(await sovereignRequest('/parental/naissance', { method: 'POST', body: { birthDate: $('date').value } })));
  onSubmit('demande', async () => {
    await sovereignRequest('/parental/demande', { method: 'POST', body: { parentPhone: $('tel-parent').value, secondPhone: $('tel-second').value } });
    say('SMS envoyé à ton parent. Reviens ici après son accord.');
  });
  $('tel-parent').value = localStorage.getItem('guardian_contact_1') || '';
  $('tel-second').value = localStorage.getItem('guardian_contact_2') || '';
}
