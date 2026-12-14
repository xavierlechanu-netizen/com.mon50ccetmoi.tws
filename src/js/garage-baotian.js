/**
 * Garage BAOTIAN FRANCE (Anglet) sur la carte : mise en avant gratuite et sans engagement, distincte du réseau
 * des garages partenaires (droit d'entrée 50 €).
 *
 * Allumé le 14/12/2026 : accord écrit de Baotian France (e-mail du 14/12/2026) pour afficher le nom,
 * l'adresse et le téléphone. Retirable à tout moment par simple e-mail : ENABLED à false, monter CACHE_NAME
 * (sw.js), publier.
 *
 * Sources : nom, adresse et téléphone sur baotian-france.fr (pages ouvertes le 14/12/2026) ; coordonnées par le
 * géocodage IGN (data.geopf.fr), au numéro, le 14/12/2026.
 */

export const GARAGE_BAOTIAN = Object.freeze({
  ENABLED: true,
  NAME: "BAOTIAN FRANCE",
  ADDRESS: "3 allée Louis de Foix, 64600 Anglet",
  PHONE: "05 59 15 07 04",
  LAT: 43.523736,
  LNG: -1.503147,
});

/** Contenu de la fenêtre du marqueur : uniquement du texte (textContent), jamais de HTML. */
export function buildGarageBaotianPopup(g = GARAGE_BAOTIAN, doc = document) {
  const box = doc.createElement("div");
  const title = doc.createElement("strong");
  title.textContent = `🛵 ${g.NAME}`;
  const address = doc.createElement("div");
  address.textContent = g.ADDRESS;
  const phone = doc.createElement("a");
  phone.href = `tel:${g.PHONE.replace(/\s/g, "")}`;
  phone.textContent = g.PHONE;
  box.append(title, address, phone);
  return box;
}

/** Pose le marqueur si actif ; renvoie vrai s'il l'a posé. `map` et `L` : Leaflet. */
export function initGarageBaotian({ map, L, g = GARAGE_BAOTIAN, doc = document } = {}) {
  if (!g.ENABLED || !map || !L) return false;
  const icon = L.divIcon({
    html: '<div style="font-size:22px; line-height:32px; text-align:center;">🛵</div>',
    className: "garage-baotian-marker",
    iconSize: [32, 32],
    iconAnchor: [16, 16],
  });
  L.marker([g.LAT, g.LNG], { icon, title: g.NAME })
    .addTo(map)
    .bindPopup(buildGarageBaotianPopup(g, doc), { maxWidth: 300 });
  return true;
}

// Même attente de la carte que petit-stop.js (30 s au plus), rien si éteint.
if (typeof window !== "undefined" && GARAGE_BAOTIAN.ENABLED) {
  let tries = 0;
  const wait = setInterval(() => {
    if ((window.map && window.L && initGarageBaotian({ map: window.map, L: window.L })) || ++tries >= 30) clearInterval(wait);
  }, 1000);
}
