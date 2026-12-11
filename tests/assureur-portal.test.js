/**
 * Parcours complet du portail assureur (src/assureur.html + src/js/assureur.js), avec le serveur
 * souverain simulé : connexion, entreprise (SIREN), recherche du dossier et aperçu.
 * Vente des rapports fermée : aucune offre ni paiement sur la page (11/12/2026).
 */
const fs = require("fs");
const path = require("path");

const SRC = path.resolve(__dirname, "../src");
const read = (f) => fs.readFileSync(path.join(SRC, f), "utf8");

const BODY = read("assureur.html")
  .match(/<body>([\s\S]*)<\/body>/)[1]
  .replace(/<script[\s\S]*?<\/script>/g, "");

// Modules ESM (navigateur) : on retire imports et "export" pour les évaluer ici
const REPORTS = read("js/insurer-reports.js").replace(/^export (const|function) /gm, "$1 ");
const PORTAL = read("js/assureur.js").replace(/^import[\s\S]*?from\s+"[^"]+";\s*$/gm, "");
// Comptes (comptes-core.js), interrupteur sur "FIREBASE" comme en production aujourd'hui
const COMPTES = read("js/comptes-core.js").replace(/^export /gm, "");
const { createComptes, comptesErrorMessage } =
  // eslint-disable-next-line no-new-func
  new Function(`${COMPTES}; return { createComptes, comptesErrorMessage };`)();

const CODE = "LITIGE-AB2C-D3EF-GH4J-K5LM";
const USER = { uid: "insurer9", email: "expert@assureur.fr" };
const AXA = { registered: true, name: "ASSUREUR TEST SA", siren: "123456789" };

const $ = (id) => document.getElementById(id);
const visible = (id) => !$(id).hidden;
const flush = () => jest.advanceTimersByTimeAsync(0);

function setup({ profile = AXA, preview } = {}) {
  document.body.innerHTML = BODY;
  const actions = {};
  let authCallback = () => {};

  const auth = {
    currentUser: null,
    onAuthStateChanged: (cb) => { authCallback = cb; },
    signInWithEmailAndPassword: jest.fn(async () => {
      auth.currentUser = USER;
      authCallback(USER);
    }),
    signOut: jest.fn(async () => {
      auth.currentUser = null;
      authCallback(null);
    }),
  };

  // Serveur souverain : dossier inconnu ou expiré = 404
  const notFound = Object.assign(new Error("Dossier introuvable ou expiré."), { status: 404 });
  const authFetch = jest.fn(async (name, opts = {}) => {
    if (name === "getInsurerProfile") return profile;
    if (name === "registerInsurerProfile") return { name: "ENTREPRISE VÉRIFIÉE", siren: opts.body.siren };
    if (name === "getLitigationCase") {
      if (!preview || opts.query.code !== CODE) throw notFound;
      return preview;
    }
    throw new Error(`appel inattendu : ${name}`);
  });

  const comptes = createComptes({ mode: "FIREBASE", firebaseAuth: auth, sovereign: null });
  new Function("registerAction", "authFetch", "comptes", "onAuthChange", "comptesErrorMessage",
    `${REPORTS}\n${PORTAL}`)(
    (name, fn) => { actions[name] = fn; }, authFetch,
    comptes, (cb) => comptes.onAuthChange(cb), comptesErrorMessage,
  );
  authCallback(null); // Firebase signale l'état de connexion au chargement

  return { actions, auth, authFetch };
}

async function signIn(ctx) {
  $("insurer-email").value = USER.email;
  $("insurer-password").value = "mot-de-passe";
  await ctx.actions.authenticateInsurer();
  await flush();
}

async function search(ctx, code = CODE) {
  $("input-case-code").value = code;
  await ctx.actions.searchCase();
  await flush();
}

const PREVIEW = {
  caseCode: CODE,
  impactAt: "2026-11-07T17:42:00.000Z",
  signedByUnit: true,
  frameCount: 600,
  paid: false,
};
beforeEach(() => jest.useFakeTimers({ now: new Date("2026-11-08T10:00:00Z") }));
afterEach(() => jest.useRealTimers());

