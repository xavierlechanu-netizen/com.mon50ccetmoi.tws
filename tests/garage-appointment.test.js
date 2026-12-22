/**
 * @jest-environment jsdom
 *
 * Demande de rendez-vous au garage par Nexus Atlas (20/12/2026) : seulement les garages du réseau,
 * Nexus prépare, le pilote envoie, le garage confirme. Jamais « réservé ».
 */
const fs = require("fs");
const path = require("path");

const lire = (f) => fs.readFileSync(path.join(__dirname, "../src/js", f), "utf8");
const sansModules = (f) => lire(f).replace(/^import .*$/gm, "").replace(/^export default .*$/gm, "").replace(/^export /gm, "");

const { distanceMeters } = new Function(`${sansModules("geo-math.js")}; return { distanceMeters };`)();
const CONFIG = { SOVEREIGN: { API_URL: "https://api.test/api/v1" } };
const isGold = () => window.session?.isGold === true; // comme gold-gate.js
const A = new Function("CONFIG", "distanceMeters", "isGold",
  `${sansModules("garage-appointment.js")}; return { reachableGarages, parseAppointment, appointmentMessage, buildAppointmentCard, appointmentReply };`)(CONFIG, distanceMeters, isGold);

const TEMOIN = { name: "Garage Témoin", address: "1 rue du Test, 43200 Yssingeaux", phone: "04 00 00 00 01", email: "garage@example.com", lat: 45.14, lng: 4.12 };
const LOIN = { name: "Atelier Lointain", address: "2 rue du Test, 75001 Paris", phone: "01 00 00 00 00", email: null, lat: 48.85, lng: 2.48 };
const MUET = { name: "Garage Muet", address: "1 rue A, 43000 Le Puy", phone: null, email: null, lat: 45.04, lng: 3.88 };
const DIMANCHE = new Date(2026, 11, 20); // dimanche 20 décembre 2026
const MARDI = new Date(2026, 11, 22);
const lireDemande = (texte, { garages = [LOIN, TEMOIN, MUET], position, ...opts } = {}) =>
  A.parseAppointment(texte, { garages: A.reachableGarages(garages, position).map((r) => r.garage), today: DIMANCHE, ...opts });

beforeEach(() => { localStorage.clear(); document.body.replaceChildren(); delete window.session; });

describe("Ce que Nexus comprend de la phrase", () => {
  test("motif, jour et moment", () => {
    expect(lireDemande("prends rendez-vous à mon garage pour une vidange mardi matin"))
      .toMatchObject({ reason: "vidange", date: "2026-12-22", moment: "matin" });
    expect(lireDemande("rdv révision après-demain après-midi")).toMatchObject({ reason: "révision", date: "2026-12-22", moment: "après-midi" });
    expect(lireDemande("rdv demain pour mes freins")).toMatchObject({ reason: "freins", date: "2026-12-21", moment: "" });
  });

  test("« mardi » dit un mardi : le mardi suivant", () => {
    expect(lireDemande("rdv mardi", { today: MARDI }).date).toBe("2026-12-29");
  });

  test.each(["rdv mardi 29 décembre", "rdv le 29 décembre", "rdv mardi en huit", "rdv lundi ou mardi", "rdv dimanche 27", "rdv mardi de la semaine prochaine", "prends rendez-vous au garage"])(
    "« %s » : date laissée au pilote plutôt qu'une date fausse", (t) => expect(lireDemande(t).date).toBe(""));

  test("« mardi 14h » : 14h est une heure, pas une date", () => {
    expect(lireDemande("rdv mardi 14h").date).toBe("2026-12-22");
  });

  test("motif inconnu : laissé vide, jamais inventé", () => {
    expect(lireDemande("prends rendez-vous au garage").reason).toBe("");
  });
});

describe("Quel garage", () => {
  test("celui que le pilote nomme, sans tenir compte des accents", () => {
    expect(lireDemande("prends rdv chez garage temoin", { position: { lat: 48.85, lng: 2.48 } }).garage).toBe(TEMOIN);
  });

  test("sinon « mon garage » retenu sur le téléphone, sinon le plus proche", () => {
    const paris = { lat: 48.85, lng: 2.4 };
    expect(lireDemande("rdv à mon garage", { favorite: "Garage Témoin", position: paris }).garage).toBe(TEMOIN);
    expect(lireDemande("rdv à mon garage", { position: paris }).garage).toBe(LOIN);
    expect(lireDemande("rdv à mon garage", { position: { lat: 45.37, lng: 4.2 } }).garage).toBe(TEMOIN);
  });

  test("garage hors réseau : signalé, pas remplacé en silence", () => {
    for (const nom of ["Norauto", "Martin Motos", "Leclerc"]) expect(lireDemande(`prends rdv chez ${nom}`).unknown).toBe(true);
    expect(lireDemande("prends rdv chez mon garagiste").unknown).toBe(false);
    expect(lireDemande("prends rdv chez garage temoin").unknown).toBe(false);
  });

  test("garage sans téléphone ni e-mail : pas proposé", () => {
    expect(A.reachableGarages([LOIN, MUET, TEMOIN]).map((r) => r.garage)).toEqual([LOIN, TEMOIN]);
    expect(lireDemande("rdv", { garages: [MUET] }).garage).toBeNull();
  });
});

test("le message demande, il n'annonce jamais une réservation", () => {
  const m = A.appointmentMessage({ reason: "vidange", date: "2026-12-22", moment: "matin", vehicle: "Yamaha Jog" });
  expect(m).toContain("Pour : vidange");
  expect(m).toContain("Jour souhaité : mardi 22 décembre, matin");
  expect(m).toContain("Véhicule : Yamaha Jog");
  expect(m).not.toMatch(/réservé|confirmé/i);
  expect(A.appointmentMessage({ reason: "vidange", date: "2026-12-22", moment: "", vehicle: "" })).not.toContain("Véhicule");
});

