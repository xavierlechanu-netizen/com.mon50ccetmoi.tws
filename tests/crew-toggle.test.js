/**
 * @jest-environment jsdom
 *
 * Bouton gratuit Seul / À deux (src/js/vehicle-config.js) à côté de « Où allez-vous ? » :
 * « Mon Véhicule » est réservé au GOLD, ce réglage de sécurité ne doit pas l'être.
 */
const fs = require("fs");
const path = require("path");

function load() {
  const src = fs.readFileSync(path.resolve(__dirname, "../src/js/vehicle-config.js"), "utf8").replace(/^import .*$/gm, "");
  const saved = [];
  // eslint-disable-next-line no-new-func
  new Function("registerAction", "secureSetItem", "secureGetItem", "critAirDetails", "critAirBadge", "NON_CONCERNE", "db", "auth", "CONFIG", src)(
    () => {}, (k, v) => saved.push([k, JSON.parse(JSON.stringify(v))]), () => null, () => ({}), () => ({}), "non concerné", {}, {}, {},
  );
  return saved;
}

beforeEach(() => {
  document.body.innerHTML = '<button id="btn-crew-toggle"><i class="fa-solid fa-user"></i></button>';
  window.speak = jest.fn();
  window.alert = jest.fn();
});

test("un toucher passe à deux (gardé), un second revient seul", () => {
  window.session = { motor: "2t" };
  const saved = load();
  const btn = document.getElementById("btn-crew-toggle");
  expect(btn.getAttribute("aria-pressed")).toBe("false");

  window.toggleCrewMode();
  expect(window.session.crewMode).toBe("duo");
  expect(btn.getAttribute("aria-pressed")).toBe("true");
  expect(btn.querySelector("i").className).toContain("fa-user-group");
  expect(saved.at(-1)).toEqual(["session", { motor: "2t", crewMode: "duo" }]);
  expect(window.speak).toHaveBeenCalledWith(expect.stringContaining("évitera encore plus les côtes"));

  window.toggleCrewMode();
  expect(window.session.crewMode).toBe("solo");
  expect(btn.getAttribute("aria-pressed")).toBe("false");
});

test("caché en voiture sans permis, vélo et trottinette (un passager n'y change rien au trajet)", () => {
  for (const motor of ["vsp", "velo", "trottinette"]) {
    window.session = { motor };
    load();
    expect(document.getElementById("btn-crew-toggle").hidden).toBe(true);
  }
  window.session = { motor: "moto" };
  load();
  expect(document.getElementById("btn-crew-toggle").hidden).toBe(false);
});

test("à la réouverture de « Mon Véhicule », le type enregistré est réaffiché", () => {
  for (const motor of ["4t", "vsp"]) {
    document.body.innerHTML = '<select id="scooter-motor"><option value="2t"></option><option value="4t"></option><option value="vsp"></option></select>';
    window.session = { motor };
    load();
    window.restoreCritAir();
    expect(document.getElementById("scooter-motor").value).toBe(motor);
  }
});
