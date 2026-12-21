/**
 * @jest-environment node
 */
const { Readable } = require("stream");
const A = require("../sovereign-core/server/adresses");

const enTete = (s, d) => s.split(d);
const rec = (entete, ligne, d) => {
  const c = enTete(entete, d);
  const v = ligne.split(d);
  return Object.fromEntries(c.map((k, i) => [k, v[i] ?? ""]));
};
async function tout(gen) {
  const r = [];
  for await (const x of gen) r.push(x);
  return r;
}

const BE_ENTETE =
  "EPSG:3812_x,EPSG:3812_y,EPSG:4326_lat,EPSG:4326_lon,address_id,box_number,house_number,municipality_id,municipality_name_de,municipality_name_fr,municipality_name_nl,postcode,postname_fr,postname_nl,street_id,streetname_de,streetname_fr,streetname_nl,region_code,status";
const BE_BRU =
  "646320.88400,669504.71100,50.83595,4.31653,615867,RDC,475,21001,,Anderlecht,Anderlecht,1070,,,4568,,Chaussée de Mons,Bergense Steenweg,BE-BRU,current";
// ligne synthétique : le registre ne donne ici que le nom néerlandais
const BE_VLA =
  "650000.0,700000.0,51.05,4.88,111111,,12,13014,,,Herselt,2230,,Herselt,9999,,,Goorbaan,BE-VLG,current";
const LU_ENTETE =
  "rue;numero;localite;code_postal;id_caclr_rue;id_caclr_bat;lat_wgs84;lon_wgs84;coord_est_luref;coord_nord_luref;id_geoportail;commune;lau2";
// ligne synthétique : colonnes élidées dans le plan complétées par des valeurs plausibles
const LU_LIGNE =
  "Kaesfurterstrooss;20;Hupperdange;9755;1234;5678;50.094893964700596;6.062940933927619;75000.0;110000.0;abc123;Clervaux;0501";
const CH_ENTETE =
  "ADR_EGAID;STR_ESID;BDG_EGID;ADR_EDID;STN_LABEL;ADR_NUMBER;BDG_CATEGORY;BDG_NAME;ZIP_LABEL;COM_FOSNR;COM_NAME;COM_CANTON;ADR_STATUS;ADR_OFFICIAL;ADR_MODIFIED;ADR_EASTING;ADR_NORTHING";
const CH_LIGNE =
  "100265200;10063531;450862;0;Im langen Loh;19;residential;;4054 Basel;2701;Basel;BS;real;true;15.11.2024;2609441.493;1267258.694";

const be = (o = {}) => ({ ...rec(BE_ENTETE, BE_BRU, ","), ...o });
const lu = (o = {}) => ({ ...rec(LU_ENTETE, LU_LIGNE, ";"), ...o });
const ch = (o = {}) => ({ ...rec(CH_ENTETE, CH_LIGNE, ";"), ...o });

describe("normaliser", () => {
  test("accents, casse, ponctuation", () => {
    expect(A.normaliser("Zürich  Bahnhofstrasse-1")).toBe("zurich bahnhofstrasse 1");
  });
  test("œ, ß, æ, ø restent des lettres", () => {
    expect(A.normaliser("Sœurs Straße")).toBe("soeurs strasse");
    expect(A.normaliser("Aachener Straße")).toBe("aachener strasse");
  });
  test("PAYS", () => expect(A.PAYS).toEqual(["be", "lu", "ch"]));
});

describe("lireCsv", () => {
  test("BOM, guillemets, CRLF", async () => {
    const flux = Readable.from(["\uFEFFrue;numero\r\n\"A;B\";12\r\n"]);
    expect(await tout(A.lireCsv(flux, ";"))).toEqual([{ rue: "A;B", numero: "12" }]);
  });
  test("morceaux coupés au milieu d'une ligne", async () => {
    const flux = Readable.from(["a,b\n1,", "2\n3,4"]);
    expect(await tout(A.lireCsv(flux, ","))).toEqual([{ a: "1", b: "2" }, { a: "3", b: "4" }]);
  });
});

