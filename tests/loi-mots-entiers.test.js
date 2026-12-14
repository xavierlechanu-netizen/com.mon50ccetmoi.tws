/**
 * @jest-environment node
 *
 * Base juridique (legal-database.js) et avocat de poche (pocket-lawyer.js), audit du 12/12/2026 : un mot
 * pris dans un autre (« fuite d'huile », « kit chaîne », « plaquettes », « bande cyclable ») donnait une
 * fiche de loi sans rapport, avant les réponses validées de Nexus.
 */
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const JS = path.join(__dirname, "../src/js");
const ctx = { console, registerAction() {}, location: { search: "" },
  document: { getElementById: () => null, addEventListener() {}, querySelector: () => null } };
ctx.window = ctx;
vm.createContext(ctx);
for (const f of ["legal-database.js", "pocket-lawyer.js"]) {
  vm.runInContext(fs.readFileSync(path.join(JS, f), "utf8").replace(/^import .*$/gm, ""), ctx);
}
const fiche = (q) => ctx.LegalDatabase.search(q)[0] || null;

test.each([
  "J'ai une fuite d'huile",
  "Quand changer mon kit chaîne ?",
  "Comment démonter le cache de la bougie ?",
  "Mon scooter est en panne, que faire ?",
  "Quand changer mes plaquettes de frein ?",
  "Mon pot fait de la fumée blanche",
  "Où brancher le câble positif ?",
])("mécanique : « %s » ne donne aucune fiche de loi", (q) => expect(ctx.LegalDatabase.search(q)).toEqual([]));

test.each([
  ["Que risque-t-on avec du cannabis ?", /stupéfiants/],
  ["J'ai fumé un joint, je peux rouler ?", /stupéfiants/],
  ["C'est quoi un délit de fuite ?", /délit de fuite/],
  ["Refus d'obtempérer, je risque quoi ?", /obtempérer/],
  ["Mon scooter est kité, c'est grave ?", /Débridage/],
  ["J'ai acheté un scooter d'occasion avec un vice caché", /Vices cachés/],
  ["Ma plaque d'immatriculation est tombée", /Plaque/],
  ["Mes plaques sont abîmées", /Plaque/],
])("loi : « %s » garde sa fiche", (q, titre) => expect(fiche(q).title).toMatch(titre));

test("drogue au volant : la peine officielle (3 ans, 9 000 €), plus celle qui était fausse", () => {
  expect(fiche("cannabis").content).toMatch(/3 ans de prison et 9 000 € d'amende/);
});

describe("avocat de poche : le recours contre un bannissement seulement s'il s'agit d'un bannissement", () => {
  const reponse = async (q) => String(await ctx.PocketLawyer.processChatQuery(q));
  test.each([
    "Quelle sanction si je roule sans casque ?",
    "Puis-je rouler sur une bande cyclable ?",
    "J'habite en banlieue, où me garer ?",
    "Mon compteur ne marche plus",
  ])("« %s » : pas de recours contre un bannissement", async (q) => {
    expect(await reponse(q)).not.toMatch(/Réexamen des Sanctions/);
  });
  test("« sanction sans casque » donne la fiche du casque", async () => {
    expect(await reponse("Quelle sanction si je roule sans casque ?")).toMatch(/Port du casque/);
  });
  test("« je suis banni » donne le recours", async () => {
    expect(await reponse("Je suis banni, comment faire un recours ?")).toMatch(/Réexamen des Sanctions/);
  });
});
