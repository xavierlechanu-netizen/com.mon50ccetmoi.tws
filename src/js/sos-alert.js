/**
 * Alerte SOS (chute détectée ou SOS manuel) — 15/11/2026.
 *
 * Avant : l'appli annonçait « Ange(s) Gardien(s) notifiés par SMS » alors qu'aucun SMS n'était
 * jamais parti (file Firestore que rien ne lisait), avec une position fictive.
 * Maintenant :
 *  1. vraie position GPS ;
 *  2. envoi automatique des SMS par le serveur souverain (OVHcloud) quand l'appli y est connectée,
 *     et succès annoncé SEULEMENT si le serveur confirme l'envoi ;
 *  3. sinon, l'appli le dit et propose en un geste : appeler le 112, ou envoyer sa position par SMS
 *     depuis le téléphone (application SMS pré-remplie).
 */

const FRESH_MS = 2 * 60 * 1000;

const FALL_G = 4.5;
const GPS_FRESH_MS = 15 * 1000;
const RIDING_RECENT_MS = 30 * 1000;
const TRIP_RECENT_MS = 10 * 60 * 1000;
/** Délai entre le choc et l'écran de chute, le temps de voir si le GPS montre qu'on roule encore. */
export const FALL_CONFIRM_MS = 8 * 1000;
// Un relevé GPS à plus de 10 km/h pris 4 s ou plus après le choc : on roule encore (nid-de-poule, ralentisseur)
const STILL_RIDING_AFTER_MS = 4 * 1000;

/** Force d'une mesure du capteur, en G (1 = téléphone immobile). */
export function impactG(acc) {
  return acc ? Math.sqrt((acc.x || 0) ** 2 + (acc.y || 0) ** 2 + (acc.z || 0) ** 2) / 9.81 : 0;
}

/** Résultat d'un essai de choc : force la plus haute mesurée et ce que la détection en aurait fait. */
export function impactVerdict(peak, gps) {
  const force = `Choc le plus fort : ${peak.toFixed(1)} G (il faut plus de ${FALL_G} G).`;
  if (peak <= FALL_G) return `${force} Trop faible : pas d'alerte.`;
  return isFallImpact({ x: peak * 9.81 }, gps)
    ? `${force} Une alerte serait partie.`
    : `${force} Ignoré : à l'arrêt, pas de trajet en cours.`;
}

/**
 * Vrai si ce choc peut être une chute : on roulait il y a moins de 30 s, ou le GPS n'a jamais répondu
 * (dans le doute), ou le GPS s'est tu pendant un trajet de moins de 10 min (tunnel).
 * Un GPS ancien sans trajet récent, c'est un téléphone posé à l'arrêt (faux déclenchements sur iPhone, 14/12/2026).
 */
export function isFallImpact(acc, { lastGpsFixAt = 0, lastRidingAt = 0, now = Date.now() } = {}) {
  if (!acc) return false;
  if (impactG(acc) <= FALL_G) return false;
  if (now - lastRidingAt <= RIDING_RECENT_MS || !lastGpsFixAt) return true;
  return now - lastGpsFixAt > GPS_FRESH_MS && now - lastRidingAt <= TRIP_RECENT_MS;
}

/** Vrai si la chute se confirme : aucun relevé GPS à plus de 10 km/h pris 4 s ou plus après le choc. */
export function fallConfirmed(shockAt, lastMovingFixAt = 0) {
  return lastMovingFixAt < shockAt + STILL_RIDING_AFTER_MS;
}