describe("La carte affichée dans le chat", () => {
  const carte = (texte, garages = [TEMOIN, LOIN]) => {
    const c = A.buildAppointmentCard(lireDemande(texte, { garages }), A.reachableGarages(garages));
    document.body.append(c);
    return c;
  };
  const lien = (c, debut) => [...c.querySelectorAll("a")].find((a) => a.getAttribute("href").startsWith(debut) && !a.hidden);
  const clic = (a) => { const e = new MouseEvent("click", { bubbles: true, cancelable: true }); a.dispatchEvent(e); return e; };

  test("deux boutons : appeler et écrire, avec la demande déjà remplie", () => {
    const c = carte("prends rdv chez garage temoin pour une vidange mardi matin");
    expect(lien(c, "tel:").getAttribute("href")).toBe("tel:0400000001");
    const mail = new URL(lien(c, "mailto:").href);
    expect(mail.pathname).toBe("garage@example.com");
    expect(decodeURIComponent(mail.search)).toContain("Pour : vidange\r\nJour souhaité : mardi 22 décembre, matin");
    expect(c.textContent).toMatch(/rien n'est réservé tant que le garage n'a pas répondu/i);
  });

  test("garage sans e-mail : seul le bouton Appeler reste", () => {
    const c = carte("prends rdv chez atelier lointain pour une vidange mardi");
    expect(lien(c, "tel:")).toBeTruthy();
    expect(lien(c, "mailto:")).toBeFalsy();
  });

  test("changer de garage change le numéro et l'e-mail", () => {
    const c = carte("prends rdv chez atelier lointain pour une vidange mardi");
    const choix = c.querySelector("select[name=garage]");
    choix.value = String([...choix.options].findIndex((o) => o.textContent.startsWith("Garage Témoin")));
    choix.dispatchEvent(new Event("change", { bubbles: true }));
    expect(lien(c, "tel:").getAttribute("href")).toBe("tel:0400000001");
    expect(lien(c, "mailto:")).toBeTruthy();
  });

  test("il manque le motif ou le jour : Nexus le demande, l'e-mail ne part pas", () => {
    const c = carte("prends rdv chez garage temoin");
    expect(clic(lien(c, "mailto:")).defaultPrevented).toBe(true);
    expect(c.querySelector("[role=alert]").textContent).toMatch(/pour quoi/i);
    const motif = c.querySelector("input[name=reason]");
    motif.value = "freins";
    motif.dispatchEvent(new Event("input", { bubbles: true }));
    expect(clic(lien(c, "mailto:")).defaultPrevented).toBe(true);
    expect(c.querySelector("[role=alert]").textContent).toMatch(/jour/i);
  });

  test("le garage appelé devient « mon garage » sur ce téléphone", () => {
    const c = carte("prends rdv chez garage temoin");
    const tel = lien(c, "tel:");
    tel.addEventListener("click", (e) => e.preventDefault()); // jsdom ne sait pas téléphoner
    clic(tel);
    expect(localStorage.getItem("mon_garage")).toBe("Garage Témoin");
  });

  test("nom de garage piégé : affiché comme du texte", () => {
    const c = carte("rdv", [{ ...TEMOIN, name: '<img src=x onerror="alert(1)">' }]);
    expect(c.querySelector("img")).toBeNull();
  });
});

describe("La réponse dans le chat", () => {
  const liste = (garages, ok = true) => jest.fn().mockResolvedValue({ ok, json: async () => ({ garages }) });
  beforeEach(() => { window.session = { isGold: true }; });

  test("réservé aux comptes GOLD : sans GOLD, pas de formulaire ni de demande au serveur", async () => {
    for (const session of [undefined, { isGold: false }]) {
      window.session = session;
      const fetchFn = liste([TEMOIN]);
      const r = await A.appointmentReply("prends rendez-vous au garage", { fetchFn });
      expect(r.card).toBeUndefined();
      expect(r.text).toMatch(/compte GOLD/);
      expect(r.text).not.toMatch(/€|acheter|abonne/i); // l'appli du Play Store n'a pas le droit d'y renvoyer
      expect(fetchFn).not.toHaveBeenCalled();
    }
  });

  test("réseau vide : dit franchement, sans formulaire", async () => {
    const r = await A.appointmentReply("rdv", { fetchFn: liste([]) });
    expect(r.card).toBeUndefined();
    expect(r.text).toMatch(/aucun garage du réseau/i);
  });

  test("liste injoignable : pas la même chose que « aucun garage »", async () => {
    for (const fetchFn of [liste([], false), jest.fn().mockRejectedValue(new Error("hors ligne"))]) {
      const r = await A.appointmentReply("rdv", { fetchFn });
      expect(r.card).toBeUndefined();
      expect(r.text).toMatch(/connexion/i);
      expect(r.text).not.toMatch(/aucun garage/i);
    }
  });

  test("garage nommé hors réseau : on le dit avant de montrer les autres", async () => {
    const r = await A.appointmentReply("prends rdv chez Norauto", { fetchFn: liste([TEMOIN]) });
    expect(r.text).toMatch(/pas trouvé ce garage/i);
    expect(r.card).toBeTruthy();
  });

  test("seuls les garages du réseau sont demandés au serveur", async () => {
    const fetchFn = liste([TEMOIN]);
    expect((await A.appointmentReply("rdv", { fetchFn })).card).toBeTruthy();
    expect(fetchFn.mock.calls.map((c) => c[0])).toEqual(["https://api.test/api/v1/garages"]);
  });
});
