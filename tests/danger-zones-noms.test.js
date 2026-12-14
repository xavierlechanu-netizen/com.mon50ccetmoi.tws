/**
 * Carte des dangers : chaque signalement garde son vrai nom (12/12/2026). Avant, « Police », « animal »,
 * « Route Dégradée » et « danger immédiat » s'affichaient tous « Nid-de-poule ».
 */
const fs = require("fs");
const path = require("path");

const read = (f) => fs.readFileSync(path.join(__dirname, "../src/js", f), "utf8")
  .replace(/^import .*$/gm, "").replace(/^export /gm, "");

test.each([
  ["Police", "👮 Police"],
  ["Route Dégradée", "⚠️ Route dégradée"],
  ["animal", "🐾 Animal sur la route"],
  ["danger_immediat", "⚠️ Danger immédiat"],
  ["radar", "⚠️ Radar"],
  ["POTHOLE", "🕳️ Nid-de-poule"],
])("%s s'affiche « %s »", (type, attendu) => {
  // Même méthode que les autres tests du projet pour charger un module ES sans transpilation
  // eslint-disable-next-line no-new-func
  new Function(`${read("points-core.js")}\n${read("danger-zones.js")}`)();
  let bulle = "";
  const marker = { addTo: () => marker, bindPopup: (html) => { bulle = html; } };
  window.L = { divIcon: () => ({}), marker: () => marker };
  window.map = {};
  window.DangerZones.renderHazardOnMap({ id: "1", type, lat: 45, lng: 4 });
  expect(bulle.replace(/\s+/g, " ")).toContain(`> ${attendu} </h4>`);
});
