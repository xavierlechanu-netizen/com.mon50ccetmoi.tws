/**
 * @jest-environment node
 *
 * Les pages légales disent ce que fait vraiment le service (vérification du 24/11/2026) :
 * hébergé chez OVHcloud, pas de blocage par adresse IP ou MAC, recours gratuit par une personne.
 */
const fs = require("fs");
const path = require("path");

const PAGES = ["cgv", "terms", "privacy", "mentions-legales", "cookies", "moderation", "banned", "charte-garages"];
const read = (p) => fs.readFileSync(path.join(__dirname, "../src", `${p}.html`), "utf8");

describe("Pages légales fidèles au service réel", () => {
  test.each(PAGES)("%s : plus de promesse fausse", (p) => {
    const html = read(p);
    expect(html).not.toMatch(/GitHub Pages/);
    expect(html).not.toMatch(/adresses? (IP )?(et )?MAC/i);
    expect(html).not.toMatch(/en utilisant (ses|vos) points mon50cc/);
    expect(html).not.toMatch(/sans intervention humaine/);
    expect(html).not.toMatch(/Sentinel Care|CCPA|PIPL|Indonésie|marque déposée/i);
    // Parrainage : personne n'est puni pour les actes d'un autre (clause abusive, C. conso. L. 212-1)
    expect(html).not.toMatch(/Responsabilité Solidaire|5e avertissement/i);
  });

  test("l'hébergeur indiqué dans les CGU et les mentions légales est OVHcloud", () => {
    expect(read("terms")).toMatch(/Hébergeur :<\/strong> OVH SAS/);
    expect(read("mentions-legales")).toMatch(/Hébergeur du site et de l'application/);
  });

  test("ORIAS en attente : aucun contrat d'assurance proposé, RC Pro pas encore annoncée comme acquise", () => {
    const m = read("mentions-legales");
    expect(m).toMatch(/ne présente, ne propose et ne conclut aucun contrat d'assurance/);
    expect(m).not.toMatch(/l'activité est couverte par une assurance/);
  });

  test("le recours contre une sanction est gratuit", () => {
    for (const p of ["cgv", "terms", "moderation"]) expect(read(p)).toMatch(/gratuitement/);
  });

  // Audit du 12/12/2026 : Nexus Atlas répond depuis le 19/11/2026 (Mistral 7B sur notre serveur) et garde
  // un carnet de questions ; les trois pages le disaient « à l'arrêt »
  test("Nexus Atlas n'est plus annoncé à l'arrêt, et son carnet est décrit", () => {
    for (const p of ["cgv", "terms", "privacy"]) expect(read(p)).not.toMatch(/Nexus Atlas[^<.]*à l'arrêt/);
    expect(read("privacy")).toMatch(/carnet de Nexus, sans lien avec votre compte/);
  });

  // 20/12/2026 : les deux pages renvoyaient les garages à l'article du compte GOLD
  test.each(["charte-garages", "garage-dashboard"])("%s renvoie à l'article des CGV qui parle du droit d'entrée garage", (p) => {
    const numero = read(p).match(/article (5 \w+)/)[1];
    const article = read("cgv").split("<h2>").find((a) => a.startsWith(`${numero}. `));
    expect(article).toMatch(/Droit d'entrée Garage Partenaire/);
  });

  // 21/12/2026 : les rues et numéros de BE, LU et CH viennent des registres officiels : leurs sources sont citées (BOSA CC BY 4.0, ACT CC0, swisstopo)
  test.each(["mentions-legales", "privacy"])("%s cite les registres d'adresses officiels", (p) => {
    const html = read(p);
    expect(html).toMatch(/BeSt Address/);
    expect(html).toMatch(/CC BY 4\.0/);
    expect(html).toMatch(/Administration du cadastre et de la topographie/);
    expect(html).toMatch(/© swisstopo/);
  });

  // 22/12/2026 : gares. Conditions de data.sbb.ch lues (4.1) : l'adresse data.sbb.ch doit être citée
  test.each(["mentions-legales", "privacy"])("%s cite les sources des gares", (p) => {
    const html = read(p);
    expect(html).toMatch(/Infrabel/);
    expect(html).toMatch(/Administration des transports publics/);
    expect(html).toMatch(/data\.sbb\.ch/);
  });

  test("la légende du fond de carte hors de France cite swisstopo", () => {
    expect(fs.readFileSync(path.join(__dirname, "../src/js/gmaps-compat.js"), "utf8")).toMatch(/© swisstopo/);
  });
});
