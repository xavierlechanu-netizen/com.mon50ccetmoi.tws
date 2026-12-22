/**
 * Fabrique src/public/data/gares.json (gares de Belgique, du Luxembourg et de Suisse) à partir des sources officielles
 * (lues le 21/12/2026) :
 *   - Belgique : Infrabel, « Operationele punten van het Infrabel netwerk » (CC0), export JSON
 *       https://opendata.infrabel.be/api/explore/v2.1/catalog/datasets/operationele-punten-van-het-netwerk/exports/json
 *   - Belgique, arrêts desservis : « Maandelijkse stiptheid per stopplaats » (CC0), réponse groupée par arrêt depuis le 1er janvier
 *       https://opendata.infrabel.be/api/explore/v2.1/catalog/datasets/maandelijkse-stiptheid-per-stopplaats/records
 *       ?where=datum>="2026-01"&group_by=ptcar_no&limit=1000
 *   - Suisse : liste Didok publiée par les CFF (conditions « BY » d'opendata.swiss), export JSON
 *       https://data.sbb.ch/api/explore/v2.1/catalog/datasets/dienststellen-gemass-opentransportdataswiss/exports/json
 *       ?where=meansoftransport like "TRAIN" and isocountrycode="CH"
 *   - Luxembourg : Administration des transports, horaires et arrêts GTFS (CC BY), zip à décompresser
 *       https://data.public.lu/fr/datasets/horaires-et-arrets-des-transport-publics-gtfs/
 *
 * L'appli lit ce fichier hébergé chez nous : la saisie ne part chez aucun tiers.
 * Format : [[pays, nom, autre nom, commune, latitude, longitude], …]
 *
 * Usage (à relancer quand les sources changent) :
 *   node scripts/build-gares-geojson.js <infrabel.json> <arrets.json> <didok.json> <dossier GTFS décompressé>
 */
"use strict";

const fs = require("fs");
const path = require("path");
const { lireCsv } = require("../sovereign-core/server/adresses");

// Même rectangle que les adresses du Luxembourg : écarte les arrêts allemands, français et belges des lignes de train
const BOITE_LU = { lat: [49.4, 50.2], lng: [5.7, 6.6] };

const t = (v) => String(v ?? "").trim();
const arrondi = (n) => Math.round(Number(n) * 1e5) / 1e5; // environ 1 m

function ligne(pays, nom, autre, commune, lat, lng) {
  if (!nom || !Number.isFinite(Number(lat)) || !Number.isFinite(Number(lng))) return null;
  return [pays, nom, autre !== nom ? autre : "", commune, arrondi(lat), arrondi(lng)];
}

// Voies de service qu'Infrabel classe « Gare » et que la ponctualité compte parfois (« Liers-Faisceau », « Luchtbal-Wijkbundel »)
const VOIE_DE_SERVICE = /faisceau|bundel|wijkspo|marchandises|afwisseling|-relais|-garage|groupe|terminal|josaphat|W\.H\./i;

// `desservis` : ptcar_no des arrêts où des trains de voyageurs passent (jeu de ponctualité par arrêt d'Infrabel)
function garesBelges(records, desservis) {
  return records
    .filter((r) => (r.class_fr === "Gare" || r.class_fr === "Point d'arrêt") && desservis.has(String(r.ptcarid))
      && !VOIE_DE_SERVICE.test(`${r.commerciallongnamefrench} ${r.commerciallongnamedutch}`))
    .map((r) => {
      const fr = t(r.commerciallongnamefrench);
      const nl = t(r.commerciallongnamedutch);
      return ligne("be", fr || nl, nl, "", r.geo_point_2d?.lat, r.geo_point_2d?.lon);
    })
    .filter(Boolean);
}

function garesSuisses(records, aujourdHui) {
  return records
    .filter((r) => String(r.meansoftransport || "").includes("TRAIN") && r.isocountrycode === "CH"
      && String(r.stoppoint) === "true" && t(r.validto) >= aujourdHui)
    .map((r) => ligne("ch", t(r.designationofficial), "", t(r.municipalityname), r.geopos?.lat, r.geopos?.lon))
    .filter(Boolean);
}

// stop_times est lu au fil de l'eau (gros fichier) ; aucune station n'est marquée dans ce GTFS : une gare est un arrêt desservi par un train (route_type 2)
async function garesLuxembourg({ routes, trips, stopTimes, stops }) {
  const trains = new Set();
  for await (const r of routes) if (t(r.route_type) === "2") trains.add(r.route_id);
  const trajets = new Set();
  for await (const x of trips) if (trains.has(x.route_id)) trajets.add(x.trip_id);
  const arrets = new Set();
  for await (const s of stopTimes) if (trajets.has(s.trip_id)) arrets.add(s.stop_id);
  const parNom = new Map();
  for await (const a of stops) {
    // Observé dans ce GTFS : les arrêts 0003… sont en Belgique, 0004… en France, 0005… en Allemagne ; les points « Frontière » ne sont pas des gares
    if (!arrets.has(a.stop_id) || /^000[345]/.test(a.stop_id) || /fronti[eè]re|-Gr\./i.test(a.stop_name)) continue;
    const lat = Number(a.stop_lat);
    const lng = Number(a.stop_lon);
    if (!(lat >= BOITE_LU.lat[0] && lat <= BOITE_LU.lat[1] && lng >= BOITE_LU.lng[0] && lng <= BOITE_LU.lng[1])) continue;
    const l = ligne("lu", t(a.stop_name), "", "", lat, lng);
    if (l && !parNom.has(l[1])) parNom.set(l[1], l);
  }
  return [...parNom.values()];
}

async function main([infrabel, arrets, didok, gtfs]) {
  if (!infrabel || !arrets || !didok || !gtfs) {
    console.error("Usage : node scripts/build-gares-geojson.js <infrabel.json> <arrets.json> <didok.json> <dossier GTFS>");
    return 2;
  }
  const json = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
  const csv = (f) => lireCsv(fs.createReadStream(path.join(gtfs, f)), ",");
  const be = garesBelges(json(infrabel), new Set(json(arrets).results.map((x) => String(x.ptcar_no))));
  const ch = garesSuisses(json(didok), new Date().toISOString().slice(0, 10));
  const lu = await garesLuxembourg({ routes: csv("routes.txt"), trips: csv("trips.txt"), stopTimes: csv("stop_times.txt"), stops: csv("stops.txt") });
  // Un pays vide = mauvais fichier : on ne remplace pas la liste par une liste amputée
  if (!be.length || !ch.length || !lu.length) {
    console.error(`Arrêt : be ${be.length}, ch ${ch.length}, lu ${lu.length}. Rien écrit.`);
    return 1;
  }
  const sortie = path.join(__dirname, "../src/public/data/gares.json");
  fs.writeFileSync(sortie, JSON.stringify([...be, ...lu, ...ch]));
  console.log(`gares : be ${be.length}, lu ${lu.length}, ch ${ch.length}, ${fs.statSync(sortie).size} octets.`);
  return 0;
}

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => process.exit(code));
}

module.exports = { garesBelges, garesSuisses, garesLuxembourg };
