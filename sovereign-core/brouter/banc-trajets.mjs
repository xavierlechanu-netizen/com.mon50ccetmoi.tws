// Banc d'essai du profil « 50 cc sécurité » : vrais trajets (villes données avec leur code postal),
// comparés à l'itinéraire IGN de l'appli. Signale les échecs et les détours absurdes.
//   node sovereign-core/brouter/banc-trajets.mjs [--a-deux] [--nuit] [--serveur https://...]
// Sans --serveur : BRouter public (brouter.de), pour les essais seulement, avec un trajet à la fois.
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
const SERVEUR = args.includes("--serveur") ? args[args.indexOf("--serveur") + 1] : "https://brouter.de";
const IGN = "https://data.geopf.fr";
const DETOUR_MAX = 1.5; // au-delà : détour à expliquer avant la mise en service

export const TRAJETS = [
  ["43110 Aurec-sur-Loire", "63000 Clermont-Ferrand", "doit passer par Thiers, pas Ambert"],
  ["15100 Saint-Flour", "15000 Aurillac"],
  ["43000 Le Puy-en-Velay", "15000 Aurillac"],
  ["38000 Grenoble", "73000 Chambéry"],
  ["69001 Lyon", "69400 Villefranche-sur-Saône"],
  ["59000 Lille", "59100 Roubaix"],
  ["44000 Nantes", "49000 Angers"],
  ["43110 Aurec-sur-Loire", "42000 Saint-Étienne"],
  ["43000 Le Puy-en-Velay", "43200 Yssingeaux"],
  ["63000 Clermont-Ferrand", "03200 Vichy"],
  ["42600 Montbrison", "42110 Feurs"],
  ["74000 Annecy", "73000 Chambéry"],
  ["31000 Toulouse", "82000 Montauban"],
  ["33000 Bordeaux", "33500 Libourne"],
  ["35000 Rennes", "35500 Vitré"],
  ["67000 Strasbourg", "67600 Sélestat"],
  ["13001 Marseille", "13100 Aix-en-Provence"],
  ["06000 Nice", "06600 Antibes"],
  ["75001 Paris", "78000 Versailles"],
  ["21000 Dijon", "21200 Beaune"],
];

const BANS = [
  { constraintType: "banned", key: "waytype", operator: "=", value: "autoroute" },
  { constraintType: "banned", key: "nature", operator: "=", value: "type_autoroutier" },
].map((c) => JSON.stringify(c)).join("|");

async function lieu(q) {
  const f = (await (await fetch(`${IGN}/geocodage/search?limit=1&type=municipality&q=${encodeURIComponent(q)}`)).json()).features?.[0];
  if (!f) throw new Error(`lieu introuvable : ${q}`);
  return f.geometry.coordinates;
}

async function ign(a, b) {
  const p = new URLSearchParams({ resource: "bdtopo-pgr", start: a.join(), end: b.join(), profile: "car", optimization: "fastest", geometryFormat: "geojson", constraints: BANS });
  const j = await (await fetch(`${IGN}/navigation/itineraire?${p}`)).json();
  return j.distance ? j.distance / 1000 : null;
}

async function profil() {
  let brf = readFileSync(new URL("./mon50cc-securite.brf", import.meta.url), "utf8");
  if (args.includes("--a-deux")) brf = brf.replace("assign a_deux = false", "assign a_deux = true");
  if (args.includes("--nuit")) brf = brf.replace("assign nuit   = false", "assign nuit   = true");
  if (args.includes("--serveur")) return "mon50cc-securite"; // notre serveur : profil déjà installé
  const r = await fetch(`${SERVEUR}/brouter/profile`, { method: "POST", body: brf });
  const j = await r.json();
  if (j.error) throw new Error(`profil refusé : ${j.error}`);
  return j.profileid;
}

async function brouter(a, b, id) {
  const r = await fetch(`${SERVEUR}/brouter?lonlats=${a.join()}|${b.join()}&profile=${id}&alternativeidx=0&format=geojson`);
  const t = await r.text();
  let f;
  try { f = JSON.parse(t).features[0]; } catch { return { erreur: t.slice(0, 70).trim() }; }
  const p = f.properties;
  const [head, ...rows] = p.messages;
  const iD = head.indexOf("Distance"), iW = head.indexOf("WayTags");
  let total = 0, rapide = 0;
  for (const m of rows) {
    const d = Number(m[iD]) || 0;
    total += d;
    if (/highway=(trunk|primary)/.test(m[iW])) rapide += d;
  }
  return {
    km: Number(p["track-length"]) / 1000,
    montee: Number(p["filtered ascend"]),
    haut: Math.round(Math.max(...f.geometry.coordinates.map((c) => c[2] ?? 0))),
    rapide: total ? Math.round((100 * rapide) / total) : 0,
  };
}

const id = await profil();
console.log(`Profil ${id}${args.includes("--a-deux") ? " · à deux" : ""}${args.includes("--nuit") ? " · nuit" : ""}\n`);
let alertes = 0;
for (const [de, vers, note] of TRAJETS) {
  const a = await lieu(de), b = await lieu(vers);
  const [ki, br] = [await ign(a, b), await brouter(a, b, id)];
  const nom = `${de.replace(/^\d+ /, "")} → ${vers.replace(/^\d+ /, "")}`.padEnd(38);
  if (br.erreur || !ki) {
    alertes++;
    console.log(`✗ ${nom} IGN ${ki ? ki.toFixed(0) + " km" : "échec"} | BRouter : ${br.erreur || "?"}`);
    continue;
  }
  const ratio = br.km / ki;
  const ko = ratio > DETOUR_MAX;
  if (ko) alertes++;
  console.log(`${ko ? "✗" : "✓"} ${nom} IGN ${ki.toFixed(0)} km | 50 cc ${br.km.toFixed(0)} km (×${ratio.toFixed(2)}), montée ${br.montee} m, point haut ${br.haut} m, grandes routes ${br.rapide} %${note ? "  ← " + note : ""}`);
}
console.log(`\n${alertes} trajet(s) à expliquer sur ${TRAJETS.length}`);
process.exitCode = alertes ? 1 : 0;
