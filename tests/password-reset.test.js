/**
 * @jest-environment node
 *
 * Mot de passe oublié (23/11/2026) : lien à usage unique, 1 heure, règle des nouveaux mots de passe,
 * anciennes sessions coupées, anciens mots de passe toujours acceptés à la connexion.
 */
const { createSovereignApp } = require("../sovereign-core/server/index");
const { createMemoryStore } = require("../sovereign-core/server/store-memory");
const { hashPassword } = require("../sovereign-core/server/crypto-auth");
const { createResetLink, newPasswordError } = require("../sovereign-core/server/password-reset");

const UID = "00000000-0000-4000-8000-0000000000a1";
const BANNED = "00000000-0000-4000-8000-0000000000a2";
const EMAIL = "pilote@mon50cc.internal";
const OLD = "azerty12"; // trop simple pour la nouvelle règle : doit rester accepté à la connexion
const NEW = "Abcdefgh!?";

const MAIL_UID = "00000000-0000-4000-8000-0000000000a3";
const envois = [];
const mailer = { sendResetLink: async (email, url) => { envois.push({ email, url }); } };

let app, baseUrl, store;
const post = async (route, body, token) => {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const r = await fetch(`${baseUrl}${route}`, { method: "POST", headers, body: JSON.stringify(body || {}) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const tokenOf = (link) => link.url.split("#token=")[1];

beforeAll(async () => {
  store = createMemoryStore({ users: [
    { uid: UID, email: EMAIL, username: "Pilote", passwordHash: hashPassword(OLD) },
    { uid: BANNED, email: "banni@mon50cc.internal", username: "Banni", passwordHash: "!", isBanned: true },
    { uid: MAIL_UID, email: "vrai@exemple.fr", username: "AvecMail", passwordHash: hashPassword(OLD) },
  ] });
  app = createSovereignApp({ store, smsClient: null, authMaxAttempts: 100, mailer });
  await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${app.server.address().port}/api/v1`;
});
afterAll(() => new Promise((resolve) => app.server.close(resolve)));

describe("Règle des nouveaux mots de passe", () => {
  test.each([
    ["mon chat dort", true], // une phrase, sans majuscule ni symbole
    ["Scooter2026!", true],
    ["vkzpqrtm", true], // 8 caractères
    ["vkzpqrt", false], // 7
    ["12345678", false], // suites
    ["azertyuiop", false],
    ["aaaaaaaaaa", false], // presque toujours le même caractère
    ["12121212", false],
    ["MotDePasse", false], // trop connus, même avec majuscule, accent, chiffres ou symbole final
    ["Soleil2026!", false],
    ["!!motdepasse2026!?", false],
    ["Chérie1234", false],
    ["mon50ccetmoi", false],
    [`mon chat dort ${"b".repeat(260)}`, false], // au-delà de la limite du hachage
    [null, false],
  ])("%s", (password, ok) => {
    expect(newPasswordError(password) === null).toBe(ok);
  });

  test("son pseudo ou son e-mail, même suivi de chiffres, est refusé à l'inscription", async () => {
    const inscrire = (password) => post("/auth/register", { email: "zebulon.vert@example.com", username: "Zébulon43", password });
    for (const mdp of ["zebulon43", "Zebulon43!", "zebulon2026!!", "zebulon.vert", "zebulon.vert@example.com"]) {
      const r = await inscrire(mdp);
      expect(r.status).toBe(400);
      expect(r.body.error).toMatch(/trop facile à deviner/);
    }
    expect((await inscrire("zebulon")).body.error).toMatch(/au moins 8 caractères/);
    expect((await inscrire("zebulon aime la pluie")).status).toBe(201);
  });
});

describe("Adresses @mon50cc.internal réservées au pseudo (audit du 18/12/2026)", () => {
  // Sinon un inconnu prend « victime@mon50cc.internal » et reçoit le lien demandé pour ce pseudo
  test("inscription et changement d'e-mail refusés avec l'adresse interne d'un autre pseudo", async () => {
    const inscrire = (email, username) => post("/auth/register", { email, username, password: NEW });
    expect((await inscrire("victime@mon50cc.internal", "intrus")).status).toBe(400);
    const ok = await inscrire("Nouveau@mon50cc.internal", "Nouveau");
    expect(ok.status).toBe(201);
    const r = await fetch(`${baseUrl}/rgpd/account`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${ok.body.token}` },
      body: JSON.stringify({ email: "victime@mon50cc.internal", currentPassword: NEW }),
    });
    expect(r.status).toBe(400);
  });
});

