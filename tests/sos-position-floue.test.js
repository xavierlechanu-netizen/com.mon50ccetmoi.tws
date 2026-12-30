/**
 * Bulle du SOS communautaire (src/js/sos-community.js) : position à 1 km près avant « J'arrive », exacte après.
 */
const fs = require("fs");
const path = require("path");

const code = fs.readFileSync(path.join(__dirname, "../src/js/sos-community.js"), "utf8").replace(/^import .*$/gm, "");
new Function("registerAction", "escapeHtml", "safeId", code)(() => {}, String, String);
const bulle = (etat) => window.SosSystem.infoHtml("id1", { author: "Pilote", type: "Crevaison", ...etat });

test.each([
  ["avant « J'arrive »", { approx: true }, true, /à 1 km près/],
  ["après « J'arrive »", { approx: false }, false, /Position exacte/],
  ["API pas encore reconstruite", {}, true, /Crevaison/],
  ["sa propre alerte", { approx: false, mine: true }, false, /Problème Résolu/],
])("%s", (_, etat, bouton, texte) => {
  expect(bulle(etat).includes("volunteerToHelp")).toBe(bouton);
  expect(bulle(etat)).toMatch(texte);
});
