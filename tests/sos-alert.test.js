/**
 * @jest-environment node
 *
 * Alerte SOS de l'appli (src/js/sos-alert.js et app-ui.js) : plus jamais de faux « prévenus ».
 */
const fs = require("fs");
const path = require("path");

const SRC = path.join(__dirname, "../src/js");
const code = fs.readFileSync(path.join(SRC, "sos-alert.js"), "utf8").replace(/^export /gm, "");
// Même méthode que les autres tests du projet pour charger un module ES sans transpilation
// eslint-disable-next-line no-new-func
const M = new Function(`${code}; return { isFallImpact, fallConfirmed, mapLink, sosText, cleanNumbers, invalidContacts, hasBelgianContact, partialSend, smsHref, getSosPosition, sendSosAuto };`)();

const POS = { lat: 50.6292, lng: 3.0573, accuracy: 12 };

describe("Détection de chute : pas d'alerte pour un téléphone posé, jamais de chute ignorée dans le doute", () => {
  const CHOC = { x: 50, y: 0, z: 0 };
  const now = 1_000_000;
  test("secousse à l'arrêt, GPS récent : pas d'alerte", () => {
    expect(M.isFallImpact(CHOC, { lastGpsFixAt: now - 2000, lastRidingAt: now - 60000, now })).toBe(false);
  });
  test("choc juste après avoir roulé : alerte", () => {
    expect(M.isFallImpact(CHOC, { lastGpsFixAt: now - 2000, lastRidingAt: now - 5000, now })).toBe(true);
  });
  test("pas de GPS récent (tunnel, GPS coupé) : alerte par prudence", () => {
    expect(M.isFallImpact(CHOC, { lastGpsFixAt: now - 60000, lastRidingAt: now - 120000, now })).toBe(true);
    expect(M.isFallImpact(CHOC, { now })).toBe(true);
  });
  test("mouvement normal : pas d'alerte", () => {
    expect(M.isFallImpact({ x: 12, y: 3, z: 9 }, { now })).toBe(false);
    expect(M.isFallImpact(null, { now })).toBe(false);
  });
  // Audit du 12/12/2026 : un téléphone sans vitesse (Wi-Fi…) passait pour « à l'arrêt », un choc de 8 G était ignoré
  test("position sans vitesse : elle ne compte pas comme un GPS récent", () => {
    const appCore = fs.readFileSync(path.join(SRC, "app-core.js"), "utf8");
    const majs = appCore.match(/^.*window\.lastGpsFixAt = .*$/gm);
    expect(majs).toEqual(["  if (Number.isFinite(position.coords.speed)) window.lastGpsFixAt = Date.now();"]);
  });
});

// Faux déclenchements signalés par Xavier sur iPhone le 14/12/2026 : en posant le téléphone et sur la route
describe("Détection de chute : faux déclenchements sur iPhone", () => {
  const CHOC = { x: 50, y: 0, z: 0 };
  const now = 10_000_000;
  // Chaîne complète : choc, puis vérification 8 s plus tard avec le dernier relevé GPS en mouvement
  const alerte = (gps, movingFixAt = 0) => M.isFallImpact(CHOC, { ...gps, now }) && M.fallConfirmed(now, movingFixAt);

  test("téléphone posé à la maison, GPS ancien, aucun trajet depuis 1 h : pas d'alerte", () => {
    expect(alerte({ lastGpsFixAt: now - 5 * 60000, lastRidingAt: now - 3600000 })).toBe(false);
  });
  test("nid-de-poule en roulant : le GPS montre qu'on roule encore après le choc, pas d'alerte", () => {
    expect(alerte({ lastGpsFixAt: now - 1000, lastRidingAt: now - 1000 }, now + 6000)).toBe(false);
  });
  test("vraie chute en roulant : arrêt après le choc, alerte", () => {
    expect(alerte({ lastGpsFixAt: now - 1000, lastRidingAt: now - 1000 }, now + 1000)).toBe(true);
  });
  test("nid-de-poule puis vraie chute 3 s après : vérifié depuis le dernier choc, alerte", () => {
    // Dernier relevé en mouvement 2 s après la chute (vitesse qui retombe), arrêt ensuite
    expect(M.fallConfirmed(now + 3000, now + 5000)).toBe(true);
  });
  test("vraie chute dans un tunnel (GPS perdu pendant le trajet) : alerte", () => {
    expect(alerte({ lastGpsFixAt: now - 60000, lastRidingAt: now - 90000 })).toBe(true);
  });
  test("GPS jamais reçu : alerte par prudence", () => {
    expect(alerte({})).toBe(true);
  });
  test("l'appli attend la vérification avant d'afficher l'écran de chute", () => {
    const appUi = fs.readFileSync(path.join(SRC, "app-ui.js"), "utf8");
    expect(appUi).toMatch(/setTimeout\(\(\) => \{[^}]*fallConfirmed\(shockAt, window\.lastMovingFixAt\)[^}]*triggerFallAlert\(\)/);
    const core = fs.readFileSync(path.join(SRC, "app-core.js"), "utf8");
    expect(core).toMatch(/window\.lastMovingFixAt = /);
  });
});

