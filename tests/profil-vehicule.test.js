/**
 * @jest-environment jsdom
 *
 * Profil : marque et modèle enregistrés sur notre serveur (src/js/profile.js).
 */
const fs = require("fs");
const path = require("path");

const src = fs.readFileSync(path.resolve(__dirname, "../src/js/profile.js"), "utf8").replace(/^import .*$/gm, "");
const flush = () => new Promise((r) => setTimeout(r, 0));

function load(sovereignProfile) {
  document.body.innerHTML = `
    <div id="profile-name"></div><img id="profile-avatar">
    <div id="current-vehicle-label"></div>
    <select id="profile-brand"><option value=""></option><option value="Jordon">Jordon</option></select>
    <input id="profile-model"><button id="profile-vehicle-save"></button><div id="profile-vehicle-status"></div>`;
  // eslint-disable-next-line no-new-func
  new Function("sovereignProfile", "onAuthChange", "initialsAvatar", "pointsSouverains", src)(
    sovereignProfile, () => {}, () => "", null,
  );
  document.dispatchEvent(new Event("DOMContentLoaded"));
  document.getElementById("profile-brand").value = "Jordon";
  document.getElementById("profile-model").value = " Jog ";
  document.getElementById("profile-vehicle-save").click();
}

const status = () => document.getElementById("profile-vehicle-status").textContent;

test("envoie marque et modèle au serveur et affiche le véhicule confirmé", async () => {
  const api = jest.fn().mockResolvedValue({ brand: "Jordon", model: "Jog" });
  load(api);
  await flush();
  expect(api).toHaveBeenCalledWith({ brand: "Jordon", model: "Jog" });
  expect(document.getElementById("current-vehicle-label").textContent).toBe("Jordon Jog");
  expect(status()).toContain("enregistré.");
});

test("serveur muet : jamais annoncé comme enregistré", async () => {
  load(jest.fn().mockResolvedValue(null));
  await flush();
  expect(status()).toContain("Non enregistré");
});

test("recharge communautaire en pause : bouton désactivé, rien n'est écrit dans Firestore", () => {
  const html = fs.readFileSync(path.resolve(__dirname, "../src/profile.html"), "utf8");
  const section = html.slice(html.indexOf("RECHARGE COMMUNAUTAIRE"), html.indexOf("SÉCURITÉ & DONNÉES"));
  expect(section).toMatch(/disabled>Bientôt disponible</);
  expect(section).not.toContain("<input");
  expect(src).not.toMatch(/window[.]db|[.]collection[(]/);
});
