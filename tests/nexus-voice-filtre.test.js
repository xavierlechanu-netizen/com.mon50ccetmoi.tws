/** Le filtre de commandes de Nexus Atlas ne doit pas détourner les questions du pilote. */
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const code = fs.readFileSync(path.join(__dirname, "../src/js/nexus-atlas-voice.js"), "utf8").replace(/^import .*$/gm, "");
const ctx = { window: { addEventListener() {} }, console, setTimeout: () => 0, setInterval: () => 0, navigator: {},
  localStorage: { getItem: () => null, setItem() {} },
  document: { addEventListener() {}, getElementById: () => null, querySelector: () => null } };
vm.createContext(ctx);
vm.runInContext(code, ctx);
const action = (q) => ctx.window.NexusAtlasEngine.processQuery(q).action;

test.each([
  "quand vidanger la transmission de mon jog",
  "quel huil utiliser pour le moteur",
  "Quelle huile et quelle essence pour mon Jordon Jog ?",
  "Comment savoir quel mélange mettre dans un 2 temps ?",
  "Que faire si mon 50 cc tombe en panne sur la route ?",
  "Comment signaler un danger ?",
  "manuel Yamaha Neo's 50 4 temps",
  "huile 2 temps",
  "Où trouver le manuel du Yamaha Neo's 50 deux-temps ?",
])("la question « %s » va aux réponses de Nexus", (q) => expect(action(q)).toBe("UNKNOWN"));

test.each([
  ["il y a un danger sur la route", "REPORT_HAZARD"],
  ["des travaux devant", "REPORT_HAZARD"],
  ["quel temps fait-il", "WEATHER_CHECK"],
  ["où est l'essence la moins chère", "COMPARE_GAS_PRICES"],
  ["diagnostic moteur", "AI_DIAGNOSTIC"],
  ["appelle les secours", "EMERGENCY_CALL"],
  ["comment aller à Aurec ?", "NAVIGATE_TO"],
  ["comment rentrer à la maison", "GO_HOME"],
  ["quels sont mes points", "OPEN_PROFILE"],
  ["quelle station est la plus proche", "COMPARE_GAS_PRICES"],
])("la commande « %s » reste une commande", (q, attendu) => expect(action(q)).toBe(attendu));
