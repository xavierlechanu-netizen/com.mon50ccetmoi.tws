/** Le filtre de commandes de Nexus Atlas ne doit pas détourner les questions du pilote. */
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const code = fs.readFileSync(path.join(__dirname, "../src/js/nexus-atlas-voice.js"), "utf8").replace(/^import .*$/gm, "");
// Vraie phrase météo (weather-advice.js), comme dans l'appli
const meteo = new Function(`${fs.readFileSync(path.join(__dirname, "../src/js/weather-advice.js"), "utf8").replace(/^export /gm, "")}; return { weatherIsStale, weatherSentence: typeof weatherSentence === "function" ? weatherSentence : undefined };`)(); // eslint-disable-line no-new-func
const ctx = { ...meteo, window: { addEventListener() {} }, console, setTimeout: () => 0, setInterval: () => 0, navigator: {},
  localStorage: { getItem: () => null, setItem() {} },
  document: { addEventListener() {}, getElementById: () => null, querySelector: () => null } };
vm.createContext(ctx);
vm.runInContext(code, ctx);
const nexus = (q) => ctx.window.NexusAtlasEngine.processQuery(q);
const action = (q) => nexus(q).action;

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
  ["contrôle radar à la sortie du village", "REPORT_POLICE"],
  ["comment aller à la station la moins chère", "COMPARE_GAS_PRICES"],
  ["combien coûte le SP98", "COMPARE_GAS_PRICES"],
  ["pleut-il", "WEATHER_CHECK"],
  ["meteo", "WEATHER_CHECK"],
  ["comment est la météo", "WEATHER_CHECK"],
])("la commande « %s » reste une commande", (q, attendu) => expect(action(q)).toBe(attendu));

// Rendez-vous dans un garage du réseau (20/12/2026)
test.each([
  "prends rendez-vous au garage",
  "prends rdv chez moto exemple",
  "prends-moi rendez-vous à mon garage pour une vidange mardi matin",
  "je veux un rendez-vous pour une révision",
  "j'aimerais prendre un rendez-vous",
  "tu peux me prendre rdv demain",
  "puis-je prendre rendez-vous au garage ?",
  "comment prendre rendez-vous au garage ?",
  "je voudrais aller au garage, prends rendez-vous",
  "rendez-vous garage",
  "prends rendez-vous quand tu peux",
  "prends rendez-vous pour ma voiture sans permis",
])("« %s » prépare une demande de rendez-vous", (q) => expect(action(q)).toBe("GARAGE_APPOINTMENT"));

test.each([
  "j'ai rendez-vous demain au garage",
  "j'ai pris rendez-vous au garage",
  "je suis en retard à mon rendez-vous au garage",
  "prends rendez-vous chez le dentiste",
  "prendre rendez-vous pour le contrôle technique",
  "prends rendez-vous pour le permis AM",
  "le point de rendez-vous du cortège",
  "quand prendre rendez-vous pour une révision ?",
  "combien coûte un rendez-vous au garage",
])("« %s » n'ouvre pas de demande de rendez-vous", (q) => expect(action(q)).not.toBe("GARAGE_APPOINTMENT"));

test("un rendez-vous reste une destination quand on demande la route", () => {
  expect(action("emmène-moi à mon rendez-vous à Lyon")).toBe("NAVIGATE_TO");
});

test("annuler : Nexus ne garde aucun rendez-vous, il le dit", () => {
  for (const q of ["annule mon rendez-vous", "annuler rdv", "décale mon rdv au garage", "je veux annuler le rendez-vous"]) {
    expect(nexus(q)).toMatchObject({ action: "APPOINTMENT_INFO", reply: expect.stringMatching(/appelez le garage/i) });
  }
});

test("en roulant : Nexus demande de s'arrêter, il n'ouvre pas de formulaire", () => {
  ctx.window.isRiding = true;
  try {
    expect(nexus("prends rendez-vous au garage")).toMatchObject({ action: "APPOINTMENT_INFO", reply: expect.stringMatching(/arrêtez-vous/i) });
  } finally { ctx.window.isRiding = false; }
});

// Audit du 12/12/2026 : « joint », « test », « positif » donnaient un avertissement drogue (avec une peine
// fausse), « contrôle technique » ouvrait le menu de la police
test.each([
  "Mon joint de culasse est mort",
  "Le test de la batterie est mauvais",
  "Le fil positif de la batterie est coupé",
  "Je passe le contrôle technique demain",
])("« %s » n'est ni la drogue ni la police", (q) => expect(action(q)).toBe("UNKNOWN"));

// Passage de tout le carnet et d'une batterie de phrases dans le filtre (20/12/2026)
test("aucune question du carnet n'est détournée par une commande", () => {
  const faq = require("../sovereign-core/scripts/nexus-faq.json");
  expect(faq.filter((e) => action(e.q) !== "UNKNOWN").map((e) => e.q)).toEqual([]);
});