describe("Belgique", () => {
  test("Bruxelles", () => {
    const r = A.ligneAdresse("be", be());
    expect(r).toMatchObject({
      idSource: "615867", rue: "Chaussée de Mons", numero: "475", boite: "RDC",
      codePostal: "1070", commune: "Anderlecht", lat: 50.83595, lng: 4.31653,
    });
    expect(r.recherche).toContain("bergense steenweg");
    expect(r.recherche).toContain("chaussee de mons");
  });
  test.each(["proposed", "retired", "rejected"])("statut %s refusé", (s) => {
    expect(A.ligneAdresse("be", be({ status: s }))).toBeNull();
  });
  test("rue flamande sans nom français", () => {
    const r = A.ligneAdresse("be", rec(BE_ENTETE, BE_VLA, ","));
    expect(r).toMatchObject({ rue: "Goorbaan", commune: "Herselt" });
  });
  test("lignes invalides", () => {
    for (const o of [
      { "EPSG:4326_lat": "" }, { "EPSG:4326_lon": "" },
      { "EPSG:4326_lat": "0", "EPSG:4326_lon": "0" },
      { "EPSG:4326_lat": "abc" }, { "EPSG:4326_lat": "10" },
      { streetname_fr: "", streetname_nl: "", streetname_de: "" },
    ]) expect(A.ligneAdresse("be", be(o))).toBeNull();
  });
  test("numéro 62A conservé", () => {
    expect(A.ligneAdresse("be", be({ house_number: "62A" })).numero).toBe("62A");
  });
});

describe("Luxembourg", () => {
  test("Clervaux", () => {
    const r = A.ligneAdresse("lu", lu());
    expect(r).toMatchObject({ rue: "Kaesfurterstrooss", numero: "20", commune: "Clervaux", idSource: "5678", codePostal: "9755" });
    expect(Math.abs(r.lat - 50.0949)).toBeLessThan(1e-4);
  });
  test("hors du pays", () => {
    expect(A.ligneAdresse("lu", lu({ lat_wgs84: "10" }))).toBeNull();
  });
});

describe("Suisse", () => {
  test("Bâle", () => {
    const r = A.ligneAdresse("ch", ch());
    expect(r).toMatchObject({ rue: "Im langen Loh", numero: "19", codePostal: "4054", commune: "Basel" });
    expect(Math.abs(r.lat - 47.56)).toBeLessThan(0.02);
    expect(Math.abs(r.lng - 7.56)).toBeLessThan(0.02);
  });
  test("statut autre que real", () => {
    expect(A.ligneAdresse("ch", ch({ ADR_STATUS: "planned" }))).toBeNull();
  });
  test("point de référence swisstopo (Berne)", () => {
    const p = A.lv95VersGps(2600000, 1200000);
    expect(Math.abs(p.lat - 46.95108)).toBeLessThan(1e-5);
    expect(Math.abs(p.lng - 7.43864)).toBeLessThan(1e-5);
  });
  test("exemple numérique du document swisstopo", () => {
    const p = A.lv95VersGps(2700000, 1100000); // 46°02'38.86" N, 8°43'49.80" E
    expect(Math.abs(p.lat - (46 + 2 / 60 + 38.86 / 3600))).toBeLessThan(1e-4);
    expect(Math.abs(p.lng - (8 + 43 / 60 + 49.8 / 3600))).toBeLessThan(1e-4);
  });
});

describe("requeteRecherche", () => {
  test("numéro et jetons", () => {
    expect(A.requeteRecherche("Rue de la Loi 16, Bruxelles")).toEqual({
      texte: "rue de la loi 16 bruxelles", numero: "16",
      jetons: ["rue", "de", "la", "loi", "bruxelles"],
    });
  });
});

describe("versPhoton", () => {
  test("Belgique", () => {
    const l = A.ligneAdresse("be", be());
    const f = A.versPhoton("be", [l]);
    expect(f.type).toBe("FeatureCollection");
    expect(f.features[0].geometry.coordinates).toEqual([4.31653, 50.83595]);
    expect(f.features[0].properties).toEqual({
      osm_id: "be:615867", type: "house", street: "Chaussée de Mons", housenumber: "475 RDC",
      postcode: "1070", city: "Anderlecht", country: "Belgique", countrycode: "BE",
    });
  });
  test("pays Luxembourg et Suisse", () => {
    const p = (c, r) => A.versPhoton(c, [A.ligneAdresse(c, r)]).features[0].properties;
    expect(p("lu", lu())).toMatchObject({ country: "Luxembourg", countrycode: "LU", housenumber: "20" });
    expect(p("ch", ch())).toMatchObject({ country: "Suisse", countrycode: "CH" });
  });
});
