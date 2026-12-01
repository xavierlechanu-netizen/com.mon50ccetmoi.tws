/** Itinéraire et tuiles gardés pour rouler sans réseau : src/js/offline-route.js */
const fs = require("fs");
const path = require("path");

const read = (f) => fs.readFileSync(path.resolve(__dirname, "../src/js", f), "utf8");
const strip = (code) => code.replace(/^import .*$/gm, "").replace(/^export (const|function|async function) /gm, "$1 ");
const { tileOf, tilesForPath, tileUrl, serializeRoute, parseSavedRoute, MAX_AGE_MS } = new Function(
  `${strip(read("map-engine.js"))}\n${strip(read("offline-route.js"))}\n` +
    "return { tileOf, tilesForPath, tileUrl, serializeRoute, parseSavedRoute, MAX_AGE_MS };",
)();

describe("offline-route : itinéraire et tuiles gardés pour rouler sans réseau", () => {
  test("tileOf donne la tuile Web Mercator attendue (Aurec-sur-Loire, zoom 13)", () => {
    // 45,37° N 4,20° E : x = floor((184,2/360)·8192) = 4191
    expect(tileOf(45.37, 4.2, 13)).toEqual({ z: 13, x: 4191, y: 2934 });
  });

  test("tilesForPath couvre le tracé avec une tuile de marge, sans doublon", () => {
    const tiles = tilesForPath([{ lat: 45.37, lng: 4.2 }], { zooms: [13] });
    expect(tiles).toHaveLength(9); // la tuile du point et ses 8 voisines
    expect(new Set(tiles.map((t) => `${t.z}/${t.x}/${t.y}`)).size).toBe(9);
  });

  test("tilesForPath ne laisse pas de trou entre deux points éloignés du tracé", () => {
    // Aurec → Saint-Étienne (~20 km) en deux points seulement : toutes les tuiles traversées au zoom 15
    const tiles = tilesForPath([{ lat: 45.37, lng: 4.2 }, { lat: 45.44, lng: 4.39 }], { zooms: [15] });
    const a = tileOf(45.37, 4.2, 15);
    const b = tileOf(45.44, 4.39, 15);
    const xs = new Set(tiles.map((t) => t.x));
    for (let x = a.x; x <= b.x; x++) expect(xs.has(x)).toBe(true);
  });

  test("tilesForPath abandonne les zooms fins au-delà du plafond", () => {
    const path = [{ lat: 45.37, lng: 4.2 }, { lat: 48.85, lng: 2.35 }]; // ~ 450 km
    const tiles = tilesForPath(path, { zooms: [13, 14, 15, 16], max: 2500 });
    expect(tiles.length).toBeLessThanOrEqual(2500);
    expect(tiles.some((t) => t.z === 13)).toBe(true);
    expect(tiles.some((t) => t.z === 16)).toBe(false);
  });

  test("tileUrl remplit l'URL du Plan IGN", () => {
    const url = tileUrl({ z: 13, x: 4191, y: 2934 });
    expect(url).toContain("https://data.geopf.fr/wmts?");
    expect(url).toContain("TILEMATRIX=13&TILEROW=2934&TILECOL=4191");
  });

  test("l'itinéraire gardé se relit, puis expire après 12 h", () => {
    const route = { path: [{ lat: 45.37, lng: 4.2 }], leg: { distanceMeters: 1000, steps: [] } };
    const text = serializeRoute(route, { lat: 45.44, lng: 4.39 }, 1000);
    expect(parseSavedRoute(text, 2000)).toMatchObject({ destination: { lat: 45.44, lng: 4.39 }, leg: route.leg });
    expect(parseSavedRoute(text, 1000 + MAX_AGE_MS + 1)).toBeNull();
    expect(parseSavedRoute("pas du json")).toBeNull();
    expect(parseSavedRoute(null)).toBeNull();
  });
});
