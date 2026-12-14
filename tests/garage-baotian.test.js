/**
 * @jest-environment jsdom
 *
 * Garage BAOTIAN FRANCE : mise en avant gratuite (accord écrit du 14/12/2026), sans le badge des garages
 * payants, texte seul dans la fenêtre, et un seul interrupteur pour le retirer.
 */
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const code = fs.readFileSync(path.resolve(__dirname, "../src/js/garage-baotian.js"), "utf8").replace(/export\s+/g, "")
  + "\n;({ GARAGE_BAOTIAN, buildGarageBaotianPopup, initGarageBaotian })";
const M = vm.runInNewContext(code, { document, Object, console });

function fakeLeaflet() {
  const markers = [];
  const L = {
    divIcon: (o) => o,
    marker: (latlng, opts) => {
      const m = { latlng, opts, addTo: () => m, bindPopup: (node) => { m.popup = node; return m; } };
      markers.push(m);
      return m;
    },
  };
  return { L, markers };
}

test("un marqueur à Anglet : nom, adresse, téléphone, jamais présenté comme garage certifié", () => {
  const { L, markers } = fakeLeaflet();
  expect(M.initGarageBaotian({ map: {}, L })).toBe(true);
  expect(markers[0].latlng).toEqual([43.523736, -1.503147]);
  const popup = markers[0].popup;
  expect(popup.textContent).toContain("BAOTIAN FRANCE");
  expect(popup.textContent).toContain("3 allée Louis de Foix, 64600 Anglet");
  expect(popup.querySelector('a[href="tel:0559150704"]')).not.toBeNull();
  expect(popup.textContent).not.toMatch(/certifi|partenaire/i);
});

test("retiré (ENABLED false) : aucun marqueur", () => {
  const { L, markers } = fakeLeaflet();
  expect(M.initGarageBaotian({ map: {}, L, g: { ...M.GARAGE_BAOTIAN, ENABLED: false } })).toBe(false);
  expect(markers).toHaveLength(0);
});

test("la fenêtre reste du texte seul", () => {
  const popup = M.buildGarageBaotianPopup({ ...M.GARAGE_BAOTIAN, NAME: "<img src=x onerror=alert(1)>" });
  expect(popup.querySelector("img")).toBeNull();
});
