/**
 * Refait src/public/data/accidents-50cc.json : endroits avec au moins 3 accidents corporels de
 * cyclomoteur ou voiturette dans un rayon de 100 m, 2021-2025 (base BAAC de l'ONISR, data.gouv.fr,
 * Licence Ouverte). Métropole seulement.
 * Usage : node scripts/build-accidents-zones.js <dossier avec caract-AAAA.csv et vehicules-AAAA.csv>
 */
const fs = require("fs");
const YEARS = [2021, 2022, 2023, 2024, 2025];
const CATV = new Set(["02", "2", "03", "3", "30"]); // cyclomoteur < 50 cm3, voiturette, scooter < 50 cm3
const dir = process.argv[2];

const read = (file) => {
  const [head, ...lines] = fs.readFileSync(file, "utf8").trim().split(/\r?\n/);
  const keys = head.replace(/"/g, "").split(";");
  return lines.map((l) => Object.fromEntries(l.slice(1, -1).split('";"').map((v, i) => [keys[i], v])));
};
const points = [];
for (const y of YEARS) {
  const id = (r) => r.Num_Acc || r.Accident_Id;
  const ids = new Set(read(`${dir}/vehicules-${y}.csv`).filter((r) => CATV.has(String(r.catv).trim())).map(id));
  for (const r of read(`${dir}/caract-${y}.csv`)) {
    if (!ids.has(id(r))) continue;
    const lat = parseFloat(String(r.lat).replace(",", "."));
    const lng = parseFloat(String(r.long).replace(",", "."));
    if (lat > 41 && lat < 51.5 && lng > -5.5 && lng < 10) points.push({ lat, lng });
  }
}

const meters = (a, b) => Math.hypot((a.lat - b.lat) * 111320, (a.lng - b.lng) * 111320 * Math.cos((a.lat * Math.PI) / 180));
const key = (p, i = 0, j = 0) => `${Math.floor(p.lat / 0.002) + i},${Math.floor(p.lng / 0.003) + j}`;
const grid = new Map();
for (const p of points) grid.set(key(p), [...(grid.get(key(p)) || []), p]);
const near = (p) => {
  const out = [];
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const q of grid.get(key(p, i, j)) || []) if (!q.used && meters(p, q) <= 100) out.push(q);
  return out;
};
const zones = [];
for (const [p] of points.map((p) => [p, near(p).length]).sort((a, b) => b[1] - a[1])) {
  if (p.used) continue;
  const group = near(p);
  if (group.length < 3) continue;
  group.forEach((q) => (q.used = true));
  zones.push([+p.lat.toFixed(5), +p.lng.toFixed(5)]);
}
fs.writeFileSync("src/public/data/accidents-50cc.json", JSON.stringify(zones));
console.log(`${points.length} accidents, ${zones.length} zones`);
