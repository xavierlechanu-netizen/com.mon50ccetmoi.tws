/**
 * @jest-environment node
 *
 * Arrêtés préfectoraux des fêtes 2026-2027 : essence en bidon et pétards, département par département.
 * Règle absolue : jamais « autorisé », jamais un département pour un autre.
 */
const fs = require("fs");
const path = require("path");
const lire = (f) => fs.readFileSync(path.join(__dirname, "../src/js", f), "utf8").replace(/^export /gm, "");
const { reponseArretes, ARRETES, DEPARTEMENTS } = new Function(`${lire("arretes-fetes.js")}; return { reponseArretes, ARRETES, DEPARTEMENTS };`)();
const { createNexusBrainLocal } = new Function(`${lire("nexus-brain-local.js")}; return { createNexusBrainLocal };`)();

const LE_28 = new Date("2026-12-28T12:00:00+01:00");
const nexus = (q) => reponseArretes(q, LE_28);

test.each([
  ["Puis-je prendre de l'essence en bidon en Haute-Loire ?", "Haute-Loire (43)"],
  ["essence dans un jerrican dans la Loire", "Loire (42)"],
  ["bidon d'essence Loire-Atlantique", "Loire-Atlantique (44)"],
  ["carburant en jerrycan dans le 68", "Haut-Rhin (68)"],
  ["pétards interdits dans le Nord ?", "Nord (59)"],
  ["feu d'artifice en Seine-Maritime", "Seine-Maritime (76)"],
  ["les pétards c'est interdit en Martinique ?", "Martinique (972)"],
  ["bidon d'essence dans l'Eure-et-Loir", "Eure-et-Loir (28)"],
  ["bidon d'essence dans l'Eure", "Eure (27)"],
  ["pétards Lot-et-Garonne", "Lot-et-Garonne (47)"],
  ["pétards en Corse du Sud", "Corse-du-Sud (2A)"],
  ["un lot de pétards dans l'Aube", "Aube (10)"],
  ["pétards dans le Cher", "Cher (18)"],
  ["pétards le 31 décembre dans la Sarthe", "Sarthe (72)"],
])("« %s » parle du bon département", (q, debut) => expect(nexus(q)).toMatch(new RegExp(`^${debut.replace(/[()]/g, "\\$&")}`)));

test("répond sur l'essence seule, ou sur les pétards seuls", () => {
  expect(nexus("bidon d'essence en Haute-Loire")).toMatch(/Essence en bidon/);
  expect(nexus("bidon d'essence en Haute-Loire")).not.toMatch(/Pétards/);
  expect(nexus("pétards en Haute-Loire")).not.toMatch(/Essence/);
});

test("sans département, le demande ; sans arrêté vérifié, ne dit jamais que c'est autorisé", () => {
  expect(nexus("puis-je acheter de l'essence en bidon ?")).toMatch(/département/);
  expect(nexus("pétards le 31 décembre")).toMatch(/département/);
  // Une ville ou une région qui porte le nom d'un département n'est pas ce département
  for (const lieu of ["à Aurec-sur-Loire", "en Pays de la Loire", "en Centre-Val de Loire", "à Vienne", "au nord de Lyon"]) {
    expect(nexus(`bidon d'essence ${lieu}`)).toMatch(/^Les règles changent/);
  }
  expect(nexus("bidon d'essence à Aurec-sur-Loire en Haute-Loire")).toMatch(/^Haute-Loire \(43\)/);
  expect(nexus("bidon d'essence dans la Loire")).toMatch(/ne veut pas dire que c'est autorisé/);
  // Hautes-Alpes : seuls les pétards sont vérifiés
  expect(nexus("bidon d'essence Hautes-Alpes")).toMatch(/ne veut pas dire que c'est autorisé/);
});

test.each(["où est l'essence la moins chère", "comment faire le mélange essence et huile dans un bidon", "quelle huile en bidon", "aller en Haute-Loire"])(
  "« %s » reste traité comme avant", (q) => expect(nexus(q)).toBeNull());

test("se tait une fois les arrêtés terminés", () => {
  expect(reponseArretes("bidon d'essence en Haute-Loire", new Date("2027-01-05T00:00:00+01:00"))).toBeNull();
});

test("chaque arrêté a un département connu et une source", () => {
  for (const [code, a] of Object.entries(ARRETES)) {
    expect(DEPARTEMENTS[code]).toBeTruthy();
    expect(a.source).toBeTruthy();
    expect(a.essence || a.petards).toBeTruthy();
  }
  expect(Object.keys(DEPARTEMENTS)).toHaveLength(101);
});

test("dans le cerveau : après les urgences, avant les commandes et sans le serveur", async () => {
  const localEngine = { processQuery: jest.fn(() => ({ action: "COMPARE_GAS_PRICES", reply: "Je cherche les prix." })), executeAction: jest.fn() };
  const askServer = jest.fn();
  const brain = createNexusBrainLocal({ localEngine, loadLegal: async () => null, askServer, arretes: nexus });
  expect(await brain.ask("où acheter de l'essence en bidon en Haute-Loire")).toMatchObject({ action: "CHAT", source: "arrete", reply: expect.stringMatching(/^Haute-Loire/) });
  expect(await brain.ask("un pétard m'a blessé en Haute-Loire")).toMatchObject({ action: "SOS" });
  expect(localEngine.executeAction).not.toHaveBeenCalled();
  expect(askServer).not.toHaveBeenCalled();
});