/** Lien de carte (OpenStreetMap) vers une position. */
export function mapLink(pos) {
  const lat = pos.lat.toFixed(5);
  const lng = pos.lng.toFixed(5);
  return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}`;
}

/** Texte du SMS envoyé depuis le téléphone du pilote. */
export function sosText(pos, kind = "fall") {
  const debut = kind === "manual"
    ? "ALERTE SOS mon50ccetmoi : j'ai besoin d'aide."
    : "ALERTE SOS mon50ccetmoi : j'ai peut-être chuté et j'ai besoin d'aide.";
  const quoi = pos && pos.ageMin ? `Ma dernière position connue (il y a ${pos.ageMin} min)` : "Ma position";
  const ou = pos ? ` ${quoi} : ${mapLink(pos)}` : " Ma position n'a pas pu être obtenue.";
  return `${debut}${ou} Si je ne réponds pas, appelez le 112.`;
}

/** Numéros nettoyés (chiffres et « + »), sans doublons ni vides. */
export function cleanNumbers(list) {
  return [...new Set((list || []).map((n) => String(n || "").replace(/[^\d+]/g, "")).filter((n) => n.length >= 6))];
}

/** Numéros saisis que le serveur refusera : seuls les mobiles français 06/07 et belges +32 4… reçoivent l'alerte (sms-ovh.js). */
export function invalidContacts(list) {
  return list
    .map((n) => String(n || "").trim())
    .filter((n) => n && !/^(?:(?:0|\+33|0033)[67]\d{8}|(?:\+32|0032)0?4[5-9]\d{7})$/.test(n.replace(/[\s.\-()]/g, "")));
}

// SOS du 06/12/2026 vers un mobile belge : accepté par OVHcloud, jamais reçu. À retirer quand la réception est prouvée.
export const AVIS_BELGIQUE = "La réception des SMS en Belgique n'est pas garantie pour le moment. Envoyez aussi l'alerte depuis votre téléphone et appelez le 112.";

export function hasBelgianContact(list) {
  return (list || []).some((n) => /^(\+32|0032)/.test(String(n || "").replace(/[\s.\-()]/g, "")));
}

/** Un des anges gardiens n'a pas été servi (plafond du serveur, numéro refusé par OVHcloud). */
export function partialSend(sent, contacts) {
  return sent > 0 && sent < cleanNumbers(contacts).length;
}

/** Lien qui ouvre l'application SMS pré-remplie (syntaxe iPhone ou Android). */
export function smsHref(numbers, text, userAgent = "") {
  const body = encodeURIComponent(text);
  const nums = cleanNumbers(numbers);
  if (/iPhone|iPad|iPod/i.test(userAgent)) {
    return nums.length > 1 ? `sms:/open?addresses=${nums.join(",")}&body=${body}` : `sms:${nums[0] || ""}&body=${body}`;
  }
  return `sms:${nums.join(",")}?body=${body}`;
}

/**
 * Position de l'appli si elle est récente, sinon une nouvelle mesure GPS. Si la mesure échoue, la dernière
 * position connue avec son âge (ageMin) : mieux qu'aucun SMS, mais jamais présentée comme actuelle.
 */
export function getSosPosition({ win = globalThis, timeoutMs = 8000 } = {}) {
  const cur = win.currentPosition;
  const known = cur && Number.isFinite(cur.lat) && Number.isFinite(cur.lng) && cur.timestamp
    ? { lat: cur.lat, lng: cur.lng, accuracy: cur.accuracy } : null;
  if (known && Date.now() - cur.timestamp < FRESH_MS) return Promise.resolve(known);
  const last = () => (known ? { ...known, ageMin: Math.round((Date.now() - cur.timestamp) / 60000) } : null);
  const geo = win.navigator && win.navigator.geolocation;
  if (!geo) return Promise.resolve(last());
  return new Promise((resolve) => {
    geo.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      () => resolve(last()),
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 30000 }
    );
  });
}

/**
 * Envoi automatique par le serveur souverain. Renvoie toujours { sent, reason } :
 * sent > 0 seulement si le serveur a confirmé l'envoi ; retry : panne passagère, un nouvel essai a un sens.
 */
export async function sendSosAuto({ position, contacts, kind, id }, { client = globalThis.sovereignClient } = {}) {
  if (!contacts || contacts.length === 0) return { sent: 0, reason: "Aucun ange gardien enregistré." };
  if (!client || typeof client.sendSos !== "function") {
    return { sent: 0, reason: "L'envoi automatique des SMS n'est pas encore en service." };
  }
  // Jeton SOS (30 jours) obtenu à la connexion par mot de passe : voir sovereign-session.js
  if (!client.sosToken && !client.token) {
    return { sent: 0, reason: "L'envoi automatique des SMS n'est pas activé sur ce téléphone." };
  }
  try {
    const res = await client.sendSos({ ...position, contacts, kind, id });
    const sent = Number(res && res.sent) || 0;
    return sent > 0 ? { sent } : { sent: 0, reason: "Aucun SMS n'a pu partir." };
  } catch (e) {
    // fetch sans réseau : TypeError au message anglais
    const reason = e instanceof TypeError ? "Pas de connexion au serveur." : (e && e.message) || "L'envoi des SMS a échoué.";
    return { sent: 0, reason, retry: !(e && e.status < 500) };
  }
}
