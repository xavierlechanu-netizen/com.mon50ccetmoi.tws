// Banc : km par classe de route (trace_attributes) sur 9 trajets, auto contre motor_scooter. motor_scooter doit donner 0 km de motorway et de trunk.
// Prérequis : tunnel SSH vers les conteneurs valhalla-be, -lu, -ch (adresses par docker inspect) sur les ports ci-dessous.
const P = { be: 18101, lu: 18102, ch: 18103 };
const trajets = [
  ["ch", 46.2044, 6.1432, 46.948, 7.4474, "Genève-Berne"], ["ch", 47.3769, 8.5417, 46.948, 7.4474, "Zurich-Berne"],
  ["ch", 47.5596, 7.5886, 47.3769, 8.5417, "Bâle-Zurich"], ["ch", 46.0207, 7.7491, 46.2044, 6.1432, "Zermatt-Genève"],
  ["lu", 49.6116, 6.1319, 49.5011, 5.9806, "Luxembourg-Esch"], ["lu", 49.6116, 6.1319, 49.7585, 6.1, "Luxembourg-nord"],
  ["be", 50.8467, 4.3525, 51.2194, 4.4025, "Bruxelles-Anvers"], ["be", 50.8467, 4.3525, 50.6326, 5.5797, "Bruxelles-Liège"],
  ["be", 51.0543, 3.7174, 50.4108, 4.4446, "Gand-Charleroi"],
];
const post = async (port, path, body) => (await fetch(`http://127.0.0.1:${port}/${path}`, { method: "POST", body: JSON.stringify(body) })).json();
(async () => {
  for (const [p, a, b, c, d, nom] of trajets) for (const costing of ["auto", "motor_scooter"]) {
    const r = await post(P[p], "route", { locations: [{ lat: a, lon: b }, { lat: c, lon: d }], costing });
    if (!r.trip) { console.log(nom, costing, "ERREUR", JSON.stringify(r).slice(0, 80)); continue; }
    const t = await post(P[p], "trace_attributes", { shape_match: "edge_walk", encoded_polyline: r.trip.legs[0].shape, costing, filters: { attributes: ["edge.road_class", "edge.length"], action: "include" } });
    const km = {};
    for (const e of t.edges || []) km[e.road_class] = (km[e.road_class] || 0) + e.length;
    console.log(nom.padEnd(16), costing.padEnd(14), r.trip.summary.length.toFixed(0).padStart(4), "km", Object.entries(km).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(" | "));
  }
})();
