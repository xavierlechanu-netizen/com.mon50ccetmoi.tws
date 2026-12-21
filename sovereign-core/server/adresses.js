/**
 * sovereign-core/server/adresses.js
 * Lecture des registres officiels d'adresses (Belgique SPF BOSA, Luxembourg ACT,
 * Suisse swisstopo) et mise en forme au format de Photon. Module pur : aucune
 * base, aucun réseau, aucune dépendance.
 */
const { StringDecoder } = require("node:string_decoder");

const PAYS = ["be", "lu", "ch"];

// Rectangles refusant les coordonnées absurdes (0,0, mauvais pays).
const BOITES = {
  be: { lat: [49.4, 51.6], lng: [2.5, 6.5] },
  lu: { lat: [49.4, 50.2], lng: [5.7, 6.6] },
  ch: { lat: [45.8, 47.9], lng: [5.9, 10.6] },
};
const NOMS = { be: "Belgique", lu: "Luxembourg", ch: "Suisse" };

function normaliser(s) {
  return String(s ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    // lettres que NFD ne décompose pas
    .replace(/[ßœæøł]/g, (c) => ({ "ß": "ss", "œ": "oe", "æ": "ae", "ø": "o", "ł": "l" })[c])
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

// Aucun champ d'adresse n'approche cette taille : au-delà, le fichier est corrompu (guillemet jamais fermé, page HTML).
const CHAMP_MAX = 10000;

// CSV en flux : en-tête = 1re ligne, guillemets doublés, \r\n toléré.
async function* lireCsv(input, delimiteur) {
  const dec = new StringDecoder("utf8");
  let entete = null;
  let champ = "";
  let ligne = [];
  let guillemets = false;
  let premier = true;
  let apresGuillemet = false;

  const finLigne = function* () {
    ligne.push(champ);
    champ = "";
    const l = ligne;
    ligne = [];
    if (l.length === 1 && l[0] === "") return; // ligne vide
    if (!entete) { entete = l; return; }
    yield Object.fromEntries(entete.map((k, i) => [k, l[i] ?? ""]));
  };

  for await (const morceau of input) {
    let t = typeof morceau === "string" ? morceau : dec.write(morceau);
    if (premier && t.length) { premier = false; if (t.charCodeAt(0) === 0xfeff) t = t.slice(1); }
    for (const c of t) {
      if (champ.length > CHAMP_MAX) throw new Error(`CSV corrompu : champ trop long (plus de ${CHAMP_MAX} caractères).`);
      if (guillemets) {
        if (c === '"') { guillemets = false; apresGuillemet = true; } else champ += c;
        continue;
      }
      if (c === '"') {
        if (apresGuillemet) champ += '"'; // guillemet doublé
        guillemets = true;
        apresGuillemet = false;
      } else if (c === delimiteur) { apresGuillemet = false; ligne.push(champ); champ = ""; }
      else if (c === "\n") { apresGuillemet = false; yield* finLigne(); }
      else if (c !== "\r") { apresGuillemet = false; champ += c; }
    }
  }
  if (champ !== "" || ligne.length) yield* finLigne();
}

// Formules approchées swisstopo LV95 -> WGS84 (précision 0,1") :
// https://www.swisstopo.admin.ch/dam/en/sd-web/KLRCX9XIdXDu/ch1903wgs84-EN.pdf
function lv95VersGps(est, nord) {
  const y = (est - 2600000) / 1e6;
  const x = (nord - 1200000) / 1e6;
  const lam = 2.6779094 + 4.728982 * y + 0.791484 * y * x + 0.1306 * y * x * x - 0.0436 * y ** 3;
  const phi = 16.9023892 + 3.238272 * x - 0.270978 * y * y - 0.002528 * x * x - 0.0447 * y * y * x - 0.014 * x ** 3;
  return { lat: (phi * 100) / 36, lng: (lam * 100) / 36 };
}

const t = (v) => String(v ?? "").trim();
const premierNonVide = (...v) => v.map(t).find(Boolean) || "";

function nombre(v) {
  const s = t(v);
  return s === "" ? NaN : Number(s);
}

function construire(pays, o) {
  const { rue, numero, boite, codePostal, commune, idSource, lat, lng, noms } = o;
  const b = BOITES[pays];
  if (!rue || !numero || !commune || !idSource) return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < b.lat[0] || lat > b.lat[1] || lng < b.lng[0] || lng > b.lng[1]) return null;
  return {
    idSource, rue, numero, boite: boite || null, codePostal: codePostal || null, commune, lat, lng,
    recherche: normaliser([...noms, codePostal, numero].join(" ")),
  };
}

function ligneAdresse(pays, rec) {
  if (pays === "be") {
    if (t(rec.status) !== "current") return null;
    return construire("be", {
      idSource: t(rec.address_id),
      rue: premierNonVide(rec.streetname_fr, rec.streetname_nl, rec.streetname_de),
      numero: t(rec.house_number),
      boite: t(rec.box_number),
      codePostal: t(rec.postcode),
      commune: premierNonVide(rec.municipality_name_fr, rec.municipality_name_nl, rec.municipality_name_de),
      lat: nombre(rec["EPSG:4326_lat"]),
      lng: nombre(rec["EPSG:4326_lon"]),
      noms: [rec.streetname_fr, rec.streetname_nl, rec.streetname_de,
        rec.municipality_name_fr, rec.municipality_name_nl, rec.municipality_name_de, rec.postname_fr, rec.postname_nl],
    });
  }
  if (pays === "lu") {
    return construire("lu", {
      idSource: t(rec.id_caclr_bat),
      rue: t(rec.rue),
      numero: t(rec.numero),
      codePostal: t(rec.code_postal),
      commune: t(rec.commune),
      lat: nombre(rec.lat_wgs84),
      lng: nombre(rec.lon_wgs84),
      noms: [rec.rue, rec.commune, rec.localite],
    });
  }
  if (pays === "ch") {
    if (t(rec.ADR_STATUS) !== "real") return null;
    const est = nombre(rec.ADR_EASTING);
    const nord = nombre(rec.ADR_NORTHING);
    if (!Number.isFinite(est) || !Number.isFinite(nord)) return null;
    const zip = t(rec.ZIP_LABEL);
    const i = zip.indexOf(" ");
    const cp = i < 0 ? zip : zip.slice(0, i);
    const localite = i < 0 ? "" : zip.slice(i + 1).trim();
    const { lat, lng } = lv95VersGps(est, nord);
    return construire("ch", {
      idSource: t(rec.ADR_EGAID),
      rue: t(rec.STN_LABEL),
      numero: t(rec.ADR_NUMBER),
      codePostal: cp,
      commune: t(rec.COM_NAME),
      lat, lng,
      noms: [rec.STN_LABEL, rec.COM_NAME, localite],
    });
  }
  return null;
}

function requeteRecherche(q) {
  const texte = normaliser(q);
  const mots = texte ? texte.split(" ") : [];
  const numero = mots.find((m) => /^[0-9]/.test(m)) ?? null;
  // 8 jetons au plus : un paramètre SQL par jeton (normaliser coupe aussi sur la ponctuation, pas seulement sur les espaces)
  return { texte, numero, jetons: mots.filter((m) => m !== numero).slice(0, 8) };
}

function versPhoton(pays, lignes) {
  return {
    type: "FeatureCollection",
    features: lignes.map((l) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [l.lng, l.lat] },
      properties: {
        osm_id: `${pays}:${l.idSource}`,
        type: "house",
        street: l.rue,
        housenumber: l.boite ? `${l.numero} ${l.boite}` : l.numero,
        postcode: l.codePostal,
        city: l.commune,
        country: NOMS[pays],
        countrycode: pays.toUpperCase(),
      },
    })),
  };
}

module.exports = { PAYS, normaliser, lireCsv, ligneAdresse, lv95VersGps, requeteRecherche, versPhoton };