test.each([
  "mon scooter démarre mal à froid",
  "combien de temps pour recharger la batterie",
  "mes freins couinent sous la pluie",
  "mon moteur cale au feu rouge",
  "mon moteur est très chaud",
  "la santé de ma batterie",
  "mon scooter sent l'essence",
  "freinage sur sol sec",
  "où rencontrer des motards",
  "mon chien peut-il monter sur le scooter",
  "est-ce que je peux aller à 50 km/h",
  "puis-je aller à l'étranger avec mon 50 cc",
  "assurance dès le domicile",
  "quel temps pour charger la batterie",
  "l'itinéraire a changé tout seul",
  "itinéraire pour éviter les côtes",
  "ma pompe à essence est morte",
  "numéro de police d'assurance",
  "on m'a volé mon scooter, faut-il appeler la police",
  "combien d'utilisateurs",
  "dans quels pays êtes-vous",
  "avez-vous une page facebook",
  "publie sur facebook bonjour",
])("« %s » va aux réponses de Nexus, pas à une commande", (q) => expect(action(q)).toBe("UNKNOWN"));

test.each([
  ["aller à Versailles", "Versailles"],
  ["je veux aller à Vers-Pont-du-Gard s'il te plaît", "Vers-Pont-du-Gard"],
  ["emmène-moi à Clermont-Ferrand", "Clermont-Ferrand"],
  ["emmène moi à Lyon", "Lyon"],
  ["emmene moi a Lyon", "Lyon"],
  ["itinéraire pour Aurec", "Aurec"],
  ["itinéraire pour aller à Lyon", "Lyon"],
  ["peux-tu m'emmener à Lyon", "Lyon"],
  ["emmène-moi au 12 rue des Lilas à Aurec stp", "12 rue des Lilas à Aurec"],
  ["itinéraire vers la gare de Lyon sans autoroute", "la gare de Lyon"],
  ["comment aller à Aurec ?", "Aurec"],
  ["aller jusqu'à Bruges", "Bruges"],
  ["aller au Puy-en-Velay", "Puy-en-Velay"],
])("« %s » : destination « %s »", (q, dest) => expect(nexus(q)).toMatchObject({ action: "NAVIGATE_TO", payload: dest }));

test.each(["emmène-moi travailler", "emmène-moi au garage", "je dois aller au garage demain", "aller à droite", "emmène-moi"])("« %s » : demande où, ne cherche pas une adresse au hasard", (q) =>
  expect(nexus(q)).toMatchObject({ action: "ASK_DESTINATION", reply: expect.stringMatching(/aller à/) }));

test.each(["rentre à la maison", "aller à la maison", "emmène-moi chez moi", "maison"])("« %s » : l'adresse n'est pas connue, Nexus le dit", (q) =>
  expect(nexus(q)).toMatchObject({ action: "GO_HOME", reply: expect.stringMatching(/ne connais pas votre adresse/) }));

test("la police se signale dans le menu, le radar social n'est pas un radar", () => {
  expect(action("la police est au rond-point")).toBe("REPORT_POLICE");
  expect(nexus("radar social")).toMatchObject({ action: "SOCIAL_RADAR", reply: expect.stringMatching(/pas encore disponible/) });
});

test("météo : les vrais chiffres, ou la vérité s'il n'y en a pas", () => {
  ctx.window.currentWeather = { temp: 12, rafales: 20, issues: ["Pluie"], at: Date.now() };
  expect(nexus("quelle est la météo").reply).toMatch(/Pluie en cours.*12 °C, rafales 20 km\/h/);
  ctx.window.currentWeather.at = Date.now() - 3600000;
  expect(nexus("quelle est la météo").reply).toMatch(/position GPS/);
  ctx.window.currentPosition = { lat: 45, lng: 4 };
  expect(nexus("quelle est la météo").reply).toMatch(/pas disponible/);
  delete ctx.window.currentWeather;
  delete ctx.window.currentPosition;
});

test("plus rien d'annoncé qui n'existe pas", () => {
  expect(code).not.toMatch(/installations uniques|facebook|télémétrie|balayage social|radar communautaire|3 kilomètres/i);
  expect(nexus("diagnostic moteur").reply).toMatch(/à l'arrêt/);
});

test("toute fonction appelée par une commande existe dans l'appli", () => {
  const dir = path.join(__dirname, "../src/js");
  const appli = fs.readdirSync(dir).filter((f) => f.endsWith(".js") && f !== "nexus-atlas-voice.js")
    .map((f) => fs.readFileSync(path.join(dir, f), "utf8")).join("\n");
  const bloc = code.slice(code.indexOf("executeAction: function"));
  const noms = [...new Set([...bloc.matchAll(/window\.([A-Za-z]+)/g)].map((m) => m[1]))].filter((n) => n !== "location");
  expect(noms.length).toBeGreaterThan(2);
  const absents = noms.filter((n) => !new RegExp(`window\\.${n}\\s*=[^=]|registerAction\\('${n}'|const PUBLIC = \\{[^}]*\\b${n}\\b`).test(appli));
  expect(absents).toEqual([]);
});

test("plus de peine de drogue écrite à la main dans la voix (la fiche Légifrance répond)", () => {
  expect(code).not.toMatch(/DRUGS_WARNING|4500 euros/);
});
