/**
 * @jest-environment node
 */
const fs = require("fs");
const path = require("path");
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
  test("la localité postale (fusion de communes) est cherchable", () => {
    const r = A.ligneAdresse("be", be({ postname_fr: "Jambes", postname_nl: "Heverlee" }));
    expect(r.recherche).toContain("jambes");
    expect(r.recherche).toContain("heverlee");
    expect(r.commune).toBe("Anderlecht");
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

describe("requeteRecherche : plafond", () => {
  test("200 caractères séparés par des virgules : 8 jetons au plus", () => {
    const q = Array.from({ length: 100 }, () => "a").join(",");
    expect(q.length).toBeGreaterThanOrEqual(199);
    expect(A.requeteRecherche(q).jetons).toHaveLength(8);
  });
  test("30 mots : la recherche fonctionne, 8 jetons gardés dans l'ordre", () => {
    const q = Array.from({ length: 30 }, (_, i) => "mot" + i).join(" ");
    const r = A.requeteRecherche(q);
    expect(r.jetons).toEqual(["mot0", "mot1", "mot2", "mot3", "mot4", "mot5", "mot6", "mot7"]);
    expect(r.numero).toBeNull();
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

// --- Stockage et recherche (store mémoire ; mêmes assertions sur PostgreSQL dans sovereign-pg.test.js) ---
const { createMemoryStore } = require("../sovereign-core/server/store-memory");

const adr = (idSource, rue, numero, commune, codePostal, lat, lng, boite = null) => ({
  idSource, rue, numero, boite, codePostal, commune, lat, lng,
  recherche: A.normaliser([rue, commune, codePostal, numero].join(" ")),
});
async function* flux(lignes) { for (const l of lignes) yield l; }

const BE = () => [
  adr("1", "Wetstraat", "16", "Bruxelles", "1000", 50.846, 4.366),
  adr("2", "Chaussée de Mons", "100", "Anderlecht", "1070", 50.836, 4.31),
  adr("3", "Rue du 11 Novembre", "5", "Liège", "4000", 50.63, 5.57),
];

describe("Adresses officielles : stockage et recherche (store mémoire)", () => {
  let store;
  beforeEach(async () => {
    store = createMemoryStore();
    await store.replaceOfficialAddresses("be", flux(BE()));
  });

  test("faute de frappe, accents, numéro dans le nom de la rue", async () => {
    expect((await store.searchOfficialAddresses({ pays: "be", q: "wetsraat 16" })).map((r) => r.idSource)).toEqual(["1"]);
    expect((await store.searchOfficialAddresses({ pays: "be", q: "chaussee de mons" })).map((r) => r.idSource)).toEqual(["2"]);
    expect((await store.searchOfficialAddresses({ pays: "be", q: "Chaussée de Mons" })).map((r) => r.idSource)).toEqual(["2"]);
    // « 11 » fait partie du nom de la rue : le numéro n'est pas un filtre strict
    expect((await store.searchOfficialAddresses({ pays: "be", q: "rue du 11 novembre" })).map((r) => r.idSource)).toEqual(["3"]);
    // un numéro qui ne correspond à rien ramène quand même la rue
    expect((await store.searchOfficialAddresses({ pays: "be", q: "wetstraat 999" })).map((r) => r.idSource)).toEqual(["1"]);
  });

  test("%, _ et saisie trop courte ne ramènent rien ; un autre pays n'est pas mélangé", async () => {
    for (const q of ["%", "_", "\\", "a", "", "%%"]) {
      expect(await store.searchOfficialAddresses({ pays: "be", q })).toEqual([]);
    }
    expect(await store.searchOfficialAddresses({ pays: "lu", q: "wetstraat" })).toEqual([]);
    expect(await store.searchOfficialAddresses({ pays: "be", q: "wetstraat", limit: 9999 })).toHaveLength(1);
  });

  test("à score égal, l'adresse la plus proche passe en premier", async () => {
    await store.replaceOfficialAddresses("ch", flux([
      adr("a", "Rue Neuve", "1", "Lausanne", "1003", 46.52, 6.63, "A"),
      adr("b", "Rue Neuve", "1", "Lausanne", "1003", 46.0, 7.0, "B"),
    ]));
    const loin = await store.searchOfficialAddresses({ pays: "ch", q: "rue neuve 1", lat: 46.0, lng: 7.0 });
    expect(loin.map((r) => r.idSource)).toEqual(["b", "a"]);
    const pres = await store.searchOfficialAddresses({ pays: "ch", q: "rue neuve 1", lat: 46.52, lng: 6.63 });
    expect(pres.map((r) => r.idSource)).toEqual(["a", "b"]);
  });

  test("remplacement trop petit ou vide : TOO_SMALL, les anciennes lignes restent", async () => {
    await expect(store.replaceOfficialAddresses("be", flux(BE().slice(0, 1)))).rejects.toMatchObject({ code: "TOO_SMALL" });
    await expect(store.replaceOfficialAddresses("be", flux([]))).rejects.toMatchObject({ code: "TOO_SMALL" });
    expect(await store.searchOfficialAddresses({ pays: "be", q: "mons" })).toHaveLength(1);
    expect(await store.replaceOfficialAddresses("be", flux(BE()))).toEqual({ inserted: 3, previous: 3 });
    // premier chargement d'un pays vide : accepté
    expect(await store.replaceOfficialAddresses("lu", flux(BE().slice(0, 1)))).toEqual({ inserted: 1, previous: 0 });
    // flux qui casse en route : rien n'est changé
    async function* casse() { yield BE()[0]; throw new Error("coupé"); }
    await expect(store.replaceOfficialAddresses("be", casse())).rejects.toThrow("coupé");
    expect(await store.searchOfficialAddresses({ pays: "be", q: "mons" })).toHaveLength(1);
  });
});

// --- Script de chargement ---
const { chargerAdresses, main } = require("../sovereign-core/scripts/adresses-officielles");
const csv = (entete, lignes) => Readable.from([[entete, ...lignes].join("\n") + "\n"]);

describe("lireCsv : champ démesuré", () => {
  test("guillemet jamais fermé : erreur claire au lieu de tout garder en mémoire", async () => {
    const flux = Readable.from(['a,b\n"', "x".repeat(6000), "x".repeat(6000), "\n"]);
    await expect(tout(A.lireCsv(flux, ","))).rejects.toThrow(/champ trop long/);
  });
});

describe("chargerAdresses", () => {
  const BE_VIEUX = BE_BRU.replace(",current", ",proposed").replace("615867", "222222");
  test("Belgique : 2 lignes gardées, 1 ignorée (status proposed)", async () => {
    const store = createMemoryStore();
    const r = await chargerAdresses({ pays: "be", store, input: csv(BE_ENTETE, [BE_BRU, BE_VLA, BE_VIEUX]) });
    expect(r).toEqual({ inserted: 2, previous: 0, ignorees: 1 });
    expect(await store.searchOfficialAddresses({ pays: "be", q: "goorbaan" })).toHaveLength(1);
  });
  test("Luxembourg et Suisse : délimiteur point-virgule", async () => {
    const store = createMemoryStore();
    expect(await chargerAdresses({ pays: "lu", store, input: csv(LU_ENTETE, [LU_LIGNE]) })).toEqual({ inserted: 1, previous: 0, ignorees: 0 });
    expect(await chargerAdresses({ pays: "ch", store, input: csv(CH_ENTETE, [CH_LIGNE]) })).toEqual({ inserted: 1, previous: 0, ignorees: 0 });
  });
  test("page HTML à la place du CSV : refus, table intacte", async () => {
    const store = createMemoryStore();
    await chargerAdresses({ pays: "be", store, input: csv(BE_ENTETE, [BE_BRU, BE_VLA]) });
    const html = Readable.from(["<!DOCTYPE html>\n<html><body>Erreur 503</body></html>\n"]);
    await expect(chargerAdresses({ pays: "be", store, input: html })).rejects.toThrow(/colonne.*status/);
    expect(await store.searchOfficialAddresses({ pays: "be", q: "goorbaan" })).toHaveLength(1);
  });
  test("colonne obligatoire absente : le message la nomme", async () => {
    const sans = (entete, nom) => entete.split(/[,;]/).filter((c) => c !== nom).join(entete.includes(";") ? ";" : ",");
    const store = createMemoryStore();
    await expect(chargerAdresses({ pays: "be", store, input: csv(sans(BE_ENTETE, "status"), [BE_BRU]) })).rejects.toThrow("status");
    await expect(chargerAdresses({ pays: "lu", store, input: csv(sans(LU_ENTETE, "lat_wgs84"), [LU_LIGNE]) })).rejects.toThrow("lat_wgs84");
    await expect(chargerAdresses({ pays: "ch", store, input: csv(sans(CH_ENTETE, "ADR_EASTING"), [CH_LIGNE]) })).rejects.toThrow("ADR_EASTING");
  });
  test("pays inconnu et fichier vide refusés", async () => {
    const store = createMemoryStore();
    await expect(chargerAdresses({ pays: "fr", store, input: csv("a", []) })).rejects.toThrow(/pays/);
    await expect(chargerAdresses({ pays: "be", store, input: Readable.from([""]) })).rejects.toMatchObject({ code: "TOO_SMALL" });
  });
});

describe("CLI adresses-officielles : main()", () => {
  const journal = () => ({ lignes: [], erreurs: [], log(...a) { this.lignes.push(a.join(" ")); }, error(...a) { this.erreurs.push(a.join(" ")); } });
  // pool factice : suffit à un remplacement réussi (aucun PostgreSQL) ; garde les requêtes et les fermetures
  const faussePool = (casse = false) => {
    const p = { requetes: [], fermee: 0, options: null, on() {}, async end() { p.fermee++; },
      async connect() {
        return { async query(sql) { p.requetes.push(sql); if (casse && /^INSERT/.test(sql)) throw new Error("disque plein"); return { rows: [{ n: 0 }] }; }, release() {} };
      } };
    return p;
  };

  test("pays absent ou inconnu : ligne d'usage française, code 2, aucun pool créé", async () => {
    for (const argv of [["node", "x"], ["node", "x", "fr"]]) {
      const log = journal();
      const creerPool = jest.fn();
      expect(await main({ argv, env: { DATABASE_URL: "postgres://x" }, creerPool, log })).toBe(2);
      expect(log.erreurs).toEqual(["Usage : node scripts/adresses-officielles.js <be|lu|ch> < fichier.csv"]);
      expect(creerPool).not.toHaveBeenCalled();
    }
  });
  test("DATABASE_URL manquant : message clair, code 1, aucun pool créé", async () => {
    const log = journal();
    const creerPool = jest.fn();
    expect(await main({ argv: ["node", "x", "be"], env: {}, creerPool, log })).toBe(1);
    expect(log.erreurs[0]).toMatch(/^DATABASE_URL manquant : lancer le script dans le conteneur de l'API/);
    expect(creerPool).not.toHaveBeenCalled();
  });
  test("succès : bilan en nombres, code 0, pool fermé", async () => {
    const log = journal();
    const pool = faussePool();
    const code = await main({ argv: ["node", "x", "be"], env: { DATABASE_URL: "postgres://x" }, input: csv(BE_ENTETE, [BE_BRU]), creerPool: () => pool, log });
    expect(code).toBe(0);
    expect(log.lignes).toEqual(["adresses be : 1 chargées, 0 avant, 0 ignorées."]);
    expect(pool.fermee).toBe(1);
  });
  test("erreur (page HTML, base en panne) : code 1, pool quand même fermé", async () => {
    const env = { DATABASE_URL: "postgres://x" };
    const html = Readable.from(["<!DOCTYPE html>\n<html>Erreur 503</html>\n"]);
    let log = journal();
    let pool = faussePool();
    expect(await main({ argv: ["node", "x", "be"], env, input: html, creerPool: () => pool, log })).toBe(1);
    expect(log.erreurs[0]).toMatch(/^Arrêt : colonne/);
    expect(pool.fermee).toBe(1);
    log = journal();
    pool = faussePool(true);
    expect(await main({ argv: ["node", "x", "be"], env, input: csv(BE_ENTETE, [BE_BRU]), creerPool: () => pool, log })).toBe(1);
    expect(log.erreurs[0]).toBe("Arrêt : disque plein");
    expect(pool.fermee).toBe(1);
  });
  test("le pool par défaut n'a ni statement_timeout ni query_timeout (DELETE de millions de lignes)", () => {
    const src = fs.readFileSync(path.join(__dirname, "../sovereign-core/scripts/adresses-officielles.js"), "utf8").replace(/\/\*[\s\S]*?\*\//g, ""); // sans les commentaires
    expect(src).not.toMatch(/statement_timeout|query_timeout/);
    expect(src).toMatch(/new \(require\("pg"\)\.Pool\)\(\{ connectionString: url/);
  });
});

describe("store PostgreSQL : connexion cassée", () => {
  // si le ROLLBACK échoue lui-même, la connexion est détruite (release(true)), pas rendue au pool
  const { createPgStore } = require("../sovereign-core/server/store-pg");
  const poolCassee = (rollbackEchoue) => {
    const releases = [];
    const client = {
      async query(sql) {
        if (/^ROLLBACK/.test(sql) && rollbackEchoue) throw new Error("connexion perdue");
        if (/^SELECT count/.test(sql) || /pg_trgm/.test(sql)) return { rows: [{ n: 0 }] };
        if (/^(BEGIN|DELETE|ROLLBACK)/.test(sql)) return { rows: [] };
        throw new Error("requête cassée");
      },
      release(d) { releases.push(d); },
    };
    return { releases, pool: { async connect() { return client; }, async query() { return { rows: [] }; } } };
  };
  test.each([[true, true], [false, false]])("remplacement, ROLLBACK en échec = %s : release(%s)", async (echec, attendu) => {
    const { pool, releases } = poolCassee(echec);
    await expect(createPgStore({ pool }).replaceOfficialAddresses("be", Readable.from([{ idSource: "1", rue: "R", numero: "1", commune: "C", lat: 50, lng: 4, recherche: "r c 1" }]))).rejects.toThrow();
    expect(releases).toEqual([attendu]);
  });
  test.each([[true, true], [false, false]])("recherche floue, ROLLBACK en échec = %s : release(%s)", async (echec, attendu) => {
    const { pool, releases } = poolCassee(echec);
    await expect(createPgStore({ pool }).searchOfficialAddresses({ pays: "be", q: "rue loi" })).rejects.toThrow("requête cassée");
    expect(releases).toEqual([attendu]);
  });
});

// --- Route publique GET /api/v1/adresses/<pays> ---
const { createSovereignApp } = require("../sovereign-core/server/index");

function appelle(app, url, { method = "GET", ip = "203.0.113.7" } = {}) {
  return new Promise((resolve, reject) => {
    const req = { method, url, headers: {}, socket: { remoteAddress: ip } };
    const entetes = {};
    const res = {
      statusCode: 200,
      setHeader(k, v) { entetes[k.toLowerCase()] = v; },
      end(payload) { resolve({ status: this.statusCode, headers: entetes, body: payload ? JSON.parse(payload) : null }); },
    };
    app.handleRequest(req, res, Buffer.alloc(0)).catch(reject);
  });
}

describe("Route /api/v1/adresses/<pays>", () => {
  let app;
  beforeEach(async () => {
    const store = createMemoryStore();
    await store.replaceOfficialAddresses("be", flux(BE()));
    app = createSovereignApp({ store });
  });

  test("q valide : 200, FeatureCollection au format Photon, no-store", async () => {
    const r = await appelle(app, "/api/v1/adresses/be?q=wetsraat%2016");
    expect(r.status).toBe(200);
    expect(r.headers["cache-control"]).toBe("no-store");
    expect(r.body.type).toBe("FeatureCollection");
    expect(r.body.features[0].properties).toMatchObject({ osm_id: "be:1", street: "Wetstraat" });
  });

  test("position en chaîne (paramètres d'adresse) : prise en compte, limit lu", async () => {
    const r = await appelle(app, "/api/v1/adresses/be?q=wetstraat&lat=50.8&lon=4.3&limit=1");
    expect(r.status).toBe(200);
    expect(r.body.features).toHaveLength(1);
  });

  test("q trop courte ou de plus de 200 caractères : 400", async () => {
    expect((await appelle(app, "/api/v1/adresses/be?q=a")).status).toBe(400);
    expect((await appelle(app, "/api/v1/adresses/be")).status).toBe(400);
    expect((await appelle(app, `/api/v1/adresses/be?q=${"a".repeat(201)}`)).status).toBe(400);
    expect((await appelle(app, `/api/v1/adresses/be?q=${"a".repeat(200)}`)).status).toBe(200);
  });

  test("lat ou lon invalide : 400", async () => {
    expect((await appelle(app, "/api/v1/adresses/be?q=wetstraat&lat=999&lon=4")).status).toBe(400);
    expect((await appelle(app, "/api/v1/adresses/be?q=wetstraat&lat=50&lon=abc")).status).toBe(400);
    expect((await appelle(app, "/api/v1/adresses/be?q=wetstraat&lat=&lon=4")).status).toBe(400);
  });

  test("pays inconnu, en majuscules ou méthode autre que GET : 404 général", async () => {
    for (const u of ["/api/v1/adresses/fr?q=wetstraat", "/api/v1/adresses/BE?q=wetstraat", "/api/v1/adresses/be/x?q=wetstraat", "/api/v1/adresses?q=wetstraat"]) {
      expect((await appelle(app, u)).status).toBe(404);
    }
    expect((await appelle(app, "/api/v1/adresses/be?q=wetstraat", { method: "POST" })).status).toBe(404);
  });

  test("requête de 30 mots : acceptée (le plafond de 8 jetons est dans requeteRecherche)", async () => {
    const q = encodeURIComponent(Array.from({ length: 30 }, (_, i) => `mot${i}`).join(" "));
    expect((await appelle(app, `/api/v1/adresses/be?q=${q}`)).status).toBe(200);
  });

  test("le store reçoit la saisie telle quelle et la position en nombres", async () => {
    const recus = [];
    const store = { searchOfficialAddresses: async (p) => { recus.push(p); return []; } };
    const a = createSovereignApp({ store: Object.assign(createMemoryStore(), store) });
    const q = encodeURIComponent(Array.from({ length: 30 }, (_, i) => `mot${i}`).join(" "));
    await appelle(a, `/api/v1/adresses/lu?q=${q}&lat=49.6&lon=6.1`);
    expect(recus[0].q).toBe(decodeURIComponent(q));
    expect(recus[0]).toMatchObject({ pays: "lu", lat: 49.6, lng: 6.1 });
  });

  test("RGPD : ni la saisie ni la position ne sont écrites dans un journal", async () => {
    const espions = ["log", "error", "warn", "info"].map((m) => jest.spyOn(console, m).mockImplementation(() => {}));
    try {
      await appelle(app, "/api/v1/adresses/be?q=Wetstraat&lat=50.8&lon=4.3");
      await appelle(app, "/api/v1/adresses/be?q=Wetstraat&lat=999&lon=4.3");
      const vu = espions.flatMap((e) => e.mock.calls).map((c) => c.join(" ")).join("\n");
      expect(vu).not.toMatch(/Wetstraat|50\.8|4\.3/i);
    } finally {
      espions.forEach((e) => e.mockRestore());
    }
  });

  test("601e requête de la même adresse IP en 10 min : 429 + Retry-After ; une autre adresse passe", async () => {
    for (let i = 0; i < 600; i++) expect((await appelle(app, "/api/v1/adresses/be?q=wetstraat")).status).toBe(200);
    const trop = await appelle(app, "/api/v1/adresses/be?q=wetstraat");
    expect(trop.status).toBe(429);
    expect(trop.headers["retry-after"]).toBe("600");
    expect((await appelle(app, "/api/v1/adresses/be?q=wetstraat", { ip: "192.0.2.1" })).status).toBe(200);
  });

  test("au plus 4 recherches en même temps : la 5e reçoit 503, et un échec libère sa place", async () => {
    const libres = [];
    let echec = false;
    const store = Object.assign(createMemoryStore(), {
      searchOfficialAddresses: () => (echec ? Promise.reject(new Error("base")) : new Promise((r) => libres.push(() => r([])))),
    });
    const a = createSovereignApp({ store });
    const u = "/api/v1/adresses/be?q=wetstraat";
    const enCours = [1, 2, 3, 4].map(() => appelle(a, u));
    await new Promise((r) => setImmediate(r));
    expect(libres).toHaveLength(4);
    const trop = await appelle(a, u);
    expect(trop.status).toBe(503);
    expect(trop.headers["retry-after"]).toBe("1");
    expect((await appelle(a, "/api/v1/adresses/be?q=a")).status).toBe(400);
    libres.forEach((l) => l());
    libres.length = 0;
    expect((await Promise.all(enCours)).map((r) => r.status)).toEqual([200, 200, 200, 200]);
    // un échec de la base ne garde pas de place
    echec = true;
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    for (let i = 0; i < 6; i++) await appelle(a, u).catch(() => {});
    spy.mockRestore();
    echec = false;
    const suite = appelle(a, u);
    await new Promise((r) => setImmediate(r));
    libres.forEach((l) => l());
    expect((await suite).status).toBe(200);
  });
});