describe("Contenu de l'alerte", () => {
  test("lien de carte et texte avec la vraie position", () => {
    expect(M.mapLink(POS)).toBe("https://www.openstreetmap.org/?mlat=50.62920&mlon=3.05730#map=17/50.62920/3.05730");
    expect(M.sosText(POS, "fall")).toMatch(/peut-être chuté.*mlat=50\.62920.*112/);
    expect(M.sosText(POS, "manual")).toMatch(/j'ai besoin d'aide\./);
    expect(M.sosText(null)).toMatch(/n'a pas pu être obtenue/);
  });

  test("lien SMS pré-rempli, syntaxe Android et iPhone", () => {
    const text = "Aide 112";
    expect(M.smsHref(["06 12 34 56 78", "07-12-34-56-78"], text, "Android")).toBe("sms:0612345678,0712345678?body=Aide%20112");
    expect(M.smsHref(["0612345678", "0712345678"], text, "iPhone")).toBe("sms:/open?addresses=0612345678,0712345678&body=Aide%20112");
    expect(M.smsHref(["0612345678"], text, "iPhone")).toBe("sms:0612345678&body=Aide%20112");
    expect(M.cleanNumbers(["06 12", "", null, "0612345678", "0612345678"])).toEqual(["0612345678"]);
  });
});

describe("Position", () => {
  test("position récente de l'appli utilisée telle quelle", async () => {
    const win = { currentPosition: { lat: 1, lng: 2, timestamp: Date.now() } };
    await expect(M.getSosPosition({ win })).resolves.toMatchObject({ lat: 1, lng: 2 });
  });

  test("sinon nouvelle mesure GPS, et null si elle échoue", async () => {
    const ok = { navigator: { geolocation: { getCurrentPosition: (s) => s({ coords: { latitude: 3, longitude: 4, accuracy: 9 } }) } } };
    await expect(M.getSosPosition({ win: ok })).resolves.toEqual({ lat: 3, lng: 4, accuracy: 9 });
    const ko = { navigator: { geolocation: { getCurrentPosition: (s, e) => e(new Error("refus")) } } };
    await expect(M.getSosPosition({ win: ko })).resolves.toBeNull();
  });

  test("vieille position et GPS muet : envoyée avec son âge, jamais comme actuelle", async () => {
    const win = {
      currentPosition: { lat: 1, lng: 2, accuracy: 9, timestamp: Date.now() - 30 * 60000 },
      navigator: { geolocation: { getCurrentPosition: (s, e) => e(new Error("tunnel")) } },
    };
    const pos = await M.getSosPosition({ win });
    expect(pos).toEqual({ lat: 1, lng: 2, accuracy: 9, ageMin: 30 });
    expect(M.sosText(pos)).toMatch(/dernière position connue \(il y a 30 min\)/);
    const client = { token: "t", sendSos: jest.fn(async () => ({ sent: 1 })) };
    await M.sendSosAuto({ position: pos, contacts: ["0612345678"] }, { client });
    expect(client.sendSos.mock.calls[0][0].ageMin).toBe(30);
  });
});

describe("Envoi automatique : succès seulement si le serveur le confirme", () => {
  const contacts = ["0612345678"];

  test("serveur pas encore branché : sent = 0 et raison claire", async () => {
    const r = await M.sendSosAuto({ position: POS, contacts, kind: "fall" }, { client: undefined });
    expect(r).toEqual({ sent: 0, reason: expect.stringMatching(/pas encore en service/) });
  });

  test("serveur branché mais téléphone sans jeton : rien n'est tenté, raison claire", async () => {
    const client = { token: null, sosToken: null, sendSos: jest.fn() };
    const r = await M.sendSosAuto({ position: POS, contacts, kind: "fall" }, { client });
    expect(r).toEqual({ sent: 0, reason: expect.stringMatching(/pas activé sur ce téléphone/) });
    expect(client.sendSos).not.toHaveBeenCalled();
  });

  test("le jeton SOS seul suffit (session expirée depuis longtemps)", async () => {
    const client = { token: null, sosToken: "sos", sendSos: async (a) => ({ sent: a.contacts.length }) };
    await expect(M.sendSosAuto({ position: POS, contacts, kind: "manual" }, { client })).resolves.toEqual({ sent: 1 });
  });

  test("serveur qui confirme : sent = nombre de SMS acceptés", async () => {
    const client = { token: "t", sendSos: async (a) => ({ sent: a.contacts.length }) };
    await expect(M.sendSosAuto({ position: POS, contacts, kind: "fall" }, { client })).resolves.toEqual({ sent: 1 });
  });

  test("serveur en erreur : sent = 0, jamais un faux succès", async () => {
    const client = { token: "t", sendSos: async () => { throw new Error("L'envoi des SMS a échoué. Appelez le 112."); } };
    const r = await M.sendSosAuto({ position: POS, contacts, kind: "fall" }, { client });
    expect(r.sent).toBe(0);
    expect(r.reason).toMatch(/112/);
  });

  test("nouvel essai utile après une panne de réseau ou du serveur, jamais après un refus", async () => {
    const essai = (e) => M.sendSosAuto({ position: POS, contacts }, { client: { token: "t", sendSos: async () => { throw e; } } });
    expect(await essai(new TypeError("Failed to fetch"))).toEqual({ sent: 0, reason: "Pas de connexion au serveur.", retry: true });
    expect((await essai(Object.assign(new Error("panne"), { status: 502 }))).retry).toBe(true);
    expect((await essai(Object.assign(new Error("trop d'alertes"), { status: 429 }))).retry).toBe(false);
  });

  test("sans position : l'alerte part quand même ; sans ange gardien : rien", async () => {
    const client = { token: "t", sendSos: jest.fn(async () => ({ sent: 1 })) };
    expect((await M.sendSosAuto({ position: POS, contacts: [] }, { client })).sent).toBe(0);
    expect(client.sendSos).not.toHaveBeenCalled();
    expect((await M.sendSosAuto({ position: null, contacts, kind: "fall", id: "7" }, { client })).sent).toBe(1);
    expect(client.sendSos).toHaveBeenCalledWith({ contacts, kind: "fall", id: "7" });
  });
});

describe("Plus de fausses promesses dans l'appli", () => {
  test("un seul SMS pour deux anges gardiens : ce n'est pas un succès", () => {
    expect(M.partialSend(1, ["0612345678", "0798765432"])).toBe(true);
    expect(M.partialSend(2, ["0612345678", "0798765432"])).toBe(false);
    expect(M.partialSend(1, ["0612345678", "06 12 34 56 78"])).toBe(false);
  });

  const appUi = fs.readFileSync(path.join(SRC, "app-ui.js"), "utf8");
  test("ni position fictive, ni « notifiés » sans confirmation, ni « secours prévenus »", () => {
    expect(appUi).not.toMatch(/GPS Coord \(Simulated\)/);
    expect(appUi).not.toMatch(/sendemergencysos/i);
    expect(appUi).not.toMatch(/notifiés par SMS/);
    expect(appUi).not.toMatch(/secours seront prévenus/);
    expect(appUi).toMatch(/auto\.sent > 0/);
  });
});

test("contacts : seuls les mobiles français passent, les champs vides sont ignorés", () => {
  expect(M.invalidContacts(["06 72 00 00 00", "+33 7 12 34 56 78", ""])).toEqual([]);
  expect(M.invalidContacts(["067200000", "0412345678"])).toEqual(["067200000", "0412345678"]);
});

test("contact belge repéré, quelle que soit l'écriture", () => {
  expect(M.hasBelgianContact(["06 72 00 00 00", "+32 470 12 34 56"])).toBe(true);
  expect(M.hasBelgianContact(["0032470123456"])).toBe(true);
  expect(M.hasBelgianContact(["0672000000", "+33672000032", ""])).toBe(false);
});
