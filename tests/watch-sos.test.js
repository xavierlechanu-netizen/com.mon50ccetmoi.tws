/** SOS de la montre : relié au vrai SOS, et jamais « envoyé » sans accusé de l'appli. */
const fs = require("fs");
const path = require("path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", "src", f), "utf8");

test("le bouton de la montre est enregistré et ne ment pas", () => {
  const w = read("js/inline-watch-1.js");
  expect(w).toMatch(/registerAction\("triggerWatchSOS", triggerWatchSOS\)/);
  expect(w).not.toMatch(/ALERTE SOS ENVOYÉE/);
  expect(w).toMatch(/AUCUNE alerte n'est partie/);
});

test("l'appli lance le vrai SOS et accuse réception", () => {
  const c = read("js/app-core.js");
  expect(c).not.toMatch(/sosActivate/);
  expect(c).toMatch(/triggerFallAlert\(true\);\s*window\.watchChannel\.postMessage\(\{ type: "SOS_RECU" \}\)/);
});
