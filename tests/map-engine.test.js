/**
 * @jest-environment node
 *
 * Carte souveraine (sortie de Google Maps) : src/js/map-engine.js
 */
const fs = require("fs");
const path = require("path");

// Le module est en ESM (navigateur) : on retire les "export" pour l'évaluer ici, comme les autres tests.
function loadEngine() {
  const src = fs.readFileSync(path.resolve(__dirname, "../src/js/map-engine.js"), "utf8")
    .replace(/^export (const|function|async function) /gm, "$1 ");
  const names = ["readLatLng", "distanceMeters", "bearingDeg", "decodePolyline", "isNearPath", "formatDistance",
    "formatDuration", "prettyRoadName", "maneuverFromTurn", "buildSteps", "computeRoute", "enFrance", "enSuisse", "paysServi", "isForbiddenFor50cc", "geocodeAddress",
    "reverseGeocode", "completeAddress", "SPEED_CAP_MS"];
  // eslint-disable-next-line no-new-func
  return new Function(`${src}\nreturn { ${names.join(", ")} };`)();
}

const E = loadEngine();

function fakeFetch(body, ok = true) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url: String(url), init });
    return { ok, status: ok ? 200 : 500, json: async () => body };
  };
  fn.calls = calls;
  return fn;
}

/** fetch factice qui répond selon l'adresse : un objet = JSON, { status } = erreur HTTP, Error = réseau coupé, null = JSON invalide. */
function selon(fn) {
  const calls = [];
  const f = async (url, init) => {
    calls.push({ url: String(url), init });
    const r = fn(String(url));
    if (r instanceof Error) throw r;
    if (r && r.status) return { ok: false, status: r.status, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => { if (r === null) throw new SyntaxError("JSON invalide"); return r; } };
  };
  f.calls = calls;
  return f;
}

describe("Géométrie", () => {
  test("distance Paris → Lyon ≈ 392 km, et accepte les formats Google, littéral et tableau", () => {
    const paris = { lat: 48.8566, lng: 2.3522 };
    const lyon = { lat: () => 45.764, lng: () => 4.8357 };
    const d = E.distanceMeters(paris, lyon);
    expect(d).toBeGreaterThan(390000);
    expect(d).toBeLessThan(394000);
    expect(E.distanceMeters([48.8566, 2.3522], paris)).toBe(0);
  });

  test("décodage de polyline (exemple de référence)", () => {
    const pts = E.decodePolyline("_p~iF~ps|U_ulLnnqC_mqNvxq`@");
    expect(pts).toHaveLength(3);
    expect(pts[0].lat).toBeCloseTo(38.5, 5);
    expect(pts[0].lng).toBeCloseTo(-120.2, 5);
    expect(pts[2].lat).toBeCloseTo(43.252, 5);
    expect(pts[2].lng).toBeCloseTo(-126.453, 5);
  });

  test("isNearPath : un danger sur le tracé est compté, un danger à 1 km ne l'est pas", () => {
    const route = [{ lat: 48.85, lng: 2.30 }, { lat: 48.85, lng: 2.40 }];
    expect(E.isNearPath({ lat: 48.8502, lng: 2.35 }, route, 0.001)).toBe(true);
    expect(E.isNearPath({ lat: 48.86, lng: 2.35 }, route, 0.001)).toBe(false);
  });

  test("sens des virages", () => {
    expect(E.maneuverFromTurn(5)).toBe("straight");
    expect(E.maneuverFromTurn(90)).toBe("turn-right");
    expect(E.maneuverFromTurn(-90)).toBe("turn-left");
    expect(E.maneuverFromTurn(-30)).toBe("turn-slight-left");
    expect(E.maneuverFromTurn(175)).toBe("uturn-right");
  });

  test("noms de rues BD TOPO lisibles", () => {
    expect(E.prettyRoadName("R SAINT-MARTIN")).toBe("Rue Saint-Martin");
    expect(E.prettyRoadName("QU DE L'HORLOGE")).toBe("Quai de l'Horloge");
    expect(E.prettyRoadName("R D ARCOLE")).toBe("Rue d'Arcole");
    expect(E.prettyRoadName("AV DU BOIS DE VERRIERES")).toBe("Avenue du Bois de Verrieres");
  });

  test("formats d'affichage", () => {
    expect(E.formatDistance(850)).toBe("850 m");
    expect(E.formatDistance(12345)).toBe("12,3 km");
    expect(E.formatDuration(540)).toBe("9 min");
    expect(E.formatDuration(4500)).toBe("1 h 15");
  });
});

describe("Étapes de navigation", () => {
  // Deux tronçons de la même rue vers l'est, puis une rue vers le nord : un seul virage à gauche.
  const seg = (name, coords, distance, duration) => ({
    attributes: { nom_1_droite: name },
    geometry: { coordinates: coords },
    distance,
    duration,
    instruction: {},
  });
  const ign = [
    seg("R DE RIVOLI", [[2.3500, 48.8500], [2.3510, 48.8500]], 73, 10),
    seg("R DE RIVOLI", [[2.3510, 48.8500], [2.3520, 48.8500]], 73, 10),
    seg("R SAINT-MARTIN", [[2.3520, 48.8500], [2.3520, 48.8510]], 111, 12),
  ];

  test("fusionne les tronçons d'une même rue et calcule le virage", () => {
    const steps = E.buildSteps(ign);
    expect(steps).toHaveLength(2);
    expect(steps[0].instructions).toBe("Partez par Rue de Rivoli");
    expect(steps[0].distanceMeters).toBe(146);
    expect(steps[1].maneuver).toBe("turn-left");
    expect(steps[1].instructions).toBe("Tournez à gauche sur Rue Saint-Martin");
  });

  test("durées plafonnées à 45 km/h (50 cc)", () => {
    const steps = E.buildSteps(ign, E.SPEED_CAP_MS.DRIVING);
    // 146 m à 12,5 m/s = 11,7 s minimum, alors qu'IGN donne 20 s en voiture : on garde 20 s.
    expect(steps[0].durationSec).toBe(20);
    const fast = E.buildSteps([seg("RTE NATIONALE", [[2.0, 48.0], [2.1, 48.0]], 7400, 300)]);
    // 7,4 km en 300 s = 89 km/h en voiture → recalculé à 45 km/h : 592 s
    expect(fast[0].durationSec).toBe(592);
  });
});

