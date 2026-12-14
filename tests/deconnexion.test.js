/**
 * @jest-environment node
 *
 * Déconnexion (audit du 12/12/2026) : le bouton de l'écran « Sécurité & RGPD » appelait une 2e
 * fonction window.logout (app-ui.js, chargée après auth.js) qui laissait la session du serveur et le
 * jeton SOS sur le téléphone : l'appli rouverte, le compte était toujours connecté.
 */
const fs = require("fs");
const path = require("path");

const SRC = path.join(__dirname, "../src/js");
const src = (f) => fs.readFileSync(path.join(SRC, f), "utf8");

test("une seule fonction window.logout, celle de auth.js", () => {
  const fichiers = fs.readdirSync(SRC).filter((f) => f.endsWith(".js") && /window\.logout\s*=/.test(src(f)));
  expect(fichiers).toEqual(["auth.js"]);
});

test("les deux boutons Déconnexion (appli et profil) font la déconnexion complète", () => {
  expect(src("auth.js")).toMatch(/window\.logout = async function \(\) \{\s*await deconnecterCeTelephone\(\);/);
  expect(src("inline-profile-2.js")).toMatch(/deconnecterCeTelephone\(\)\.then/);
});

test("déconnexion complète : sessions, jeton SOS et profil gardé (localStorage et IndexedDB)", () => {
  const fn = src("comptes.js").split("export async function deconnecterCeTelephone")[1];
  expect(fn).toMatch(/await comptes\.seDeconnecter\(\)/);
  expect(fn).toMatch(/localStorage\.removeItem\('session'\)/);
  expect(fn).toMatch(/await localforage\.removeItem\('session'\)/);
});
