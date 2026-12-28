/**
 * Parrainage : le lien d'invitation pointe sur le vrai domaine, le bouton est actif et gratuit,
 * et rien ne promet de points tant que le serveur n'en verse pas.
 */
const fs = require("fs");
const path = require("path");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", "src", f), "utf8");

const code = read("js/referral.js")
  .replace(/^import .*$/gm, "")
  .replace(/^export (const|function) /gm, "$1 ")
  .replace(/^registerAction\(.*$/gm, "");
// Même méthode que les autres tests du projet pour charger un module ES sans transpilation
// eslint-disable-next-line no-new-func
const { buildReferralUrl } = new Function(`${code}; return { buildReferralUrl };`)();

test("le lien d'invitation utilise mon50ccetmoi.com", () => {
  expect(buildReferralUrl("XavBike")).toBe("https://mon50ccetmoi.com/?ref=XavBike");
  expect(buildReferralUrl("Xav Bike & Co")).toBe("https://mon50ccetmoi.com/?ref=Xav%20Bike%20%26%20Co");
  expect(read("js/referral.js")).not.toMatch(/mon50ccetmoi\.app/);
});

test("le code du parrain part avec l'inscription, et le serveur seul verse les points", () => {
  expect(read("js/referral.js")).toMatch(/export function getReferralCode/);
  expect(read("js/auth.js")).toContain("creerCompte({ email, username, password, ref: getReferralCode() })");
});

test("le bouton Parrainer est actif et gratuit", () => {
  const dock = read("js/dock.js");
  expect(dock).toMatch(/\{ id: 'referral', icon:/);
  expect(dock).toMatch(/FREE_BUTTONS = new Set\(\[[^\]]*'referral'/);
  expect(dock).toMatch(/FREE_BUTTONS = new Set\(\[[^\]]*'garage'/); // Mon Garage gratuit (28/12/2026)
});

test("plus aucune écriture dans la collection en pause referral_rewards", () => {
  expect(read("js/referral.js")).not.toMatch(/collection\("referral_rewards"\)/);
  expect(read("js/app-features.js")).not.toMatch(/ReferralManager/);
});

test("la page d'accueil charge le parrainage : le lien ?ref= est gardé dès l'arrivée", () => {
  expect(read("index.html")).toMatch(/src="\/js\/referral\.js"/);
});
