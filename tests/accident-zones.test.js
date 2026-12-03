/** @jest-environment node */
const fs = require("fs");
const path = require("path");

// Module ES chargé sans transpileur : on ne garde que la fonction pure
const src = fs.readFileSync(path.join(__dirname, "../src/js/accident-zones.js"), "utf8");
const pure = src.slice(src.indexOf("const ALERT_M"), src.indexOf("let zones"));
const body = pure + src.slice(src.indexOf("/** Message pour la zone"), src.indexOf("function reportedHazards"));
const [next, message] = new Function(`${body.replace(/export /g, "")}; return [nextAccidentZone, accidentMessage];`)();

test("message renforcé seulement pour un danger signalé sur la zone, pas pour un contrôle de police", () => {
  const at = (type, lat = 45) => [{ type, lat, lon: 3 }];
  expect(message([45, 3], at("pothole"))).toMatch(/signalé par des pilotes/);
  expect(message([45, 3], at("Police"))).not.toMatch(/pilotes/);
  expect(message([45, 3], at("pothole", 45.01))).not.toMatch(/pilotes/);
});

test("annonce une fois à l'approche, une seule pour deux zones voisines, se réarme après l'éloignement", () => {
  const zones = [[45.0, 3.0], [45.0005, 3.0]];
  const done = new Set();
  expect(next(zones, 45.01, 3.0, done)).toBeNull();
  expect(next(zones, 45.0, 3.0, done)).toBe(zones[0]);
  expect(next(zones, 45.0005, 3.0, done)).toBeNull();
  expect(next(zones, 45.01, 3.0, done)).toBeNull();
  expect(next(zones, 45.0, 3.0, done)).toBe(zones[0]);
});