describe("Services IGN (réseau simulé)", () => {
  const ignRoute = {
    distance: 257,
    duration: 32,
    geometry: { coordinates: [[2.3500, 48.8500], [2.3520, 48.8500], [2.3520, 48.8510]] },
    portions: [{ steps: [
      { attributes: { nom_1_droite: "R DE RIVOLI" }, geometry: { coordinates: [[2.3500, 48.8500], [2.3520, 48.8500]] }, distance: 146, duration: 20 },
      { attributes: { nom_1_droite: "R SAINT-MARTIN" }, geometry: { coordinates: [[2.3520, 48.8500], [2.3520, 48.8510]] }, distance: 111, duration: 12 },
    ] }],
  };

  test("l'itinéraire interdit toujours les autoroutes (Code de la route R421-2)", async () => {
    const f = fakeFetch(ignRoute);
    const r = await E.computeRoute({ lat: 48.85, lng: 2.35 }, { lat: 48.851, lng: 2.352 }, {}, f);
    const url = new URL(f.calls[0].url);
    expect(url.hostname).toBe("data.geopf.fr");
    expect(url.searchParams.get("resource")).toBe("bdtopo-pgr");
    expect(url.searchParams.get("start")).toBe("2.35,48.85");
    const bans = url.searchParams.get("constraints").split("|").map((c) => JSON.parse(c));
    expect(bans).toEqual(expect.arrayContaining([
      { constraintType: "banned", key: "waytype", operator: "=", value: "autoroute" },
      { constraintType: "banned", key: "nature", operator: "=", value: "type_autoroutier" },
    ]));
    expect(r.distanceMeters).toBe(257);
    expect(r.steps).toHaveLength(2);
    expect(r.path[0]).toEqual({ lat: 48.85, lng: 2.35 });
  });

  test("les interdictions ne peuvent pas être levées par une option", async () => {
    const f = fakeFetch(ignRoute);
    await E.computeRoute({ lat: 48.85, lng: 2.35 }, { lat: 48.851, lng: 2.352 }, { avoidHighways: false }, f);
    expect(new URL(f.calls[0].url).searchParams.get("constraints")).toContain("type_autoroutier");
  });

  test.each([
    [{ nature: "Type autoroutier", cpx_numero: "N88" }],
    [{ nature: "Route à 2 chaussées", cpx_classement_administratif: "Autoroute" }],
    [{ name: { nature: "Type autoroutier", cpx_numero: "A23" } }],
  ])("un tronçon interdit renvoyé par l'IGN fait refuser l'itinéraire : %j", async (attributes) => {
    const route = { ...ignRoute, portions: [{ steps: [{ ...ignRoute.portions[0].steps[0], attributes }] }] };
    await expect(E.computeRoute({ lat: 48.85, lng: 2.35 }, { lat: 48.851, lng: 2.352 }, {}, fakeFetch(route)))
      .rejects.toThrow("Aucun itinéraire autorisé");
  });

  test("une route normale n'est pas refusée", () => {
    expect(E.isForbiddenFor50cc({ attributes: { nature: "Route à 1 chaussée", cpx_classement_administratif: "Départementale" } })).toBe(false);
    expect(E.isForbiddenFor50cc({ attributes: { nature: "Rond-point" } })).toBe(false);
  });

  test("une réponse sans tracé est une erreur (pas d'itinéraire inventé)", async () => {
    await expect(E.computeRoute({ lat: 1, lng: 1 }, { lat: 2, lng: 2 }, {}, fakeFetch({}))).rejects.toThrow("Aucun itinéraire");
    await expect(E.computeRoute({ lat: 1, lng: 1 }, { lat: 2, lng: 2 }, {}, fakeFetch({}, false))).rejects.toThrow("HTTP 500");
  });

  test("géocodage : adresse + code postal + département", async () => {
    const f = fakeFetch({ features: [{
      geometry: { coordinates: [2.290084, 49.897442] },
      properties: { label: "8 Boulevard du Port 80000 Amiens", name: "8 Boulevard du Port", housenumber: "8",
        street: "Boulevard du Port", postcode: "80000", city: "Amiens", context: "80, Somme, Hauts-de-France", id: "x", type: "housenumber" },
    }] });
    const [p] = await E.geocodeAddress("8 boulevard du port amiens", {}, f);
    expect(p.label).toBe("8 Boulevard du Port 80000 Amiens");
    expect(p.lat).toBeCloseTo(49.897442);
    const postal = p.addressComponents.find((c) => c.types.includes("postal_code"));
    expect(postal.long_name).toBe("80000");
    const dept = p.addressComponents.find((c) => c.types.includes("administrative_area_level_2"));
    expect(dept.short_name).toBe("80");
    expect(await E.geocodeAddress("ab", {}, f)).toEqual([]); // trop court : pas d'appel
    expect(f.calls).toHaveLength(1);
  });

  test("itinéraire 50 cc sécurité (BRouter) : virages et rond-point traduits en étapes, réglages dans l'adresse", async () => {
    const coords = [[4.2, 45.37, 500], [4.201, 45.37, 500], [4.202, 45.37, 500], [4.202, 45.371, 500], [4.203, 45.371, 500]];
    const f = fakeFetch({ features: [{ geometry: { coordinates: coords },
      properties: { "track-length": "320", voicehints: [[2, 2, 0, 100, -87], [3, 13, 2, 80, 120]] } }] });
    const r = await E.computeRoute({ lat: 45.37, lng: 4.2 }, { lat: 45.371, lng: 4.203 },
      { brouterUrl: "https://api.test/brouter", nuit: true, aDeux: true }, f);
    expect(f.calls).toHaveLength(1); // pas d'appel IGN
    expect(f.calls[0].url).toMatch(/^https:\/\/api\.test\/brouter\?lonlats=4\.2,45\.37\|4\.203,45\.371&profile=mon50cc-securite/);
    expect(f.calls[0].url).toContain("profile:nuit=1&profile:a_deux=1");
    expect(r.distanceMeters).toBe(320);
    expect(r.path).toHaveLength(5);
    expect(r.steps.map((s) => s.instructions)).toEqual(["Partez", "Tournez à gauche", "Au rond-point, prenez la 2e sortie"]);
    expect(r.steps[1].maneuver).toBe("turn-left");
    expect(r.steps[2].maneuver).toBe("roundabout-right");
    expect(r.durationSec).toBe(Math.round(320 / (45 / 3.6))); // 45 km/h
  });

  test("vélo : notre profil vélo, durée de BRouter (côtes comprises) ; en panne, repli annoncé", async () => {
    const o = { lat: 45.37, lng: 4.2 }, d = { lat: 45.371, lng: 4.203 };
    const opts = { mode: "BICYCLING", brouterUrl: "https://api.test/brouter", nuit: true, aDeux: true };
    const trajet = (extra) => fakeFetch({ features: [{ geometry: { coordinates: [[4.2, 45.37], [4.203, 45.371]] },
      properties: { "track-length": "19600", voicehints: [], ...extra } }] });
    const f = trajet({ "total-time": "5340" });
    const r = await E.computeRoute(o, d, opts, f);
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0].url).toContain("&profile=mon50cc-velo&");
    expect(f.calls[0].url).not.toContain("profile:"); // nuit et à deux : réglages du profil scooter seulement
    expect(r.durationSec).toBe(5340);
    expect((await E.computeRoute(o, d, opts, trajet({}))).durationSec).toBe(Math.round(19600 / (20 / 3.6)));

    const ign = { distance: 1000, geometry: { coordinates: [[4.2, 45.37], [4.21, 45.37]] }, portions: [] };
    const panne = async (url) => (url.includes("/brouter") ? { ok: false, status: 500 } : { ok: true, status: 200, json: async () => ign });
    expect((await E.computeRoute(o, d, opts, panne)).repliSecurite).toBe(true);
  });

  test("nids-de-poule signalés : contournés par BRouter sans être interdits, 100 au plus", async () => {
    const f = fakeFetch({ features: [{ geometry: { coordinates: [[4.2, 45.37], [4.203, 45.371]] }, properties: { "track-length": "320", voicehints: [] } }] });
    const go = (eviter) => E.computeRoute({ lat: 45.37, lng: 4.2 }, { lat: 45.371, lng: 4.203 }, { brouterUrl: "https://api.test/brouter", eviter }, f);
    await go([{ lat: 45.6505, lng: 4.2765 }, { lat: 45.6542, lng: 4.2736 }]);
    // lng,lat,rayon,poids : sans le poids, BRouter interdit la zone (23 km de détour pour un trou sur un pont)
    expect(f.calls[0].url).toMatch(/&nogos=4\.27650,45\.65050,30,20\|4\.27360,45\.65420,30,20$/);
    await go([]);
    expect(f.calls[1].url).not.toContain("nogos");
    await go(Array.from({ length: 150 }, (_, i) => ({ lat: 45 + i / 100, lng: 4 })));
    expect(f.calls[2].url.split("|").length - 1).toBe(100); // 1 entre départ et arrivée, 99 entre les trous
  });

  test("BRouter en panne ou sans trajet : repli sur l'itinéraire IGN (autoroutes toujours interdites)", async () => {
    const ign = { distance: 1000, geometry: { coordinates: [[4.2, 45.37], [4.21, 45.37]] }, portions: [] };
    for (const brouter of [{ ok: false, status: 500, json: async () => ({}) }, { ok: true, status: 200, json: async () => ({}) }]) {
      const calls = [];
      const f = async (url) => { calls.push(String(url)); return url.includes("/brouter") ? brouter : { ok: true, status: 200, json: async () => ign }; };
      const r = await E.computeRoute({ lat: 45.37, lng: 4.2 }, { lat: 45.37, lng: 4.21 }, { brouterUrl: "https://api.test/brouter" }, f);
      expect(r.engine).toBeUndefined();
      expect(r.repliSecurite).toBe(true); // l'écran prévient que ce n'est pas l'itinéraire sécurité
      expect(r.distanceMeters).toBe(1000);
      expect(calls[1]).toContain("data.geopf.fr/navigation/itineraire");
      expect(decodeURIComponent(calls[1])).toContain("autoroute");
    }
  });

  describe("départ ou arrivée sur un bout de rue isolé", () => {
    const o = { lat: 45.37, lng: 4.2 }, d = { lat: 45.76468, lng: 4.83331 };
    const trajet = { features: [{ geometry: { coordinates: [[4.2, 45.37], [4.83, 45.76]] }, properties: { "track-length": "70000", voicehints: [] } }] };
    const ign = { distance: 1000, geometry: { coordinates: [[4.2, 45.37], [4.83, 45.76]] }, portions: [] };
    const essai = async (cause, passeAu) => {
      const demandes = [];
      const f = async (url) => {
        if (!url.includes("/brouter")) return { ok: true, status: 200, json: async () => ign };
        demandes.push(url.match(/lonlats=([^&]+)/)[1].split("|").map((x) => x.split(",").map(Number)));
        return demandes.length === passeAu ? { ok: true, status: 200, json: async () => trajet } : { ok: false, status: 400, text: async () => cause };
      };
      return { r: await E.computeRoute(o, d, { brouterUrl: "https://api.test/brouter" }, f), demandes };
    };

    test("arrivée isolée : 80 m plus loin, l'itinéraire sécurité est gardé", async () => {
      const { r, demandes } = await essai("target island detected for section 0", 3);
      expect(r.engine).toBe("brouter");
      expect(r.repliSecurite).toBeUndefined();
      expect(demandes).toHaveLength(3);
      for (const [dep, arr] of demandes.slice(1)) {
        expect(dep).toEqual([4.2, 45.37]);
        expect(E.distanceMeters({ lat: arr[1], lng: arr[0] }, d)).toBeCloseTo(80, -1);
      }
    });

    test("départ isolé : c'est le départ qui bouge", async () => {
      const { r, demandes } = await essai("no track found at pass=0", 5);
      expect(r.engine).toBe("brouter");
      expect(demandes[4][1]).toEqual([4.83331, 45.76468]);
      expect(E.distanceMeters({ lat: demandes[4][0][1], lng: demandes[4][0][0] }, o)).toBeCloseTo(80, -1);
    });

    test("aucun côté ne passe, ou autre erreur : repli annoncé, sans insister", async () => {
      const rien = await essai("no track found at pass=0", 99);
      expect(rien.r.repliSecurite).toBe(true);
      expect(rien.demandes).toHaveLength(5);
      const autre = await essai("operation killed by thread-priority-watchdog", 99);
      expect(autre.r.repliSecurite).toBe(true);
      expect(autre.demandes).toHaveLength(1);
    });

    test("échec lent (trajet vraiment impossible) : pas de nouvel essai", async () => {
      const heure = jest.spyOn(Date, "now");
      let t = 0;
      heure.mockImplementation(() => (t += 4000));
      try {
        const { r, demandes } = await essai("no track found at pass=0", 99);
        expect(r.repliSecurite).toBe(true);
        expect(demandes).toHaveLength(1);
      } finally {
        heure.mockRestore();
      }
    });
  });

  test("long trajet (Aurec → Paris) : BRouter a plus de 10 s pour répondre, puis repli IGN", async () => {
    jest.useFakeTimers();
    try {
      let signal;
      const ign = { distance: 1000, geometry: { coordinates: [[4.2, 45.37], [2.37, 48.85]] }, portions: [] };
      const f = (url, opts) => (url.includes("/brouter")
        ? new Promise((_, reject) => { signal = opts.signal; signal.addEventListener("abort", () => reject(new Error("abort"))); })
        : Promise.resolve({ ok: true, status: 200, json: async () => ign }));
      const p = E.computeRoute({ lat: 45.37, lng: 4.2005 }, { lat: 48.8532, lng: 2.3692 }, { brouterUrl: "https://api.test/brouter" }, f);
      jest.advanceTimersByTime(20000); // BRouter a mis 18,6 s pour ce trajet (02/12/2026)
      expect(signal.aborted).toBe(false);
      jest.advanceTimersByTime(40000); // délai accordé pour 400 km : 58 s
      expect(signal.aborted).toBe(true);
      expect((await p).distanceMeters).toBe(1000);
    } finally {
      jest.useRealTimers();
    }
  });

  describe("hors de France : Valhalla seul", () => {
    const encode6 = (pts) => { // polyline précision 6 (format Valhalla)
      let la = 0, lo = 0, out = "";
      const enc = (v) => { v = v < 0 ? ~(v << 1) : v << 1; let s = ""; while (v >= 0x20) { s += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; } return s + String.fromCharCode(v + 63); };
      for (const [lat, lng] of pts) { const a = Math.round(lat * 1e6), b = Math.round(lng * 1e6); out += enc(a - la) + enc(b - lo); la = a; lo = b; }
      return out;
    };
    const bruxelles = { lat: 50.8467, lng: 4.3525 };
    const anvers = { lat: 51.2194, lng: 4.4025 };
    const valhalla = { trip: { summary: { length: 0.3 }, legs: [{
      shape: encode6([[50.8467, 4.3525], [50.8467, 4.3535], [50.8477, 4.3535]]),
      maneuvers: [
        { type: 1, instruction: "Partez vers l'est.", length: 0.1, begin_shape_index: 0, end_shape_index: 1, street_names: ["Rue Neuve"] },
        { type: 15, instruction: "Tournez à gauche.", length: 0.2, begin_shape_index: 1, end_shape_index: 2 },
      ] }] } };

    test("enSuisse : toute la Suisse, villes de la frontière comprises ; pas les villes françaises voisines", () => {
      const suisses = { Berne: [46.948, 7.447], Genève: [46.204, 6.143], Meyrin: [46.234, 6.08], Vallorbe: [46.712, 6.378],
        Boncourt: [47.495, 7.015], Bâle: [47.56, 7.589], Lausanne: [46.52, 6.632], Nyon: [46.383, 6.239], Sion: [46.233, 7.36], Lugano: [46.004, 8.951] };
      const autres = { Aurec: [45.37, 4.2], Annecy: [45.899, 6.129], Thonon: [46.37, 6.48], Evian: [46.401, 6.59], Chamonix: [45.923, 6.87],
        Gex: [46.333, 6.058], Pontarlier: [46.906, 6.355], Belfort: [47.638, 6.863], Mulhouse: [47.75, 7.335], Bruxelles: [50.85, 4.35], Luxembourg: [49.61, 6.13] };
      const dedans = (villes) => Object.keys(villes).filter((v) => E.enSuisse({ lat: villes[v][0], lng: villes[v][1] }));
      expect(dedans(suisses)).toEqual(Object.keys(suisses));
      expect(dedans(autres)).toEqual([]);
    });

    test("enFrance : Aurec, Paris, Ajaccio oui ; Bruxelles, Genève, Luxembourg non", () => {
      for (const p of [{ lat: 45.37, lng: 4.2 }, { lat: 48.85, lng: 2.35 }, { lat: 41.92, lng: 8.74 }, { lat: 43.3, lng: 5.37 }, { lat: 48.58, lng: 7.75 }]) expect(E.enFrance(p)).toBe(true);
      for (const p of [bruxelles, { lat: 46.2, lng: 6.15 }, { lat: 49.61, lng: 6.13 }, { lat: 46.95, lng: 7.45 }]) expect(E.enFrance(p)).toBe(false);
    });

    test("enFrance : chaque ville du bon côté de la frontière, même tout près", () => {
      const etranger = { Poperinge: [50.856, 2.726], Ypres: [50.852, 2.891], Messines: [50.76, 2.9], "Comines-Warneton": [50.769, 3.0], Menin: [50.794, 3.167], Mouscron: [50.744, 3.214], Tournai: [50.606, 3.388], Chimay: [50.036, 4.321], Couvin: [50.052, 4.496], Arlon: [49.683, 5.817] };
      const france = { Dunkerque: [51.034, 2.377], Tourcoing: [50.724, 3.161], Lille: [50.63, 3.06], Maubeuge: [50.278, 3.973], Givet: [50.138, 4.825], Longwy: [49.52, 5.76], Strasbourg: [48.58, 7.75], Pontarlier: [46.906, 6.355], Annemasse: [46.194, 6.237], Chamonix: [45.924, 6.87] };
      const dedans = (villes) => Object.keys(villes).filter((v) => E.enFrance({ lat: villes[v][0], lng: villes[v][1] }));
      expect(dedans(etranger)).toEqual([]);
      expect(dedans(france)).toEqual(Object.keys(france));
    });

    test("hors de France avec BRouter : BRouter d'abord (profil sécurité, cartes BE/LU/CH) ; s'il échoue, Valhalla du pays", async () => {
      const coords = [[4.3525, 50.8467, 20], [4.4025, 51.2194, 20]];
      const brouter = { features: [{ geometry: { coordinates: coords }, properties: { "track-length": "57000", voicehints: [] } }] };
      const opts = { brouterUrl: "https://api.test/brouter", valhallaUrl: "https://api.test" };
      const bon = fakeFetch(brouter);
      const r = await E.computeRoute(bruxelles, anvers, opts, bon);
      expect(bon.calls).toHaveLength(1);
      expect(bon.calls[0].url).toContain("/brouter?");
      expect(r.engine).toBe("brouter");
      const calls = [];
      const f = async (url) => { calls.push(String(url)); return String(url).includes("/brouter") ? { ok: false, status: 400, json: async () => ({}) } : { ok: true, status: 200, json: async () => valhalla }; };
      const v = await E.computeRoute(bruxelles, anvers, opts, f);
      expect(v.engine).toBe("valhalla");
      expect(calls.some((c) => c.includes("data.geopf.fr"))).toBe(false); // jamais l'IGN hors de France
    });

    test("trajet belge : Valhalla en scooter 45 km/h, aucun appel IGN", async () => {
      const f = fakeFetch(valhalla);
      const r = await E.computeRoute(bruxelles, anvers, { valhallaUrl: "https://api.test" }, f);
      expect(f.calls).toHaveLength(1);
      const u = f.calls[0].url;
      expect(u).toMatch(/^https:\/\/api\.test\/valhalla\/be\/route\?json=/);
      const req = JSON.parse(decodeURIComponent(u.split("json=")[1]));
      expect(req.costing).toBe("motor_scooter"); // jamais « auto » : il roule sur autoroute
      expect(req.costing_options.motor_scooter.top_speed).toBe(45);
      expect(r.engine).toBe("valhalla");
      expect(r.path).toHaveLength(3);
      expect(r.steps.map((s) => s.maneuver)).toEqual(["straight", "turn-left"]);
      expect(r.steps[0].road).toBe("Rue Neuve");
      expect(r.distanceMeters).toBe(300);
    });

    test("Valhalla en panne : erreur, jamais de repli (l'IGN ne couvre pas, un serveur public ne sait pas exclure les autoroutes)", async () => {
      const calls = [];
      const f = async (url) => { calls.push(String(url)); return { ok: false, status: 503, json: async () => ({}) }; };
      await expect(E.computeRoute(bruxelles, anvers, { valhallaUrl: "https://api.test" }, f)).rejects.toThrow(/Valhalla HTTP 503/);
      expect(calls).toHaveLength(1);
    });

    test("chaque pays a son Valhalla ; d'un pays à l'autre : refusé", async () => {
      const f = fakeFetch(valhalla);
      await E.computeRoute({ lat: 46.2, lng: 6.15 }, { lat: 46.95, lng: 7.45 }, { valhallaUrl: "https://api.test" }, f);
      expect(f.calls[0].url).toContain("api.test/valhalla/ch/route?json=");
      await expect(E.computeRoute(bruxelles, { lat: 46.2, lng: 6.15 }, { valhallaUrl: "https://api.test" }, f)).rejects.toThrow(/même pays/);
      expect(f.calls).toHaveLength(1);
    });

    test("trajet à cheval sur la frontière : refusé sans appel réseau ; en France rien ne change", async () => {
      const f = fakeFetch(valhalla);
      await expect(E.computeRoute({ lat: 45.37, lng: 4.2 }, bruxelles, { valhallaUrl: "https://api.test" }, f)).rejects.toThrow(/Aucun itinéraire/);
      expect(f.calls).toHaveLength(0);
      const g = fakeFetch({ features: [{ geometry: { coordinates: [[4.2, 45.37, 1], [4.203, 45.371, 1]] }, properties: { "track-length": "320", voicehints: [] } }] });
      await E.computeRoute({ lat: 45.37, lng: 4.2 }, { lat: 45.371, lng: 4.203 }, { brouterUrl: "https://api.test/brouter", valhallaUrl: "https://api.test" }, g);
      expect(g.calls[0].url).toContain("/brouter?");
    });
  });

  describe("hors de France : pays servis et recherche d'adresse Photon", () => {
    const photon = { features: [{ geometry: { coordinates: [4.3525, 50.8467] },
      properties: { osm_id: 42, name: "Manneken-Pis", street: "Rue de l'Étuve", housenumber: "1", postcode: "1000", city: "Bruxelles", country: "Belgique", countrycode: "BE" } }] };
    const bxl = { lat: 50.85, lng: 4.35 };
    const opts = { photonUrl: "https://api.test", near: bxl };

    test("paysServi : Bruxelles, Luxembourg, Genève oui ; Paris, Aurec et le vide non", () => {
      expect(E.paysServi(bxl).code).toBe("be");
      expect(E.paysServi({ lat: 49.61, lng: 6.13 }).code).toBe("lu");
      expect(E.paysServi({ lat: 46.2, lng: 6.15 }).code).toBe("ch");
      expect(E.paysServi({ lat: 48.85, lng: 2.35 })).toBeNull();
      expect(E.paysServi({ lat: 45.37, lng: 4.2 })).toBeNull();
      expect(E.paysServi(null)).toBeNull();
    });

    test("recherche en Belgique : notre Photon (biais sur la position) ; ni nos autres pays ni l'IGN ne reçoivent la position", async () => {
      const f = selon((u) => (u.includes("/api/v1/adresses") || u.includes("geopf") ? { features: [] } : photon));
      const r = await E.geocodeAddress("manneken", opts, f);
      expect(f.calls.filter((c) => c.url.includes("50.85"))).toHaveLength(2); // Photon et registre belges
      expect(f.calls.filter((c) => c.url.includes("/photon/"))[0].url).toMatch(/^https:\/\/api\.test\/photon\/be\/api\?q=manneken&limit=5&lang=fr&lat=50\.85&lon=4\.35$/);
      expect(r[0]).toMatchObject({ lat: 50.8467, lng: 4.3525, label: "Manneken-Pis, Rue de l'Étuve 1, 1000 Bruxelles, Belgique", placeId: "42" });
      const s = await E.completeAddress("manneken", opts, selon((u) => (u.includes("/api/v1/adresses") || u.includes("geopf") ? { features: [] } : photon)));
      expect(s).toEqual([{ label: r[0].label, lat: 50.8467, lng: 4.3525 }]);
    });

    test("depuis Tournai : Bruxelles et non une chaussée, Lille en France et non le Lille belge plus lointain, rue française trouvée", async () => {
      const lieu = (name, type, lng, lat, plus) => ({ geometry: { coordinates: [lng, lat] }, properties: { name, label: name, type, ...plus } });
      const f = async (url) => {
        const u = new URL(url);
        const q = u.searchParams.get("q");
        let features = [];
        if (u.pathname === "/photon/be/api") {
          if (u.searchParams.has("lat")) features = [lieu("Chaussée de Bruxelles", "street", 3.4, 50.6)];
          else if (q === "Bruxelles") features = [lieu("Bruxelles", "city", 4.35, 50.85)];
          else if (q === "Lille") features = [lieu("Lille", "city", 4.82, 51.24, { country: "Belgique" })];
        } else if (u.hostname === "data.geopf.fr") {
          if (u.searchParams.get("type") === "municipality") features = q === "Lille" ? [lieu("Lille", "municipality", 3.06, 50.63, { postcode: "59000" })] : [];
          else features = [lieu("Rue Nationale 59000 Lille", "street", 3.05, 50.63), lieu("Rue sans rapport", "street", 1, 45)];
        }
        return { ok: true, json: async () => ({ features }) };
      };
      const o = { photonUrl: "https://api.test", near: { lat: 50.606, lng: 3.388 } };
      expect((await E.geocodeAddress("Bruxelles", o, f))[0].name).toBe("Bruxelles");
      for (const q of ["Lille", "Lille 59000"]) expect((await E.completeAddress(q, o, f))[0].label).toBe("Lille, 59000");
      expect((await E.geocodeAddress("rue Nationale Lille", o, f)).map((x) => x.label)).toEqual(["Rue Nationale 59000 Lille", "Chaussée de Bruxelles"]);
      // IGN en panne : la liste locale reste
      const panne = async (url) => { if (url.includes("geopf")) throw new Error("coupé"); return f(url); };
      expect((await E.geocodeAddress("rue Nationale Lille", o, panne)).map((x) => x.label)).toEqual(["Chaussée de Bruxelles"]);
    });

    test("adresse la plus proche en Belgique : /photon/reverse", async () => {
      const f = fakeFetch(photon);
      const r = await E.reverseGeocode(bxl, f, { photonUrl: "https://api.test" });
      expect(f.calls[0].url).toMatch(/^https:\/\/api\.test\/photon\/be\/reverse\?lat=50\.85&lon=4\.35&limit=1&lang=fr$/);
      expect(r).toHaveLength(1);
    });

    test("Arlon (Belgique, dans le rectangle du Luxembourg) : si le Luxembourg n'a pas de route, la Belgique prend le relais", async () => {
      const f = async (url) => (String(url).includes("/valhalla/lu/")
        ? { ok: false, status: 400, json: async () => ({}) }
        : { ok: true, status: 200, json: async () => ({ trip: { summary: { length: 1 }, legs: [{ shape: "????", maneuvers: [] }] } }) });
      const r = await E.computeRoute({ lat: 49.68, lng: 5.81 }, { lat: 50.0, lng: 5.72 }, { valhallaUrl: "https://api.test" }, f);
      expect(r.engine).toBe("valhalla");
    });

    test("depuis la France : adresse introuvable à l'IGN ou score faible → on interroge les Photon des trois pays", async () => {
      for (const ign of [{ features: [] }, { features: [{ geometry: { coordinates: [2, 48] }, properties: { label: "Rue Neuve, Paris", score: 0.3 } }] }]) {
        const calls = [];
        const f = async (url) => { calls.push(String(url)); return { ok: true, status: 200, json: async () => (String(url).includes("geopf") ? ign : String(url).includes("/api/v1/adresses") ? { features: [] } : photon) }; };
        const r = await E.geocodeAddress("rue neuve bruxelles", { photonUrl: "https://api.test", near: { lat: 45.37, lng: 4.2 } }, f);
        expect(calls.filter((c) => c.includes("/photon/")).sort().map((c) => c.split("/")[4])).toEqual(["be", "ch", "lu"]);
        expect(r.some((p) => p.placeId === "42")).toBe(true);
      }
      // Bonne réponse IGN : Photon n'est pas dérangé
      const calls = [];
      const f = async (url) => { calls.push(String(url)); return { ok: true, status: 200, json: async () => ({ features: [{ geometry: { coordinates: [4.2, 45.37] }, properties: { label: "Rue de la Paix, Aurec", score: 0.95 } }] }) }; };
      await E.geocodeAddress("rue de la paix aurec", { photonUrl: "https://api.test" }, f);
      expect(calls).toHaveLength(1);
    });

    test("« Liege 4000 » : code postal étranger ou accent oublié, la ville belge passe devant les « Liège » de France", async () => {
      const ville = { geometry: { coordinates: [5.5706, 50.6451] }, properties: { osm_id: 1, name: "Liège", type: "city", postcode: "4000", country: "Belgique" } };
      const rues = ["Le Liège, 37460", "rue de Liège, 64000 Pau", "Rue de Liege, 54000 Nancy"];
      const f = async (u) => ({
        ok: true,
        json: async () =>
          u.includes("/photon/be/") ? { features: [ville] }
          : u.includes("/completion") ? { results: rues.map((fulltext) => ({ fulltext, x: 1.1, y: 47.2 })) }
          : u.includes("data.geopf.fr") && !u.includes("type=municipality") ? { features: rues.map((label) => ({ geometry: { coordinates: [1.1, 47.2] }, properties: { label, name: label, type: "street", score: 0.7 } })) }
          : { features: [] },
      });
      const o = { photonUrl: "https://api.test", near: { lat: 50.72, lng: 3.16 } };
      for (const q of ["Liege 4000", "4000 Liège", "Liege", "Liège"]) {
        expect([q, (await E.completeAddress(q, o, f))[0].label]).toEqual([q, "Liège, 4000, Belgique"]);
        expect([q, (await E.geocodeAddress(q, o, f))[0].name]).toEqual([q, "Liège"]);
      }
      // Code postal français (5 chiffres) : rien ne change
      expect((await E.completeAddress("Liege 37460", o, f))[0].label).toBe("Le Liège, 37460");
    });

    test("« Bruxelles 1000 » : grande ville sans code postal dans Photon, retrouvée depuis la France comme en Belgique", async () => {
      const ville = { geometry: { coordinates: [4.3517, 50.8466] }, properties: { osm_id: 1, name: "Bruxelles", type: "city", country: "Belgique" } };
      const gare = { geometry: { coordinates: [4.357, 50.845] }, properties: { osm_id: 2, name: "Bruxelles-Central", type: "house", postcode: "1000", city: "Bruxelles" } };
      const f = async (url) => {
        const u = new URL(url);
        const features = !u.pathname.startsWith("/photon/be/") ? [] : u.searchParams.get("q") === "Bruxelles" ? [ville] : [gare];
        return { ok: true, json: async () => ({ features, results: [] }) };
      };
      for (const near of [{ lat: 50.72, lng: 3.16 }, bxl]) {
        const o = { photonUrl: "https://api.test", near };
        expect((await E.geocodeAddress("Bruxelles 1000", o, f)).map((x) => x.name)).toEqual(["Bruxelles", "Bruxelles-Central"]);
        expect((await E.completeAddress("1000 Bruxelles", o, f))[0].label).toBe("Bruxelles, Belgique");
      }
    });

    test("Luxembourg depuis Metz : « Esch sur Alzette » sans tirets et « L-4040 » trouvent la ville", async () => {
      const ville = { geometry: { coordinates: [5.98, 49.495] }, properties: { osm_id: 1, name: "Esch-sur-Alzette", type: "city", country: "Luxembourg" } };
      const rue = { geometry: { coordinates: [6.16, 49.36] }, properties: { name: "Route d'Esch sur Alzette", label: "Route d'Esch sur Alzette 57100 Thionville", type: "street", score: 0.7 } };
      const f = async (url) => {
        const u = new URL(url);
        const features = u.pathname === "/photon/lu/api" ? (/\d/.test(u.searchParams.get("q")) ? [] : [ville]) : u.hostname === "data.geopf.fr" && !u.searchParams.has("type") ? [rue] : [];
        return { ok: true, json: async () => ({ features, results: ["a", "b", "c"].map((fulltext) => ({ fulltext, x: 6, y: 49 })) }) };
      };
      const o = { photonUrl: "https://api.test", near: { lat: 49.12, lng: 6.18 } };
      for (const q of ["Esch sur Alzette", "L-4040 Esch-sur-Alzette", "Esch-sur-Alzette L4040"]) {
        expect([q, (await E.geocodeAddress(q, o, f))[0].name]).toEqual([q, "Esch-sur-Alzette"]);
        expect([q, (await E.completeAddress(q, o, f))[0].label]).toEqual([q, "Esch-sur-Alzette, Luxembourg"]);
      }
    });

    test("Mouscron tapé depuis Tourcoing : la ville belge passe devant les rues françaises du même nom", async () => {
      const ville = { features: [{ geometry: { coordinates: [3.2142, 50.7436] }, properties: { osm_id: 1920616, name: "Mouscron - Moeskroen", type: "city", country: "Belgique", countrycode: "BE" } }] };
      const rue = { name: "Rue de Mouscron", label: "Rue de Mouscron 59200 Tourcoing", type: "street", score: 0.7 };
      const mk = (calls) => async (url) => {
        calls.push(String(url));
        const u = String(url);
        const json = u.includes("/api/v1/adresses") ? { features: [] } : u.includes("/photon/be/") ? ville : u.includes("/photon/") ? { features: [] }
          : u.includes("/completion") ? { results: [{ fulltext: "Rue de Mouscron, 59200 Tourcoing", x: 3.19, y: 50.73 }] }
          : { features: u.includes("type=municipality") ? [] : [{ geometry: { coordinates: [3.19, 50.73] }, properties: rue }] };
        return { ok: true, status: 200, json: async () => json };
      };
      const o = { photonUrl: "https://api.test", near: { lat: 50.72, lng: 3.16 } };
      const c1 = [];
      const r = await E.geocodeAddress("Mouscron", o, mk(c1));
      expect(r[0].placeId).toBe("1920616");
      expect(r[1].label).toContain("Tourcoing");
      const c2 = [];
      const s = await E.completeAddress("Mouscron", o, mk(c2));
      expect(s[0]).toMatchObject({ lat: 50.7436, lng: 3.2142 });
      expect(s.some((x) => x.label.includes("Tourcoing"))).toBe(true);
      // Une adresse (chiffre ou plus de 2 mots) ou une commune française : Photon n'est pas dérangé
      for (const q of ["8 rue de Mouscron", "rue de la paix aurec"]) {
        const c = [];
        await E.geocodeAddress(q, o, mk(c));
        expect(c.some((u) => u.includes("/photon/"))).toBe(false);
      }
      const c3 = [];
      const lille = async (url) => { c3.push(String(url)); return { ok: true, status: 200, json: async () => ({ features: [{ geometry: { coordinates: [3.06, 50.63] }, properties: { name: "Lille", label: "Lille", type: "municipality", score: 0.9 } }] }) }; };
      await E.geocodeAddress("Lille", o, lille);
      expect(c3.some((u) => u.includes("/photon/"))).toBe(false);
    });

    test("en France ou sans photonUrl : l'IGN comme avant", async () => {
      for (const o of [{ photonUrl: "https://api.test", near: { lat: 45.37, lng: 4.2 } }, { near: bxl }, { photonUrl: "https://api.test", near: { lat: 48.85, lng: 2.35 } }]) {
        const f = fakeFetch({ features: [] });
        await E.geocodeAddress("rue de la paix", o, f);
        expect(f.calls[0].url).toContain("data.geopf.fr/geocodage/search");
      }
    });
  });

  describe("adresses officielles d'abord, Photon pour les villes et les lieux", () => {
    const bxl = { lat: 50.85, lng: 4.35 };
    const opts = { photonUrl: "https://api.test", near: bxl };
    const officielle = { geometry: { coordinates: [4.3676, 50.8466] },
      properties: { osm_id: "be:777", street: "Rue de la Loi", housenumber: "16", postcode: "1000", city: "Bruxelles", countrycode: "BE" } };
    const rueDePhoton = { geometry: { coordinates: [4.37, 50.85] },
      properties: { osm_id: 5, osm_key: "highway", street: "Rue de la Loi", housenumber: "16", postcode: "1000", city: "Bruxelles", country: "Belgique" } };
    const lieu = { geometry: { coordinates: [4.36, 50.84] }, properties: { osm_id: 6, name: "Maison de la Loi", type: "house", city: "Bruxelles", country: "Belgique" } };

    test("Rue de la Loi 16 : l'adresse officielle d'abord, la rue de Photon écartée, le lieu gardé", async () => {
      const f = selon((u) => (u.includes("/api/v1/adresses/be") ? { features: [officielle] } : u.includes("/api/v1/adresses") ? { features: [] } : { features: [rueDePhoton, lieu] }));
      const r = await E.geocodeAddress("Rue de la Loi 16 Bruxelles", opts, f);
      expect(r.map((x) => x.placeId)).toEqual(["be:777", "6"]);
      expect(f.calls.some((c) => /\/api\/v1\/adresses\/be\?q=Rue\+de\+la\+Loi\+16\+Bruxelles&limit=5&lat=50\.85&lon=4\.35$/.test(c.url))).toBe(true);
      const s = await E.completeAddress("Rue de la Loi 16 Bruxelles", opts, f);
      expect(s[0].lat).toBe(50.8466);
      expect(s).toHaveLength(2);
    });

    test("Mouscron depuis Tourcoing : ville de Photon, puis adresses officielles, aucune rue de Photon", async () => {
      const ville = { geometry: { coordinates: [3.2142, 50.7436] }, properties: { osm_id: 1920616, name: "Mouscron", type: "city", country: "Belgique" } };
      const f = selon((u) => (u.includes("/api/v1/adresses/be") ? { features: [officielle] }
        : u.includes("/api/v1/adresses") ? { features: [] }
          : u.includes("/photon/be/") ? { features: [rueDePhoton, ville] } : u.includes("/photon/") ? { features: [] }
            : u.includes("/completion") ? { results: [] } : { features: [] }));
      const r = await E.geocodeAddress("Mouscron", { photonUrl: "https://api.test", near: { lat: 50.72, lng: 3.16 } }, f);
      expect(r.map((x) => x.placeId)).toEqual(["1920616", "be:777"]);
    });

    test.each([
      ["réponse vide", () => ({ features: [] })],
      ["503", () => ({ status: 503 })],
      ["429", () => ({ status: 429 })],
      ["réseau coupé", () => new Error("réseau")],
      ["JSON invalide", () => null],
    ])("registres indisponibles (%s) : Photon répond seul, rues comprises", async (_nom, panne) => {
      const f = selon((u) => (u.includes("/api/v1/adresses") ? panne() : { features: [rueDePhoton, lieu] }));
      const r = await E.geocodeAddress("rue de la loi 16", opts, f);
      expect(r.map((x) => x.placeId)).toEqual(["5", "6"]);
      const s = await E.completeAddress("rue de la loi 16", opts, f);
      expect(s).toHaveLength(2);
    });

    test("Photon en panne : les adresses officielles répondent seules ; les deux en panne : l'erreur de Photon", async () => {
      const f = selon((u) => (u.includes("/api/v1/adresses") ? { features: [officielle] } : { status: 500 }));
      expect((await E.geocodeAddress("rue de la loi 16", opts, f)).map((x) => x.placeId)).toEqual(["be:777"]);
      const g = selon((u) => (u.includes("/api/v1/adresses") ? { features: [] } : { status: 500 }));
      await expect(E.geocodeAddress("rue de la loi 16", opts, g)).rejects.toThrow("HTTP 500");
    });

    test("sans photonUrl ou en France : aucun appel aux registres", async () => {
      for (const o of [{ near: bxl }, { photonUrl: "https://api.test", near: { lat: 48.85, lng: 2.35 } }]) {
        // IGN convaincant (score élevé) : ni Photon ni les registres ne sont dérangés
        const f = selon(() => ({ features: [{ geometry: { coordinates: [2.35, 48.85] }, properties: { label: "Rue de la Paix, Paris", score: 0.95 } }], results: [{ fulltext: "Rue de la Paix, Paris", x: 2.35, y: 48.85 }, { fulltext: "Rue de la Paix, Lyon", x: 4.8, y: 45.7 }, { fulltext: "Rue de la Paix, Nice", x: 7.2, y: 43.7 }] }));
        await E.geocodeAddress("rue de la paix", o, f);
        await E.completeAddress("rue de la paix", o, f);
        expect(f.calls.some((c) => c.url.includes("/api/v1/adresses"))).toBe(false);
      }
    });

    // fetch dont on mesure la concurrence sur les registres
    const mesure = (rep) => {
      const st = { enCours: 0, max: 0, registres: [] };
      const f = async (url) => {
        const u = String(url);
        const reg = u.includes("/api/v1/adresses/");
        if (reg) { st.registres.push(u.split("/adresses/")[1].slice(0, 2)); st.enCours++; st.max = Math.max(st.max, st.enCours); await new Promise((r) => setTimeout(r, 5)); st.enCours--; }
        const r = rep(u);
        if (r instanceof Error) throw r;
        if (r && r.status) return { ok: false, status: r.status, json: async () => ({}) };
        return { ok: true, status: 200, json: async () => r };
      };
      f.st = st;
      return f;
    };
    const france = { photonUrl: "https://api.test", near: { lat: 45.37, lng: 4.2 } };
    const faible = (u) => u.includes("geopf");

    test("depuis la France (IGN faible) : un seul registre à la fois, arrêt au premier qui répond, rues de Photon écartées", async () => {
      const f = mesure((u) => (faible(u) ? { features: [] } : u.includes("/api/v1/adresses/be") ? { features: [officielle] }
        : u.includes("/api/v1/adresses") ? { features: [] } : { features: [rueDePhoton, lieu] }));
      const r = await E.geocodeAddress("rue de la loi 16 bruxelles", france, f);
      expect(f.st.max).toBe(1);
      expect(f.st.registres).toEqual(["lu", "be"]); // lu vide, be répond : ch n'est pas appelé
      expect(r.map((x) => x.placeId)).toContain("be:777");
      expect(r.some((x) => x.placeId === "5")).toBe(false);
    });

    test("depuis la France : un registre en 503 ou en panne laisse la main au suivant ; tous vides : Photon et IGN seuls", async () => {
      const f = mesure((u) => (faible(u) ? { features: [] } : u.includes("/adresses/lu") ? { status: 503 } : u.includes("/adresses/be") ? new Error("réseau")
        : u.includes("/adresses/ch") ? { features: [officielle] } : { features: [lieu] }));
      const r = await E.geocodeAddress("rue de la loi 16 bruxelles", france, f);
      expect(f.st.registres).toEqual(["lu", "be", "ch"]);
      expect(f.st.max).toBe(1);
      expect(r.map((x) => x.placeId)).toContain("be:777");
      const g = mesure((u) => (faible(u) ? { features: [] } : u.includes("/api/v1/adresses") ? { features: [] } : { features: [rueDePhoton] }));
      const v = await E.geocodeAddress("rue de la loi 16 bruxelles", france, g);
      expect(g.st.registres).toEqual(["lu", "be", "ch"]);
      expect(v.map((x) => x.placeId)).toContain("5"); // Photon seul, rues comprises
    });

    test("depuis la France : un mot long de la saisie absent des résultats de l'IGN (Wetstraat, Hollerich) → registres interrogés malgré un score élevé", async () => {
      const ign = { features: [{ geometry: { coordinates: [2.3, 48.8] }, properties: { label: "Rue de Bruxelles, 62164 Ambleteuse", name: "Rue de Bruxelles", score: 0.8 } }] };
      for (const q of ["Wetstraat 16 Bruxelles", "rue de Hollerich"]) {
        const f = mesure((u2) => (faible(u2) ? ign : u2.includes("/api/v1/adresses") ? { features: [] } : { features: [] }));
        await E.geocodeAddress(q, france, f);
        expect(f.st.registres.length).toBeGreaterThan(0);
      }
    });

    test("depuis la France : IGN convaincant ou saisie courte sans ville trouvée ailleurs : aucun appel aux registres", async () => {
      const ign = { features: [{ geometry: { coordinates: [4.2, 45.37] }, properties: { label: "Rue de la Paix, Aurec", score: 0.95 } }] };
      const f = mesure(() => ign);
      await E.geocodeAddress("rue de la paix aurec", france, f);
      expect(f.st.registres).toEqual([]);
      for (const q of ["lidl", "rue de"]) {
        const g = mesure((u) => (u.includes("/photon/") ? { features: [lieu] } : u.includes("/completion") ? { results: [] } : { features: [{ geometry: { coordinates: [4.2, 45.37] }, properties: { label: q, name: q, type: "street", score: 0.8 } }] }));
        await E.geocodeAddress(q, france, g);
        expect(g.st.registres).toEqual([]);
      }
    });

    test("Photon : un lieu nommé avec numéro de rue est gardé, une adresse pure ou une rue est écartée", async () => {
      const poi = { geometry: { coordinates: [4.35, 50.85] }, properties: { osm_id: 8, osm_key: "tourism", name: "Manneken-Pis", street: "Rue de l'Étuve", housenumber: "1", city: "Bruxelles" } };
      const pure = { geometry: { coordinates: [4.36, 50.85] }, properties: { osm_id: 9, osm_key: "place", street: "Rue de la Loi", housenumber: "16", city: "Bruxelles" } };
      const f = selon((u) => (u.includes("/api/v1/adresses/be") ? { features: [officielle] } : u.includes("/api/v1/adresses") || u.includes("geopf") ? { features: [] } : { features: [poi, pure, rueDePhoton, lieu] }));
      const r = await E.geocodeAddress("manneken", opts, f);
      expect(r.map((x) => x.placeId)).toEqual(["be:777", "8", "6"]);
    });

    test("placeId accepte les identifiants de registre « be:123 »", async () => {
      const f = selon(() => ({ features: [officielle] }));
      const r = await E.geocodeAddress("rue de la loi 16", opts, f);
      expect(r[0]).toMatchObject({ placeId: "be:777", adresse: true });
    });
  });

  test("géocodage : la commune passe devant une rue du même nom (Saint-Flour, Cantal, pas l'Ardèche)", async () => {
    const feat = (name, type, lng) => ({ geometry: { coordinates: [lng, 45] }, properties: { name, label: name, type } });
    const f = fakeFetch({ features: [feat("Saint Flour", "locality", 4.85), feat("Saint-Flour", "municipality", 3.07), feat("Saint-Flour-l'Étang", "municipality", 3.5)] });
    const places = await E.geocodeAddress("saint flour", {}, f);
    expect(places.map((p) => p.lng)).toEqual([3.07, 4.85, 3.5]);
  });

  test("autocomplétion : x/y IGN convertis en lat/lng", async () => {
    const f = fakeFetch({ status: "OK", results: [{ fulltext: "Place Bellecour, 69002 Lyon", x: 4.831662, y: 45.757597 }] });
    const items = await E.completeAddress("place bellecour", {}, f);
    expect(items).toEqual([{ label: "Place Bellecour, 69002 Lyon", lat: 45.757597, lng: 4.831662 }]);
  });

  test("autocomplétion : les grandes communes d'abord, sans doublon (Clermont-Ferrand)", async () => {
    const town = (name, postcode, population) => ({ geometry: { coordinates: [3, 45] }, properties: { name, postcode, population } });
    const f = async (url) => ({
      ok: true,
      json: async () => url.includes("/search")
        ? { features: [town("Clermont", "60600", 10564), town("Clermont-Ferrand", "63000", 146351), town("Montclar", "04140", 9e5)] }
        : { results: [{ fulltext: "Clermont, 60600", x: 2.4, y: 49.4 }, { fulltext: "Clermont, 72140 Crissé", x: 0, y: 48 }] },
    });
    const items = await E.completeAddress("clermont", {}, f);
    expect(items.map((i) => i.label)).toEqual(["Clermont-Ferrand, 63000", "Clermont, 60600", "Clermont, 72140 Crissé"]);
  });
});