describe("Lien de mot de passe oublié", () => {
  test("compte inconnu ou banni : pas de lien", async () => {
    expect(await createResetLink(store, "personne")).toBeNull();
    expect(await createResetLink(store, "Banni")).toBeNull();
    expect(await createResetLink(store, "")).toBeNull();
  });

  test("un mot de passe refusé ne fait pas perdre le lien ; il sert ensuite une seule fois", async () => {
    const token = tokenOf(await createResetLink(store, "PILOTE"));
    expect((await post("/auth/reset-password", { token, password: "court" })).status).toBe(400);
    expect((await post("/auth/reset-password", { token, password: NEW })).status).toBe(200);
    expect((await post("/auth/reset-password", { token, password: "Zyxwvuts!?" })).status).toBe(400);
    expect((await post("/auth/login", { email: EMAIL, password: NEW })).status).toBe(200);
    expect((await post("/auth/login", { email: EMAIL, password: OLD })).status).toBe(401);
  });

  test("un nouveau lien annule le précédent ; un lien expiré ou inventé est refusé", async () => {
    const first = tokenOf(await createResetLink(store, EMAIL));
    const second = tokenOf(await createResetLink(store, EMAIL));
    expect((await post("/auth/reset-password", { token: first, password: NEW })).status).toBe(400);
    expect((await post("/auth/reset-password", { token: "f".repeat(64), password: NEW })).status).toBe(400);
    expect((await post("/auth/reset-password", { token: { $ne: 1 }, password: NEW })).status).toBe(400);
    expect(second).not.toBe(first);
    const expired = tokenOf(await createResetLink(store, EMAIL, Date.now() - 2 * 3600 * 1000));
    expect((await post("/auth/reset-password", { token: expired, password: NEW })).status).toBe(400);
  });

  test("les anciennes sessions ne se renouvellent plus, une nouvelle connexion oui", async () => {
    const before = (await post("/auth/login", { email: EMAIL, password: NEW })).body;
    await new Promise((resolve) => setTimeout(resolve, 1100)); // les jetons sont datés à la seconde
    const token = tokenOf(await createResetLink(store, EMAIL));
    expect((await post("/auth/reset-password", { token, password: "Nouveauxx!?" })).status).toBe(200);
    expect((await post("/auth/refresh", {}, before.refreshToken)).status).toBe(401);
    expect((await post("/auth/sos-token", {}, before.sosToken)).status).toBe(401);
    const alerte = { lat: 45.4, lng: 4.2, contacts: ["0612345678"] };
    expect((await post("/sos", alerte, before.sosToken)).status).toBe(401);
    const after = (await post("/auth/login", { email: EMAIL, password: "Nouveauxx!?" })).body;
    expect((await post("/auth/refresh", {}, after.refreshToken)).status).toBe(200);
    // Jeton neuf : accepté (503 = pas de service SMS dans ce test)
    expect((await post("/sos", alerte, after.sosToken)).status).toBe(503);
  });
});

describe("E-mail automatique « mot de passe oublié »", () => {
  const demander = async (identifier) => {
    const r = await post("/auth/forgot-password", { identifier });
    await new Promise((resolve) => setTimeout(resolve, 50)); // l'envoi suit la réponse
    return r;
  };

  test("connexion par pseudo ou par e-mail quand le compte a une vraie adresse", async () => {
    for (const email of ["vrai@exemple.fr", "avecmail", "avecmail@mon50cc.internal"]) {
      expect((await post("/auth/login", { email, password: OLD })).status).toBe(200);
    }
  });

  test("même réponse pour tous ; seul un compte avec une vraie adresse reçoit le lien", async () => {
    for (const id of ["personne", "x@exemple.fr", "Pilote", "Banni", "", null, { a: 1 }]) {
      expect(await demander(id)).toEqual({ status: 200, body: { ok: true } });
    }
    expect(envois).toEqual([]);
    expect(await demander("AVECMAIL")).toEqual({ status: 200, body: { ok: true } });
    expect(envois).toHaveLength(1);
    expect(envois[0].email).toBe("vrai@exemple.fr");
    const token = tokenOf(envois[0]);
    // Pseudo ou e-mail du compte refusés, sans perdre le lien
    expect((await post("/auth/reset-password", { token, password: "AvecMail2026!" })).status).toBe(400);
    expect((await post("/auth/reset-password", { token, password: "mon chat dort" })).status).toBe(200);
    expect((await post("/auth/login", { email: "AvecMail", password: "mon chat dort" })).status).toBe(200);
  });

  test("3 e-mails par heure et par compte au plus", async () => {
    for (let i = 0; i < 5; i++) await demander("vrai@exemple.fr");
    expect(envois).toHaveLength(3);
  });

  test("« bob » et « Bob » ne peuvent pas être deux comptes", async () => {
    const r = await post("/auth/register", { email: "autre@exemple.fr", username: "avecMAIL", password: "mon chat dort" });
    expect(r.status).toBe(409);
  });

  test("message : une adresse piégée reste un seul destinataire ; pas de mot de passe réglé, pas d'envoi", () => {
    const { mailerFromEnv, resetMessage } = require("../sovereign-core/server/mailer");
    expect(resetMessage("admin@mon50ccetmoi.com", "a,b@exemple.fr", "https://lien").to).toEqual({ name: "", address: "a,b@exemple.fr" });
    expect(mailerFromEnv({})).toBeNull();
  });
});
