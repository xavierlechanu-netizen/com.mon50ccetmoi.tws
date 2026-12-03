/** @jest-environment node */
const fs = require("fs");
const path = require("path");

// Module ES chargé sans transpileur : on ne garde que la fonction pure
const src = fs.readFileSync(path.join(__dirname, "../src/js/accident-zones.js"), "utf8");
const pure = src.slice(src.indexOf("const ALERT_M"), src.indexOf("let zones"));
const next = new Function(`${pure.replace(/export /g, "")}; return nextAccidentZone;`)();

test("annonce une fois à l'approche, une seule pour deux zones voisines, se réarme après l'éloignement", () => {
  const zones = [[45.0, 3.0], [45.0005, 3.0]];
  const done = new Set();
  expect(next(zones, 45.01, 3.0, done)).toBeNull();
  expect(next(zones, 45.0, 3.0, done)).toBe(zones[0]);
  expect(next(zones, 45.0005, 3.0, done)).toBeNull();
  expect(next(zones, 45.01, 3.0, done)).toBeNull();
  expect(next(zones, 45.0, 3.0, done)).toBe(zones[0]);
});
