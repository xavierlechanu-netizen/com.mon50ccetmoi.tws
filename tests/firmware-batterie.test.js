/**
 * La tension batterie n'est pas encore mesurée : une preuve signée ne doit pas en inventer une.
 * main.c ne se compile pas sur PC : on lit le source.
 */
const fs = require("fs");
const path = require("path");

const main = fs.readFileSync(path.join(__dirname, "..", "hardware", "firmware", "main", "main.c"), "utf8");

test("tant qu'il n'y a pas de lecture ADC, la tension vaut 0 (inconnue)", () => {
  expect(main).toMatch(/static uint16_t read_battery_mv\(void\)\s*\{[^}]*return 0;/);
});

test("« inconnue » ne passe pas pour une batterie faible (l'accident serait signé trop tôt)", () => {
  expect(main).toMatch(/vbat > 0 && vbat < BATTERY_LOW_MV/);
});
