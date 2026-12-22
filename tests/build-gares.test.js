/**
 * @jest-environment node
 *
 * Fabrication de la liste des gares : scripts/build-gares-geojson.js
 */
const { garesBelges, garesSuisses, garesLuxembourg } = require("../scripts/build-gares-geojson");

test("Belgique : gares et points d'arrêt seulement, nom français puis néerlandais", () => {
  const p = (class_fr, fr, nl) => ({ class_fr, commerciallongnamefrench: fr, commerciallongnamedutch: nl, geo_point_2d: { lat: 50.936537, lon: 4.049055 } });
  expect(garesBelges([p("Gare", "Alost-Est", "Aalst-Oost"), p("Point d'arrêt", "Aalter", "Aalter"), p("Bifurcation", "X", "X"), p("Point d'arrêt de service", "Y", "Y")]))
    .toEqual([["be", "Alost-Est", "Aalst-Oost", "", 50.93654, 4.04906], ["be", "Aalter", "", "", 50.93654, 4.04906]]);
});

test("Suisse : arrêts ferroviaires suisses en service", () => {
  const g = (o) => ({ designationofficial: "Reichenburg", meansoftransport: "TRAIN", isocountrycode: "CH", stoppoint: "true", validto: "9999-12-31", municipalityname: "Reichenburg", geopos: { lat: 47.1727, lon: 8.9823 }, ...o });
  const r = garesSuisses([g({}), g({ validto: "2020-01-01" }), g({ isocountrycode: "DE" }), g({ meansoftransport: "BUS" }), g({ stoppoint: "false" })], "2026-12-22");
  expect(r).toEqual([["ch", "Reichenburg", "", "Reichenburg", 47.1727, 8.9823]]);
});

test("Luxembourg : arrêts desservis par un train, au Luxembourg, sans doublon", async () => {
  const stops = [
    { stop_id: "1", stop_name: "Luxembourg, Gare Centrale", stop_lat: "49.6", stop_lon: "6.134" },
    { stop_id: "2", stop_name: "Luxembourg, Gare Centrale", stop_lat: "49.6001", stop_lon: "6.134" },
    { stop_id: "3", stop_name: "Trier, Hauptbahnhof", stop_lat: "49.756", stop_lon: "6.652" },
    { stop_id: "4", stop_name: "Arrêt de bus", stop_lat: "49.6", stop_lon: "6.1" },
  ];
  const r = await garesLuxembourg({
    routes: [{ route_id: "train", route_type: "2" }, { route_id: "bus", route_type: "3" }],
    trips: [{ trip_id: "t1", route_id: "train" }, { trip_id: "b1", route_id: "bus" }],
    stopTimes: [{ trip_id: "t1", stop_id: "1" }, { trip_id: "t1", stop_id: "2" }, { trip_id: "t1", stop_id: "3" }, { trip_id: "b1", stop_id: "4" }],
    stops,
  });
  expect(r).toEqual([["lu", "Luxembourg, Gare Centrale", "", "", 49.6, 6.134]]);
});
