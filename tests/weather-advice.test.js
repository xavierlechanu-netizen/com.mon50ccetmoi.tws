/**
 * @jest-environment node
 *
 * Conseil météo de l'Assistant Trajet : src/js/weather-advice.js
 * Données : libellés du serveur Météo-France AROME PI (sovereign-core/server/meteo-arome-pi.js).
 */
const fs = require("fs");
const path = require("path");

// Le module est en ESM (navigateur) : on retire les "export" pour l'évaluer ici, comme les autres tests.
function loadModule() {
  const src = fs.readFileSync(path.resolve(__dirname, "../src/js/weather-advice.js"), "utf8")
    .replace(/^export (const|function) /gm, "$1 ");
  // eslint-disable-next-line no-new-func
  return new Function(`${src}\nreturn { describeWeather, weatherIsStale, WEATHER_MAX_AGE_MS };`)();
}

const { describeWeather, weatherIsStale, WEATHER_MAX_AGE_MS } = loadModule();
const NOON = 12;

const meteo = (issues, temp = 12, rafales = 10) => ({ temp, rafales, issues });

describe("Assistant Trajet : conseil tiré de la vraie météo", () => {
  test("pluie ou bruine → alerte pluie, jamais « route sèche »", () => {
    for (const issue of ["Pluie", "Bruine"]) {
      const a = describeWeather(meteo([issue]), NOON);
      expect(a.type).toBe("rain");
      expect(a.message).not.toMatch(/sèche|idéale/i);
    }
  });

  test("rien à signaler → aucun message de pluie inventé, et pas de soleil (pas de donnée de nuages)", () => {
    const a = describeWeather(meteo([]), NOON);
    expect(a.type).toBe("clear");
    expect(a.message).not.toMatch(/pluie dans|min\b/i);
    expect(a.icon).not.toBe("fa-sun");
  });

  test("orage, neige/grêle/verglas et visibilité réduite sont prioritaires", () => {
    expect(describeWeather(meteo(["Pluie", "Orage"]), NOON).type).toBe("storm");
    for (const issue of ["Neige", "Pluie verglaçante", "Bruine verglaçante", "Grêle", "Pluie et neige",
      "Granules de glace", "Précipitations avec glace", "Risque de verglas (sol gelé)"]) {
      expect(describeWeather(meteo(["Pluie", issue]), NOON).type).toBe("ice");
    }
    expect(describeWeather(meteo(["Visibilité réduite (moins de 1 km)"]), NOON).type).toBe("fog");
  });

  test("rafales, froid, puis nuit", () => {
    const vent = describeWeather(meteo(["Rafales à 62 km/h"], 15, 62), NOON);
    expect(vent).toMatchObject({ type: "wind", message: "Rafales à 62 km/h. Prudence sur deux-roues." });
    expect(describeWeather(meteo([], 1), NOON).message).toContain("1 °C");
    expect(describeWeather(meteo([], null), NOON).type).toBe("clear"); // température inconnue : pas de « froid »
    expect(describeWeather(meteo([], 14), 22).type).toBe("night");
    expect(describeWeather(meteo([], 14), 5).type).toBe("night");
  });

  test("la météo est redemandée après 15 minutes, ou si elle n'existe pas", () => {
    const now = Date.UTC(2026, 10, 7, 12, 0, 0);
    expect(weatherIsStale(null, now)).toBe(true);
    expect(weatherIsStale({ temp: 10, at: now - 60 * 1000 }, now)).toBe(false);
    expect(weatherIsStale({ temp: 10, at: now - WEATHER_MAX_AGE_MS - 1 }, now)).toBe(true);
  });
});