test("délai BRouter : un très long trajet attend plus que les 60 s du serveur, un court reste bref", async () => {
  const delais = [];
  const vrai = global.setTimeout;
  const espion = jest.spyOn(global, "setTimeout").mockImplementation((fn, ms) => { delais.push(ms); return vrai(fn, 0); });
  const f = async () => { throw new Error("réseau"); };
  const M = loadEngine();
  for (const fin of [{ lat: 51.174, lng: 3.212 }, { lat: 45.37, lng: 4.21 }]) {
    await M.computeRoute({ lat: 45.367, lng: 4.199 }, fin, { brouterUrl: "https://api.test/brouter" }, f).catch(() => {});
  }
  espion.mockRestore();
  expect(delais[0]).toBe(65000);
  expect(Math.max(...delais.slice(1).filter((x) => x < 20000))).toBeLessThan(11000);
});

describe("gares officielles (fichier /data/gares.json)", () => {
  const gares = [
    ["be", "Namur", "Namen", "", 50.4689, 4.8622],
    ["be", "Liège-Guillemins", "Luik-Guillemins", "", 50.6245, 5.5667],
    ["ch", "Bern Wankdorf", "", "Bern", 46.962, 7.466],
    ["ch", "Bern", "", "Bern", 46.949, 7.439],
  ];
  const rue = { geometry: { coordinates: [2.35, 48.85] }, properties: { label: "Gare de Lyon, 75012 Paris", name: "Gare de Lyon", type: "street", score: 0.9 } };
  const reponses = (fichier) => selon((u2) => (u2.startsWith("/data/gares.json") ? fichier : u2.includes("/completion") ? { results: [] } : u2.includes("geopf") ? { features: [rue] } : { features: [] }));
  const depuisParis = { near: { lat: 48.85, lng: 2.35 } };

  test("« gare de … » : la gare officielle en tête, accents et second nom compris", async () => {
    const M = loadEngine();
    for (const [q, nom] of [["gare de Namur", "Namur"], ["gare de liege", "Liège-Guillemins"], ["station Namen", "Namur"], ["Bahnhof Bern", "Bern"]]) {
      const r = await M.geocodeAddress(q, depuisParis, reponses(gares));
      expect(r[0].name).toBe(nom);
      const s = await M.completeAddress(q, depuisParis, reponses(gares));
      expect(s[0].label).toContain(nom);
    }
  });

  test("sans le mot gare, rien ne s'ajoute ; « Gare de Lyon » reste à l'IGN", async () => {
    const M = loadEngine();
    for (const q of ["Namur", "gare", "Gare de Lyon"]) {
      const r = await M.geocodeAddress(q, depuisParis, reponses(gares));
      expect(r.filter((x) => x.type === "gare")).toEqual([]);
    }
  });

  test("le nom tapé passe d'abord, et une rue française du même mot ne cache pas la gare", async () => {
    const M = loadEngine();
    const liste = [
      ["ch", "Gümligen", "", "Muri bei Bern", 46.93, 7.5], ["ch", "Bern", "", "Bern", 46.949, 7.439],
      ["be", "Bruxelles-Luxembourg", "", "", 50.838, 4.373], ["lu", "Luxembourg, Gare Centrale", "", "", 49.6, 6.134],
    ];
    const rueLux = { geometry: { coordinates: [4.3, 44.0] }, properties: { label: "Rue du Luxembourg, 30140 Anduze", name: "Rue du Luxembourg", type: "street", score: 0.8 } };
    const f = selon((u2) => (u2.startsWith("/data/gares.json") ? liste : u2.includes("geopf") ? { features: [rueLux] } : { features: [] }));
    expect((await M.geocodeAddress("Bahnhof Bern", {}, f))[0].name).toBe("Bern");
    expect((await M.geocodeAddress("gare de Luxembourg", depuisParis, f))[0].name).toBe("Luxembourg, Gare Centrale");
  });

  test("fichier absent : la recherche marche comme avant, puis se recharge", async () => {
    const M = loadEngine();
    const r = await M.geocodeAddress("gare de Namur", depuisParis, reponses({ status: 404 }));
    expect(r.map((x) => x.name)).toEqual(["Gare de Lyon"]);
    expect((await M.geocodeAddress("gare de Namur", depuisParis, reponses(gares)))[0].name).toBe("Namur");
  });

  test("en Belgique, la gare de Photon est remplacée par la gare officielle", async () => {
    const M = loadEngine();
    const photon = { geometry: { coordinates: [4.862, 50.469] }, properties: { osm_id: 3, osm_value: "station", name: "Namur", city: "Namur" } };
    const f = selon((u2) => (u2.startsWith("/data/gares.json") ? gares : u2.includes("/photon/") ? { features: [photon] } : { features: [] }));
    const r = await M.geocodeAddress("gare Namur", { photonUrl: "https://api.test", near: { lat: 50.46, lng: 4.86 } }, f);
    expect(r.map((x) => x.placeId)).toEqual(["gare:be:0"]);
  });
});
