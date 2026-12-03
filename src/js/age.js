/** Page age.html : date de naissance, demandée avant de partager sa position. */
import { sovereignRequest } from './sovereign.js';

const $ = (id) => document.getElementById(id);
const say = (text) => { $('message').textContent = text; };

function show(status) {
  $('naissance').hidden = status.birthDateKnown;
  if (status.canShare) say('C\'est bon : tu peux partager avec les autres pilotes.');
  else if (status.birthDateKnown) say('Le partage de position est réservé aux 18 ans et plus.');
}

async function attempt(action) {
  say('');
  try {
    show(await action());
  } catch (e) {
    say(e.message || 'Réseau injoignable. Réessayez.');
  }
}

attempt(() => sovereignRequest('/age', { method: 'GET' }));
$('naissance').addEventListener('submit', (event) => {
  event.preventDefault();
  attempt(() => sovereignRequest('/age', { method: 'POST', body: { birthDate: $('date').value } }));
});
