/** Les commandes vocales d'urgence lancent la même alerte que le bouton SOS (avant : fonctions inexistantes). */
const fs = require("fs");
const path = require("path");

test.each(["nexus-atlas-voice.js", "oracle-voice.js"])("%s appelle l'alerte SOS", (f) => {
  const code = fs.readFileSync(path.join(__dirname, "../src/js", f), "utf8");
  expect(code).toContain("window.triggerFallAlert(true)");
  expect(code).not.toMatch(/triggerSOS|SOSEmergency/);
});
