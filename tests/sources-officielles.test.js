/**
 * @jest-environment node
 *
 * Règle Play Store « déclarations trompeuses » (refus de novembre 2026) : sources officielles liées et appli annoncée
 * comme indépendante.
 */
const fs = require("fs");
const path = require("path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

test("la page Sources donne les liens officiels et dit que l'appli est indépendante", () => {
  const page = read("src/sources.html");
  expect(page).toContain("ne représente aucune entité gouvernementale");
  for (const url of [
    "https://www.legifrance.gouv.fr/",
    "https://www.certificat-air.gouv.fr/",
    "https://transport.data.gouv.fr/",
    "https://vigilance.meteofrance.fr/",
    "https://data.economie.gouv.fr/",
  ]) {
    expect(page).toContain(`href="${url}`);
  }
});

test("la page Sources est accessible depuis l'accueil, la connexion et le profil", () => {
  expect(read("src/index.html")).toContain('href="/sources"');
  for (const f of ["src/login.html", "src/profile.html"]) expect(read(f)).toContain("sources.html");
  expect(read("src/public/sitemap.xml")).toContain("https://mon50ccetmoi.com/sources<");
});

test("chaque fiche Play Store porte l'avertissement et ses sources officielles", () => {
  const fiches = read("docs/PLAYSTORE_DESCRIPTION.md").split(/\n## /).slice(1);
  expect(fiches).toHaveLength(3);
  for (const fiche of fiches) {
    expect(fiche).toMatch(/gouvernementale|government entity|政府机构/);
    expect(fiche).toContain("https://www.legifrance.gouv.fr/");
    expect(fiche).toContain("https://mon50ccetmoi.com/sources.html");
    const longue = fiche.split("```text")[1].split("```")[0];
    expect(longue.length).toBeLessThanOrEqual(4000);
    expect(fiche.match(/\n> (.+)/)[1].trim().length).toBeLessThanOrEqual(80);
  }
});

// Retirée le 11/12/2026 : jamais démarrée en ligne, elle annonçait « Envoi du SOS » sans rien envoyer.
// La détection de chute est celle de l'appli (sos-alert.js).
test("la page radar ne charge plus de fausse détection de chute", () => {
  expect(read("src/radar-danger.html")).not.toMatch(/crash-detection|radar-danger-init/);
  expect(fs.existsSync(path.join(__dirname, "..", "src/js/crash-detection.js"))).toBe(false);
});
