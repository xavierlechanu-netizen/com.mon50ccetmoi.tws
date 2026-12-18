/**
 * @jest-environment jsdom
 */
// L'annonce du compte à rebours coupe la voix de Nexus : le 3114 doit rester à l'écran, avant et après l'envoi.
const fs = require("fs");
const path = require("path");

const lire = (f) => fs.readFileSync(path.join(__dirname, "../src/js", f), "utf8");
const src = lire("app-ui.js");
const code = src.slice(src.indexOf("function sosButton("), src.indexOf("window.executeAngeGardienProtocol = "));
const renderSosScreen = new Function(`${code}; return renderSosScreen;`)();

test("le bouton 3114 s'affiche pendant le décompte et reste après l'envoi", () => {
  document.body.innerHTML = '<div id="fall-screen"><h1>SOS</h1></div>';
  const div = document.getElementById("fall-screen");
  window.showDistressHelp();
  expect(div.querySelectorAll('a[href="tel:3114"]')).toHaveLength(1);
  renderSosScreen(div, { title: "ALERTE", color: "#fff", text: "…", buttons: [] });
  expect(div.querySelectorAll('a[href="tel:3114"]')).toHaveLength(1);
});

test("sans détresse, pas de 3114 ; la commande vocale l'affiche puis dit la réponse", () => {
  document.body.innerHTML = '<div id="fall-screen"></div>';
  const div = document.getElementById("fall-screen");
  renderSosScreen(div, { title: "ALERTE", color: "#fff", text: "…", buttons: [] });
  expect(div.querySelector('a[href="tel:3114"]')).toBeNull();
  expect(lire("oracle-voice.js")).toMatch(/aiResponse\.distress[\s\S]{0,120}showDistressHelp\(\);\s*speak\(aiResponse\.reply\)/);
});

test("alerte annulée : le 3114 reste à l'écran, FERMER le retire", () => {
  document.body.innerHTML = '<div id="fall-screen"><span id="sos-countdown">15s</span></div>';
  window.showDistressHelp();
  window.showDistressHelp();
  expect(document.querySelectorAll('a[href="tel:3114"]')).toHaveLength(1);
  const annuler = src.slice(src.indexOf("window.cancelFallAlert = function"), src.indexOf("window.saveGuardianContacts"));
  new Function("speak", `${code}${annuler.slice(0, annuler.indexOf("\n};") + 3)}`)(() => {});
  window.cancelFallAlert();
  expect(document.querySelectorAll('#fall-screen a[href="tel:3114"]')).toHaveLength(1);
  expect(document.querySelectorAll('#fall-screen a[href="tel:112"]')).toHaveLength(1);
  window.cancelFallAlert();
  expect(document.getElementById("fall-screen")).toBeNull();
});

test("envoi déjà lancé (plus de décompte) : jamais « proches pas prévenus »", () => {
  document.body.innerHTML = '<div id="fall-screen" data-detresse="1">ALERTE EN COURS…</div>';
  const annuler = src.slice(src.indexOf("window.cancelFallAlert = function"), src.indexOf("window.saveGuardianContacts"));
  new Function("speak", `${code}${annuler.slice(0, annuler.indexOf("\n};") + 3)}`)(() => {});
  window.cancelFallAlert();
  expect(document.body.textContent).not.toMatch(/ne sont pas prévenus/);
});

test("pendant l'envoi : pas de FERMER, les SMS partiraient quand même", () => {
  document.body.innerHTML = '<div id="fall-screen"></div>';
  const div = document.getElementById("fall-screen");
  renderSosScreen(div, { title: "ALERTE EN COURS…", color: "#fff", text: "…", buttons: [], sending: true });
  expect(div.querySelector("button")).toBeNull();
  expect(src).toMatch(/"ALERTE EN COURS…"[^\n]*sending: true/);
});