describe("Connexion", () => {
  test("déconnecté : seul l'écran de connexion est visible", () => {
    setup();
    expect(visible("login-screen")).toBe(true);
    expect(visible("portal-content")).toBe(false);
  });

  test("champs vides : message, aucune tentative de connexion", async () => {
    const ctx = setup();
    await ctx.actions.authenticateInsurer();
    expect(ctx.auth.signInWithEmailAndPassword).not.toHaveBeenCalled();
    expect($("login-status").textContent).toMatch(/email et votre mot de passe/);
  });

  test("identifiants refusés : message clair", async () => {
    const ctx = setup();
    ctx.auth.signInWithEmailAndPassword.mockRejectedValueOnce(Object.assign(new Error("x"), { code: "auth/invalid-credential" }));
    await signIn(ctx);
    expect($("login-status").textContent).toBe("Email ou mot de passe incorrect.");
    expect(visible("portal-content")).toBe(false);
  });

  test("connecté : portail et entreprise vérifiée affichés", async () => {
    const ctx = setup();
    await signIn(ctx);
    expect(ctx.auth.signInWithEmailAndPassword).toHaveBeenCalledWith(USER.email, "mot-de-passe");
    expect(visible("portal-content")).toBe(true);
    expect(visible("login-screen")).toBe(false);
    expect($("insurer-account").textContent).toBe(USER.email);
    expect($("company-name").textContent).toBe("ASSUREUR TEST SA (SIREN 123456789)");
    expect(visible("company-form")).toBe(false);
  });

  test("déconnexion : retour à l'écran de connexion", async () => {
    const ctx = setup({ preview: PREVIEW });
    await signIn(ctx);
    await search(ctx);
    await ctx.actions.logoutInsurer();
    expect(visible("login-screen")).toBe(true);
    expect(visible("case-preview")).toBe(false);
    expect($("input-case-code").value).toBe("");
  });
});

describe("Recherche du dossier", () => {
  test("code invalide", async () => {
    const ctx = setup({ preview: PREVIEW });
    await signIn(ctx);
    await search(ctx, "LIT-1234");
    expect($("search-status").textContent).toMatch(/Code invalide/);
    expect(visible("case-preview")).toBe(false);
  });

  test("dossier introuvable ou expiré (le serveur répond 404 dans les deux cas)", async () => {
    const ctx = setup({ preview: PREVIEW });
    await signIn(ctx);
    await search(ctx, "LITIGE-ZZZZ-ZZZZ-ZZZZ-ZZZZ");
    expect($("search-status").textContent).toMatch(/introuvable ou expiré/);
    expect(visible("case-preview")).toBe(false);
  });

  test("dossier trouvé : aperçu seulement, aucune offre ni paiement", async () => {
    const ctx = setup({ preview: PREVIEW });
    await signIn(ctx);
    await search(ctx, "litige-ab2c-d3ef-gh4j-k5lm");
    expect($("input-case-code").value).toBe(CODE);
    expect(visible("case-preview")).toBe(true);
    expect($("preview-severity").textContent).toBe("Accident signé par le boîtier, scellé sur notre serveur");
    expect($("preview-date").textContent).toBe(new Date(PREVIEW.impactAt).toLocaleString("fr-FR"));
    expect($("case-preview").textContent).toMatch(/La vente des rapports n'est pas encore ouverte/);
    expect(document.querySelector("#case-preview button")).toBeNull();
  });

  test("heure du choc inconnue (pas de GPS) : dit comme tel, avec l'heure de réception", async () => {
    const ctx = setup({ preview: { ...PREVIEW, impactAt: null, receivedAt: "2026-11-07T17:45:00.000Z" } });
    await signIn(ctx);
    await search(ctx);
    expect($("preview-date").textContent).toMatch(/^Heure du choc inconnue \(pas de signal GPS\) ; reçu par le serveur le /);
  });
});

describe("Entreprise (SIREN)", () => {
  test("sans entreprise : formulaire, SIREN vérifié par le serveur", async () => {
    const ctx = setup({ profile: { registered: false } });
    await signIn(ctx);
    expect(visible("company-form")).toBe(true);

    $("company-siren").value = "12345";
    $("company-billing-email").value = "factures@assureur.fr";
    await ctx.actions.registerCompany();
    expect($("company-status").textContent).toMatch(/9 chiffres/);
    expect(ctx.authFetch).not.toHaveBeenCalledWith("registerInsurerProfile", expect.anything());

    $("company-siren").value = "123 456 789";
    await ctx.actions.registerCompany();
    await flush();
    expect(ctx.authFetch).toHaveBeenCalledWith("registerInsurerProfile",
      { method: "POST", body: { siren: "123456789", billingEmail: "factures@assureur.fr" } });
    expect(visible("company-form")).toBe(false);
    expect($("company-name").textContent).toBe("ENTREPRISE VÉRIFIÉE (SIREN 123456789)");
  });
});
