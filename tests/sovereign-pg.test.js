/**
 * @jest-environment node
 *
 * Phase 3 : le serveur souverain sur une VRAIE base PostgreSQL (portable, démarrée pour le test)
 * avec le schéma de production (sovereign-core/db/schema.sql). Seule PostGIS est retirée,
 * l'extension n'étant pas fournie par la version portable.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { spawn } = require("child_process");
const { Pool } = require("pg");

// Comptes importés de Firebase : paramètres de hachage du vecteur de test publié par Firebase
process.env.FIREBASE_SCRYPT_SIGNER_KEY = "jxspr8Ki0RYycVU8zykbdLGjFQ3McFUH0uiiTvC8pVMXAn210wjLNmdZJzxUECKbm0QsEmYUSDzZvpjeJ9WmXA==";
process.env.FIREBASE_SCRYPT_SALT_SEPARATOR = "Bw==";
const { importUsers } = require("../sovereign-core/scripts/import-firebase-users");
const { importPoints } = require("../sovereign-core/scripts/import-firebase-points");

const { signSovereignJwt } = require("../sovereign-core/server/crypto-auth");
const { createSovereignApp } = require("../sovereign-core/server/index");
const { createPgStore } = require("../sovereign-core/server/store-pg");
const { migrer } = require("../sovereign-core/scripts/migrer");
const blackboxCore = require("../functions/api/blackbox-core");

const PORT = 54330 + Math.floor(Math.random() * 500);
let pgProcess;
let pool;
let apiPool;
const API_PASSWORD = "cd".repeat(24);
let wormDir;

function schemaWithoutPostgis() {
  return fs.readFileSync(path.join(__dirname, "../sovereign-core/db/schema.sql"), "utf8")
    .replace(/CREATE EXTENSION IF NOT EXISTS "postgis";/, "")
    .replace(/GEOGRAPHY\(POINT, 4326\)/g, "TEXT")
    .replace(/-- \[POSTGIS-DEBUT\][\s\S]*?-- \[POSTGIS-FIN\]/, "");
}

function startPostgres() {
  return new Promise((resolve, reject) => {
    pgProcess = spawn(process.execPath, [path.join(__dirname, "helpers/start-pg.mjs"), String(PORT)], {
      stdio: ["pipe", "pipe", "inherit"],
    });
    let out = "";
    pgProcess.stdout.on("data", (d) => {
      out += d;
      if (out.includes("READY")) resolve();
      if (out.includes("FAILED")) reject(new Error(out));
    });
    pgProcess.on("exit", (c) => reject(new Error(`PostgreSQL arrêté (code ${c}) : ${out}`)));
  });
}

function call(app, method, url, body = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const raw = body ? Buffer.from(JSON.stringify(body)) : Buffer.alloc(0);
    const req = { method, url, socket: { remoteAddress: "10.1.1.1" },
      headers: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])) };
    const res = { statusCode: 200, setHeader() {}, end(p) { resolve({ status: this.statusCode, body: p ? JSON.parse(p) : null }); } };
    app.handleRequest(req, res, raw).catch(reject);
  });
}

beforeAll(async () => {
  await startPostgres();
  pool = new Pool({ host: "127.0.0.1", port: PORT, user: "postgres", password: "test", database: "mon50cc_test" });
  pool.on("error", () => {}); // connexion inactive coupée : le pool en rouvre une à la requête suivante
  await pool.query(schemaWithoutPostgis());
  // Vestige de la base du VPS : le premier schéma activait la protection par ligne sans règle (retirée du dépôt depuis).
  // Sans la migration, le compte limité voit zéro compte : plus aucune connexion (panne du 30/12/2026).
  for (const t of ["users", "points_ledger", "telemetry_sessions"]) await pool.query(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`);
  // Comme sur le VPS : migrations en administrateur (deux fois : elles doivent être rejouables), puis tout le reste
  // de cette suite avec le compte limité de l'API
  await migrer(pool, "ab".repeat(24));
  await migrer(pool, API_PASSWORD);
  apiPool = new Pool({ host: "127.0.0.1", port: PORT, user: "mon50cc_api", password: API_PASSWORD, database: "mon50cc_test" });
  apiPool.on("error", () => {});
  expect(await createPgStore({ pool }).migrate()).toContain("001-audit-rgpd.sql");
  wormDir = fs.mkdtempSync(path.join(os.tmpdir(), "mon50cc-worm-pg-"));
}, 180000);

afterAll(async () => {
  if (apiPool) await apiPool.end();
  if (pool) await pool.end();
  if (pgProcess) {
    await new Promise((r) => { pgProcess.once("exit", r); pgProcess.stdin.end("stop"); setTimeout(r, 15000); });
  }
  if (wormDir) fs.rmSync(wormDir, { recursive: true, force: true });
}, 30000);

describe("Serveur souverain sur PostgreSQL", () => {
  let app;
  beforeAll(() => {
    app = createSovereignApp({ store: createPgStore({ pool: apiPool }), wormDir, legacyFrames: true });
  });

  test("compte de l'API : ne peut ni couper les protections, ni changer les tables ; tables recréées lisibles", async () => {
    for (const sql of ["ALTER TABLE audit_log DISABLE TRIGGER ALL", "SET session_replication_role = replica", "TRUNCATE audit_log",
      "DROP TRIGGER trg_audit_log_guard ON audit_log", "CREATE OR REPLACE FUNCTION audit_log_guard() RETURNS TRIGGER AS 'BEGIN RETURN OLD; END' LANGUAGE plpgsql",
      "ALTER ROLE mon50cc_api SUPERUSER", "CREATE TABLE intrus (x int)"]) {
      await expect(apiPool.query(sql)).rejects.toMatchObject({ code: "42501" }); // droits insuffisants
    }
    await pool.query("CREATE TABLE recreee (id BIGSERIAL PRIMARY KEY, x int)"); // comme après restore.sh
    await apiPool.query("INSERT INTO recreee (x) VALUES (1)");
    await pool.query("DROP TABLE recreee");
    await expect(migrer(pool, "court'; --")).rejects.toThrow(/hexad/);
    await pool.query("ALTER TABLE hazards ENABLE ROW LEVEL SECURITY");
    await expect(migrer(pool, API_PASSWORD)).rejects.toThrow(/protection par ligne active \(hazards\)/);
    await pool.query("ALTER TABLE hazards DISABLE ROW LEVEL SECURITY");
  });

  test("inscription, connexion et doublons (email ou pseudo déjà pris → 409)", async () => {
    const reg = await call(app, "POST", "/api/v1/auth/register", { email: "Pilote@Example.com", username: "PilotePG", password: "MonChatDort2026!?" });
    expect(reg.status).toBe(201);
    expect(reg.body.uid).toMatch(/^[0-9a-f-]{36}$/);

    const { rows } = await pool.query("SELECT email, username, password_hash FROM users WHERE uid = $1", [reg.body.uid]);
    expect(rows[0].email).toBe("pilote@example.com");
    expect(rows[0].password_hash.startsWith("scrypt$")).toBe(true); // jamais le mot de passe en clair

    const login = await call(app, "POST", "/api/v1/auth/login", { email: "pilote@example.com", password: "MonChatDort2026!?" });
    expect(login.status).toBe(200);
    const bad = await call(app, "POST", "/api/v1/auth/login", { email: "pilote@example.com", password: "faux" });
    expect(bad.status).toBe(401);

    expect((await call(app, "POST", "/api/v1/auth/register", { email: "pilote@example.com", username: "Autre", password: "MonChatDort2026!?" })).status).toBe(409);
    expect((await call(app, "POST", "/api/v1/auth/register", { email: "autre@example.com", username: "PilotePG", password: "MonChatDort2026!?" })).status).toBe(409);
  });

  test("session de 30 jours (comptes de l'appli) : renouvelée, puis refusée au compte banni", async () => {
    const login = await call(app, "POST", "/api/v1/auth/login", { email: "pilote@example.com", password: "MonChatDort2026!?" });
    expect(login.body.createdAt).toMatch(/^\d{4}-\d\d-\d\dT/);
    const refresh = () => call(app, "POST", "/api/v1/auth/refresh", null, { Authorization: `Bearer ${login.body.refreshToken}` });
    const ok = await refresh();
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual(expect.objectContaining({ uid: login.body.uid, email: "pilote@example.com", token: expect.any(String) }));

    await pool.query("UPDATE users SET is_banned = TRUE WHERE uid = $1", [login.body.uid]);
    try {
      expect((await refresh()).status).toBe(401);
      expect((await call(app, "POST", "/api/v1/auth/login", { email: "pilote@example.com", password: "MonChatDort2026!?" })).status).toBe(403);
    } finally {
      await pool.query("UPDATE users SET is_banned = FALSE WHERE uid = $1", [login.body.uid]);
    }
  });

  test("jour J : import des comptes Firebase (simulation, import, relance), connexion puis conversion", async () => {
    const exportData = { users: [
      { localId: "fbUidImportPg000000000000001", email: "importe@example.com", displayName: "PilotePG",
        passwordHash: "lSrfV15cpx95/sZS2W9c9Kp6i/LVgQNDNC/qzrCnh1SAyZvqmZqAjTdn3aoItz+VHjoZilo78198JAdRuid5lQ==",
        salt: "42xEC+ixf3L2lw==", createdAt: "1700000000000" },
      { localId: "fbUidImportPg000000000000002", email: "google@example.com", displayName: "Google" },
    ] };
    const count = async () => (await pool.query("SELECT count(*)::int AS n FROM users WHERE firebase_uid IS NOT NULL")).rows[0].n;

    const dry = await importUsers(pool, exportData);
    expect(dry.toImport).toBe(2);
    expect(await count()).toBe(0); // simulation : rien d'écrit

    expect((await importUsers(pool, exportData, { apply: true })).toImport).toBe(2);
    expect(await count()).toBe(2);
    const { rows } = await pool.query("SELECT uid, username, password_hash, created_at FROM users WHERE firebase_uid = $1", ["fbUidImportPg000000000000001"]);
    expect(rows[0].uid).toMatch(/^[0-9a-f-]{36}$/);
    expect(rows[0].username).toBe("PilotePG-2"); // « PilotePG » existe déjà (test d'inscription)
    expect(rows[0].password_hash.startsWith("firebase-scrypt$")).toBe(true);
    expect(rows[0].created_at.toISOString()).toBe("2023-11-14T22:13:20.000Z");

    const again = await importUsers(pool, exportData, { apply: true });
    expect(again).toMatchObject({ toImport: 0, alreadyImported: 2 });

    const login = await call(app, "POST", "/api/v1/auth/login", { email: "importe@example.com", password: "user1password" });
    expect(login.status).toBe(200);
    expect(login.body.uid).toBe(rows[0].uid);
    const after = await pool.query("SELECT password_hash FROM users WHERE uid = $1", [rows[0].uid]);
    expect(after.rows[0].password_hash.startsWith("scrypt$")).toBe(true);
    // Connexion Google seule : aucun mot de passe ne marche
    expect((await call(app, "POST", "/api/v1/auth/login", { email: "google@example.com", password: "!" })).status).toBe(401);

    // Plus tard, le compte Google choisit un mot de passe dans l'appli (google-password.js) : au nouvel
    // import, son empreinte est ajoutée, et seulement la sienne (celle d'« importe » n'est pas écrasée).
    const withPassword = { users: exportData.users.map((u) => ({ ...u,
      passwordHash: "lSrfV15cpx95/sZS2W9c9Kp6i/LVgQNDNC/qzrCnh1SAyZvqmZqAjTdn3aoItz+VHjoZilo78198JAdRuid5lQ==",
      salt: "42xEC+ixf3L2lw==" })) };
    expect((await importUsers(pool, withPassword))).toMatchObject({ toImport: 0, passwordsAdded: 1 });
    expect((await call(app, "POST", "/api/v1/auth/login", { email: "google@example.com", password: "user1password" })).status).toBe(401);
    expect((await importUsers(pool, withPassword, { apply: true })).passwordsAdded).toBe(1);
    expect((await call(app, "POST", "/api/v1/auth/login", { email: "google@example.com", password: "user1password" })).status).toBe(200);
    const kept = await pool.query("SELECT password_hash FROM users WHERE uid = $1", [rows[0].uid]);
    expect(kept.rows[0].password_hash.startsWith("scrypt$")).toBe(true);
    expect((await importUsers(pool, withPassword, { apply: true })).passwordsAdded).toBe(0); // relance sans effet
  });

  test("jour J : adresse déjà prise par un compte créé sur le serveur → ni importée, ni rattachée", async () => {
    // « pilote@example.com » a été créé directement sur le serveur (test d'inscription ci-dessus)
    const exportData = { users: [
      { localId: "fbUidConflitPg00000000000001", email: "pilote@example.com", displayName: "Vrai Pilote",
        passwordHash: "lSrfV15cpx95/sZS2W9c9Kp6i/LVgQNDNC/qzrCnh1SAyZvqmZqAjTdn3aoItz+VHjoZilo78198JAdRuid5lQ==",
        salt: "42xEC+ixf3L2lw==" },
    ] };
    const report = await importUsers(pool, exportData, { apply: true });
    expect(report.toImport).toBe(0);
    expect(report.conflicts).toEqual([{ firebaseUid: "fbUidConflitPg00000000000001", reason: "compte créé sur le serveur" }]);
    const { rows } = await pool.query("SELECT firebase_uid, password_hash FROM users WHERE email = $1", ["pilote@example.com"]);
    expect(rows).toHaveLength(1);
    expect(rows[0].firebase_uid).toBeNull();
    expect(rows[0].password_hash.startsWith("scrypt$")).toBe(true); // empreinte du compte du serveur intacte
  });

  test("RGPD : compte importé puis effacé → noté « à finir dans Firebase », jamais recréé par l'import", async () => {
    const fbUid = "fbUidEffacePg000000000000001";
    const exportData = { users: [
      { localId: fbUid, email: "efface-importe@example.com", displayName: "EffaceImporte",
        passwordHash: "lSrfV15cpx95/sZS2W9c9Kp6i/LVgQNDNC/qzrCnh1SAyZvqmZqAjTdn3aoItz+VHjoZilo78198JAdRuid5lQ==",
        salt: "42xEC+ixf3L2lw==" },
    ] };
    const onServer = async () => (await pool.query(
      "SELECT count(*)::int AS n FROM users WHERE firebase_uid = $1 OR email = $2", [fbUid, "efface-importe@example.com"]
    )).rows[0].n;
    expect((await importUsers(pool, exportData, { apply: true })).toImport).toBe(1);
    const login = await call(app, "POST", "/api/v1/auth/login", { email: "efface-importe@example.com", password: "user1password" });
    expect(login.status).toBe(200);

    expect((await call(app, "DELETE", "/api/v1/rgpd/account", { currentPassword: "user1password" }, { Authorization: `Bearer ${login.body.token}` })).status).toBe(200);
    expect(await onServer()).toBe(0); // plus rien sur le serveur ne mène à la personne

    const { rows } = await pool.query("SELECT email, firebase_uid, demande_le FROM rgpd_firebase_a_effacer WHERE firebase_uid = $1", [fbUid]);
    expect(rows).toHaveLength(1);
    expect(rows[0].email).toBe("efface-importe@example.com");
    expect(await createPgStore({ pool: apiPool }).listFirebaseErasures()).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: expect.any(Number), email: "efface-importe@example.com", firebaseUid: fbUid,
        requestedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/) }),
    ]));

    // Relance de l'import alors que le compte Firebase existe encore : ignoré, pas recréé
    const again = await importUsers(pool, exportData, { apply: true });
    expect(again).toMatchObject({ toImport: 0, skippedErased: [fbUid] });
    expect(await onServer()).toBe(0);
  });

  test("reprise des points de Firebase : même solde, même classement, relance sans effet, puis GET /points", async () => {
    const fbUid = "fbUidPointsPg000000000000001";
    expect((await importUsers(pool, { users: [
      { localId: fbUid, email: "points-pg@example.com", displayName: "RepriseFbPG",
        passwordHash: "lSrfV15cpx95/sZS2W9c9Kp6i/LVgQNDNC/qzrCnh1SAyZvqmZqAjTdn3aoItz+VHjoZilo78198JAdRuid5lQ==",
        salt: "42xEC+ixf3L2lw==" },
    ] }, { apply: true })).toImport).toBe(1);
    const exportData = { format: "mon50cc-points-firebase-v1", users: [
      { firebaseUid: fbUid, balance: 40, earned: 50 }, // gagnés 50, dépensés 10 (sous les 61 de « PointsPG »)
      { firebaseUid: "fbUidInconnuPg00000000000001", balance: 9, earned: 9 },
    ] };

    const dry = await importPoints(pool, exportData);
    expect(dry).toMatchObject({ toImport: 1, unknown: ["fbUidInconnuPg00000000000001"] });
    const solde = async () => (await pool.query("SELECT brave_coins FROM users WHERE firebase_uid = $1", [fbUid])).rows[0].brave_coins;
    expect(await solde()).toBe(0); // simulation : rien d'écrit

    expect((await importPoints(pool, exportData, { apply: true })).toImport).toBe(1);
    expect(await solde()).toBe(40);
    expect(await importPoints(pool, exportData, { apply: true })).toMatchObject({ toImport: 0, alreadyImported: 1 });
    expect(await solde()).toBe(40);

    const store = createPgStore({ pool: apiPool });
    expect(await store.topPilots(50)).toEqual(expect.arrayContaining([{ username: "RepriseFbPG", points: 50 }]));

    // Jeton signé directement : une connexion de plus ferait dépasser la limite anti force brute du test
    const { rows: [me] } = await pool.query("SELECT uid FROM users WHERE firebase_uid = $1", [fbUid]);
    const token = signSovereignJwt({ uid: me.uid, role: "user", username: "RepriseFbPG" });
    const mine = await call(app, "GET", "/api/v1/points?limit=5", null, { Authorization: `Bearer ${token}` });
    expect(mine.status).toBe(200);
    expect(mine.body.balance).toBe(40);
    expect(mine.body.history.map((h) => [h.action, h.delta, h.balanceAfter])).toEqual([["DEDUCT", -10, 40], ["AWARD", 50, 50]]);
    expect(mine.body.history[0].reason).toBe("IMPORT_FIREBASE");

    // Les points repris se dépensent normalement
    const spend = await call(app, "POST", "/api/v1/points/transact", { action: "DEDUCT", reason: "GENERIC_SPEND", amount: 20 },
      { Authorization: `Bearer ${token}` });
    expect(spend.status).toBe(200);
    expect(spend.body.balance).toBe(20);
  });

  // Une base déjà en service ne relit jamais schema.sql : la colonne doit venir d'une migration
  test("date de naissance : ajoutée par migration, enregistrée, effacée avec le compte", async () => {
    await pool.query("ALTER TABLE users DROP COLUMN birth_date");
    const store = createPgStore({ pool: apiPool });
    await createPgStore({ pool }).migrate();
    const uid = crypto.randomUUID();
    await store.createUser({ uid, email: "mineur@test.fr", username: "mineur", passwordHash: "!" });
    await store.setBirthDate(uid, "2011-05-04");
    expect((await store.exportUserData(uid)).account.birthDate).toBe("2011-05-04");
    expect(await store.anonymizeUser(uid)).toBe(true);
  });

  test("badge et trajet déclaré : sans doublon, dans l'export, effacés avec le compte", async () => {
    // Sans passer par l'inscription : une de plus ferait dépasser la limite anti force brute du test
    const { rows: [u] } = await pool.query("INSERT INTO users (email, username, password_hash) VALUES ('badge-pg@example.com', 'BadgePG', '!') RETURNING uid");
    const reg = { body: { uid: u.uid, token: signSovereignJwt({ uid: u.uid, role: "user", username: "BadgePG" }) } };
    const pg = createPgStore({ pool: apiPool });
    const badge = { uid: reg.body.uid, code: "essai", emoji: "🛵", title: "Essai", trip: { route: "A → B", date: "Juillet 2025", distance: "850 km", duration: "48 h" } };
    expect(await pg.grantAchievement(badge)).toBe(true);
    expect(await pg.grantAchievement(badge)).toBe(false);
    const mine = await call(app, "GET", "/api/v1/achievements", null, { Authorization: `Bearer ${reg.body.token}` });
    expect(mine.body.achievements).toEqual([expect.objectContaining({ code: "essai", emoji: "🛵", trip: badge.trip })]);
    expect((await pg.exportUserData(reg.body.uid)).achievements).toHaveLength(1);
    await pg.anonymizeUser(reg.body.uid);
    expect((await pool.query("SELECT count(*)::int AS n FROM pilot_achievements WHERE user_uid = $1", [reg.body.uid])).rows[0].n).toBe(0);
  });

  test("mot de passe oublié : lien à usage unique, empreinte seule en base, effacé avec le compte", async () => {
    const { createResetLink, hashResetToken } = require("../sovereign-core/server/password-reset");
    const { rows: [u] } = await pool.query("INSERT INTO users (email, username, password_hash) VALUES ('oublipg@mon50cc.internal', 'OubliPG', '!') RETURNING uid");
    const pg = createPgStore({ pool: apiPool });
    const token = (await createResetLink(pg, "OubliPG")).url.split("#token=")[1];
    expect((await pool.query("SELECT token_hash FROM password_reset_tokens WHERE user_uid = $1", [u.uid])).rows[0].token_hash).toBe(hashResetToken(token));
    expect((await pg.findPasswordResetUser(hashResetToken(token))).uid).toBe(u.uid);
    expect((await pg.findUserByUsername("oublipg")).uid).toBe(u.uid);
    await expect(pool.query("INSERT INTO users (email, username, password_hash) VALUES ('x@exemple.fr', 'OUBLIPG', '!')")).rejects.toThrow(/idx_users_username_lower/);
    expect(await pg.consumePasswordReset(hashResetToken(token), "nouvelle-empreinte")).toBe(u.uid);
    expect(await pg.findPasswordResetUser(hashResetToken(token))).toBeNull();
    expect(await pg.consumePasswordReset(hashResetToken(token), "autre")).toBeNull();
    const after = await pg.findUserById(u.uid);
    expect(after.passwordHash).toBe("nouvelle-empreinte");
    expect(after.passwordChangedAt).toEqual(expect.any(String));
    await createResetLink(pg, "OubliPG");
    await pg.anonymizeUser(u.uid);
    expect((await pool.query("SELECT count(*)::int AS n FROM password_reset_tokens WHERE user_uid = $1", [u.uid])).rows[0].n).toBe(0);
  });

  test("profil repris de Firebase : relance sans doublon, dans l'export, effacé avec le compte", async () => {
    const { rows: [u] } = await pool.query("INSERT INTO users (email, username, password_hash) VALUES ('profil-pg@mon50cc.internal', 'ProfilPG', '!') RETURNING uid");
    const pg = createPgStore({ pool: apiPool });
    const profil = { brand: "Peugeot", model: "Kisbee", department: "43", ghostMode: true, registeredAt: "2026-01-02T03:04:05.000Z" };
    await pg.saveProfile(u.uid, { ...profil, model: "Ancien" });
    await pg.saveProfile(u.uid, profil);
    expect(await pg.getProfile(u.uid)).toEqual(profil);
    expect((await pool.query("SELECT count(*)::int AS n FROM pilot_profiles WHERE user_uid = $1", [u.uid])).rows[0].n).toBe(1);
    expect((await pg.exportUserData(u.uid)).profile).toEqual(profil);
    await pg.anonymizeUser(u.uid);
    expect(await pg.getProfile(u.uid)).toBeNull();
  });

  test("liste d'attente de la Boîte Noire : une ligne par adresse", async () => {
    const pg = createPgStore({ pool: apiPool });
    expect(await pg.addToWaitlist("attente-pg@exemple.fr")).toBe(true);
    expect(await pg.addToWaitlist("attente-pg@exemple.fr")).toBe(false);
    expect((await pool.query("SELECT count(*)::int AS n FROM blackbox_waitlist WHERE email = 'attente-pg@exemple.fr'")).rows[0].n).toBe(1);
  });

  test("outils du VPS (check.sh, rgpd-firebase.sh) : leurs requêtes SQL marchent sur la vraie base", async () => {
    const deploy = (f) => fs.readFileSync(path.join(__dirname, "../sovereign-core/deploy", f), "utf8");
    const check = deploy("check.sh");
    const tool = deploy("rgpd-firebase.sh");
    const sqlCheck = check.match(/"(SELECT count\(\*\), COALESCE\(EXTRACT[^"]+)"/)[1];
    const sqlTable = tool.match(/"(SELECT to_regclass\('rgpd_firebase_a_effacer'\))"/)[1];
    const sqlList = tool.match(/-c "\s*(SELECT id,[\s\S]+?ORDER BY id)"/)[1];
    const sqlDone = tool.match(/"(WITH d AS \(DELETE FROM rgpd_firebase_a_effacer[^"]+)"/)[1];

    await pool.query("INSERT INTO rgpd_firebase_a_effacer (email, firebase_uid, demande_le) VALUES ($1, NULL, NOW() - INTERVAL '26 days')",
      ["ancien@example.com"]);
    const bilan = (await pool.query({ text: sqlCheck, rowMode: "array" })).rows[0];
    expect(Number(bilan[0])).toBeGreaterThanOrEqual(2);
    expect(Number(bilan[1])).toBe(26); // le plus ancien : ❌ dans check.sh au-delà de 25 jours

    expect((await pool.query({ text: sqlTable, rowMode: "array" })).rows[0][0]).toBe("rgpd_firebase_a_effacer");

    const list = (await pool.query({ text: sqlList, rowMode: "array" })).rows;
    const ancien = list.find((r) => r[3] === "ancien@example.com");
    expect(ancien[1]).toMatch(/^\d\d\/\d\d\/\d{4}$/); // demandé le
    expect(ancien[2]).toMatch(/^\d\d\/\d\d\/\d{4}$/); // au plus tard le
    expect(ancien[4]).toBe("(à lire dans Authentication, par l'email)");

    const done = async (id) => Number((await pool.query({ text: sqlDone.replace("$id", String(id)), rowMode: "array" })).rows[0][0]);
    expect(await done(ancien[0])).toBe(1);
    expect(await done(ancien[0])).toBe(0); // déjà fait
    expect((await pool.query("SELECT count(*)::int AS n FROM rgpd_firebase_a_effacer WHERE email = $1", ["ancien@example.com"])).rows[0].n).toBe(0);
  });

  test("boîtier + télémétrie signée : enregistrée en base, puis immuable", async () => {
    const reg = await call(app, "POST", "/api/v1/auth/register", { email: "rider@example.com", username: "RiderPG", password: "MonChatDort2026!?" });
    const userJwt = reg.body.token;
    const { rows: [a] } = await pool.query("INSERT INTO users (email, username, password_hash, role) VALUES ('admin1-pg@example.com', 'Admin1PG', '!', 'admin') RETURNING uid");
    const adminJwt = signSovereignJwt({ uid: a.uid, role: "admin", username: "Admin" });

    const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const pubHex = publicKey.export({ type: "spki", format: "der" }).subarray(-65).toString("hex");
    const prov = await call(app, "POST", "/api/v1/admin/blackbox/units",
      { serial: "BB50V1-P05", ecdsaPublicKey: pubHex, ownerUid: reg.body.uid }, { Authorization: `Bearer ${adminJwt}` });
    expect(prov.status).toBe(201);
    expect(prov.body.status).toBe("ACTIVE");

    // Propriétaire inexistant → refusé proprement
    const ghost = await call(app, "POST", "/api/v1/admin/blackbox/units",
      { serial: "BB50V1-P06", ecdsaPublicKey: crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" }).publicKey.export({ type: "spki", format: "der" }).subarray(-65).toString("hex"), ownerUid: crypto.randomUUID() }, { Authorization: `Bearer ${adminJwt}` });
    expect(ghost.status).toBe(400);

    const seed = "c".repeat(64);
    const h1 = blackboxCore.computeMerkleStep(seed, "p1");
    const frames = [
      { seqId: 1, timestamp: 1730000100, prevHashHex: seed.slice(0, 32), payload: "p1", gForce: 1.1 },
      { seqId: 2, timestamp: 1730000101, prevHashHex: h1.slice(0, 32), payload: "p2", gForce: 4.4 },
    ];
    const root = blackboxCore.verifyMerkleChain(frames, seed).finalHashHex;
    const sig = crypto.sign("sha256", blackboxCore.eventSignedMessage(seed, blackboxCore.normalizeTelemetryFrames(frames)[0].seqId, blackboxCore.normalizeTelemetryFrames(frames).at(-1).seqId, root), privateKey).toString("hex");
    const up = await call(app, "POST", "/api/v1/telemetry/upload",
      { hardwareId: "BB50V1-P05", payloads: frames, isCrashReport: true, impactTimestamp: 1730000101, merkleSeedHex: seed, ecdsaSignature: sig },
      { Authorization: `Bearer ${userJwt}` });
    expect(up.status).toBe(201);
    expect(up.body.ecdsaVerified).toBe(true);
    const again = await call(app, "POST", "/api/v1/telemetry/upload",
      { hardwareId: "BB50V1-P05", payloads: frames, isCrashReport: true, impactTimestamp: 1730000101, merkleSeedHex: seed, ecdsaSignature: sig },
      { Authorization: `Bearer ${userJwt}` });
    expect(again.body).toMatchObject({ duplicate: true, sessionId: up.body.sessionId });

    const { rows } = await pool.query("SELECT * FROM telemetry_sessions WHERE session_id = $1", [up.body.sessionId]);
    expect(rows).toHaveLength(1);
    expect(rows[0].frame_count).toBe(2);
    expect(rows[0].merkle_root_hex).toBe(root);

    // Trigger d'immuabilité : aucune modification ni suppression possible, même en SQL direct
    await expect(pool.query("UPDATE telemetry_sessions SET frame_count = 1 WHERE session_id = $1", [up.body.sessionId]))
      .rejects.toThrow(/IMMUABLE|immuable|INTÉGRITÉ/i);
    await expect(pool.query("DELETE FROM telemetry_sessions WHERE session_id = $1", [up.body.sessionId]))
      .rejects.toThrow(/INTÉGRITÉ/i);
  });

  test("dangers : signalement, recherche autour d'un point (triée par distance), données invalides refusées", async () => {
    const a = await call(app, "POST", "/api/v1/auth/register", { email: "danger@example.com", username: "DangerPG", password: "MonChatDort2026!?" });
    const auth = { Authorization: `Bearer ${a.body.token}` };
    // Plus de 7 jours : seul un compte installé peut dire qu'un danger a disparu
    await pool.query("UPDATE users SET created_at = NOW() - INTERVAL '8 days' WHERE uid = $1", [a.body.uid]);
    const post = (h) => call(app, "POST", "/api/v1/hazards", h, auth);
    expect((await post({ type: "pothole", lat: 48.8566, lng: 2.3522, description: "Nid de poule" })).status).toBe(201);
    expect((await post({ type: "police", lat: 48.8656, lng: 2.3522 })).status).toBe(201); // ≈ 1 km au nord
    expect((await post({ type: "accident", lat: 45.764, lng: 4.8357 })).status).toBe(201); // Lyon
    expect((await post({ type: "ovni", lat: 48.85, lng: 2.35 })).status).toBe(400);
    expect((await post({ type: "pothole", lat: 123, lng: 2.35 })).status).toBe(400);

    const near = await call(app, "GET", "/api/v1/hazards?lat=48.8566&lng=2.3522&radiusKm=5", null, auth);
    expect(near.status).toBe(200);
    expect(near.body.hazards.map((h) => h.type)).toEqual(["pothole", "police"]); // Lyon exclu, plus proche d'abord
    expect(near.body.hazards[1].distanceM).toBeGreaterThan(900);
    expect(near.body.hazards[1].distanceM).toBeLessThan(1100);
    expect((await call(app, "GET", "/api/v1/hazards?lat=48.85&lng=2.35")).status).toBe(401);

    // Type de l'appli gardé ; votes : un par pilote, retiré à -2
    const animal = await post({ type: "obstacle", appType: "animal", lat: 47.1, lng: 2.1 });
    expect((await post({ type: "obstacle", appType: "<b>", lat: 47.1, lng: 2.1 })).status).toBe(400);
    // Second pilote créé en base (une inscription de plus dépasserait la limite par adresse du serveur)
    const { rows: [b] } = await pool.query("INSERT INTO users (email, username, password_hash) VALUES ('danger2@example.com', 'DangerPG2', '!') RETURNING uid");
    await pool.query("UPDATE users SET created_at = NOW() - INTERVAL '8 days' WHERE uid = $1", [b.uid]);
    const { rows: [neuf] } = await pool.query("INSERT INTO users (email, username, password_hash) VALUES ('danger3@example.com', 'DangerPG3', '!') RETURNING uid");
    const authNeuf = { Authorization: `Bearer ${signSovereignJwt({ uid: neuf.uid, role: "user", username: "DangerPG3" })}` };
    const authB = { Authorization: `Bearer ${signSovereignJwt({ uid: b.uid, role: "user", username: "DangerPG2" })}` };
    const vote = (v, h) => call(app, "POST", `/api/v1/hazards/${animal.body.hazardId}/vote`, { vote: v }, h);
    expect((await vote("confirm", auth)).body).toEqual({ votes: 1, active: true });
    expect((await vote("resolve", authNeuf)).status).toBe(403); // compte tout neuf
    expect((await vote("resolve", authB)).body).toEqual({ votes: 0, active: true });
    expect((await vote("resolve", authB)).body).toEqual({ votes: 0, active: true });
    expect((await vote("resolve", auth)).body).toEqual({ votes: -2, active: false });
    // Une confirmation le fait revenir
    expect((await vote("confirm", auth)).body).toEqual({ votes: 0, active: true });
    expect((await vote("resolve", auth)).body).toEqual({ votes: -2, active: false });
    const here = await call(app, "GET", "/api/v1/hazards?lat=47.1&lng=2.1&radiusKm=1", null, auth);
    expect(here.body.hazards).toEqual([]);
    const pg = createPgStore({ pool: apiPool });
    expect((await pg.findHazardsNear({ lat: 48.8566, lng: 2.3522, radiusM: 5000 }))[0].appType).toBeNull();
    // Deux pilotes au même endroit : gardé après les 24 h ; un seul pilote ou la police : non
    const old = { lat: 44.1, lng: 1.1, radiusM: 500, sinceMs: Date.now() + 60000, confirmedSinceMs: 0 };
    await post({ type: "pothole", lat: 44.1, lng: 1.1 });
    await post({ type: "police", lat: 44.1, lng: 1.1 });
    await call(app, "POST", "/api/v1/hazards", { type: "police", lat: 44.1, lng: 1.1 }, authB);
    expect(await pg.findHazardsNear(old)).toEqual([]);
    await call(app, "POST", "/api/v1/hazards", { type: "pothole", lat: 44.1002, lng: 1.1 }, authB);
    expect((await pg.findHazardsNear(old)).map((h) => h.type)).toEqual(["pothole", "pothole"]);
    // Un nid-de-poule ne se rebouche pas en un jour : montré 30 jours, même signalé par un seul pilote
    await pool.query("UPDATE users SET created_at = NOW() - INTERVAL '60 days' WHERE uid = $1", [a.body.uid]);
    await post({ type: "pothole", lat: 44.3, lng: 1.3 });
    await post({ type: "obstacle", lat: 44.3, lng: 1.3 });
    const seenAfter = async (days) => {
      await pool.query("UPDATE hazards SET created_at = NOW() - $1 * INTERVAL '1 day' WHERE lat = 44.3", [days]);
      return (await call(app, "GET", "/api/v1/hazards?lat=44.3&lng=1.3&radiusKm=1", null, auth)).body.hazards.map((h) => h.type);
    };
    expect((await seenAfter(0)).sort()).toEqual(["obstacle", "pothole"]);
    expect(await seenAfter(29)).toEqual(["pothole"]);
    expect(await seenAfter(31)).toEqual([]);
    // Compte de moins de 7 jours : 24 h, sauf si un autre pilote confirme. L'auteur retire le sien tout de suite.
    const trou = (await call(app, "POST", "/api/v1/hazards", { type: "pothole", lat: 44.5, lng: 1.5 }, authNeuf)).body.hazardId;
    await pool.query("UPDATE hazards SET created_at = NOW() - INTERVAL '2 days' WHERE lat = 44.5");
    const voteTrou = async (v, h) => (await call(app, "POST", `/api/v1/hazards/${trou}/vote`, { vote: v }, h)).body;
    const vus = async () => (await call(app, "GET", "/api/v1/hazards?lat=44.5&lng=1.5&radiusKm=1", null, auth)).body.hazards.length;
    await voteTrou("confirm", authNeuf); // se confirmer soi-même ne compte pas
    expect(await vus()).toBe(0);
    // Le compte vieillit : le trou ne revient pas, c'est l'âge du compte au signalement qui compte
    await pool.query("UPDATE users SET created_at = NOW() - INTERVAL '8 days' WHERE uid = $1", [neuf.uid]);
    expect(await vus()).toBe(0);
    await pool.query("UPDATE users SET created_at = NOW() WHERE uid = $1", [neuf.uid]);
    await voteTrou("confirm", authB);
    expect(await vus()).toBe(1);
    expect(await voteTrou("resolve", authNeuf)).toEqual({ votes: 0, active: true });
    await pool.query("DELETE FROM hazard_votes WHERE hazard_id = $1 AND user_uid = $2", [trou, b.uid]);
    expect(await voteTrou("resolve", authNeuf)).toEqual({ votes: -1, active: false });
    expect((await call(app, "POST", "/api/v1/hazards/ffffffff-ffff-ffff-ffff-ffffffffffff/vote", { vote: "resolve" }, authNeuf)).status).toBe(403);
    await pg.anonymizeUser(b.uid);
    expect((await pool.query("SELECT count(*)::int AS n FROM hazard_votes WHERE user_uid = $1", [b.uid])).rows[0].n).toBe(0);
  });

  test("points : preuve exigée, gain unique par danger, plafonds, solde, classement, grand livre immuable", async () => {
    const a = await call(app, "POST", "/api/v1/auth/register", { email: "points@example.com", username: "PointsPG", password: "MonChatDort2026!?" });
    const b = await call(app, "POST", "/api/v1/auth/register", { email: "triche@example.com", username: "TrichePG", password: "MonChatDort2026!?" });
    const authA = { Authorization: `Bearer ${a.body.token}` };
    const authB = { Authorization: `Bearer ${b.body.token}` };
    const tx = (auth, data) => call(app, "POST", "/api/v1/points/transact", data, auth);

    const hz = await call(app, "POST", "/api/v1/hazards", { type: "roadwork", lat: 43.6, lng: 1.44 }, authA);
    const award = { action: "AWARD", reason: "RADAR_HAZARD_REPORTED", amount: 9999, metadata: { hazardId: hz.body.hazardId } };
    const r1 = await tx(authA, award);
    expect(r1.status).toBe(200);
    expect(r1.body.delta).toBe(25); // le serveur fixe le montant
    expect((await tx(authA, award)).body.delta).toBe(0); // même danger : pas de second gain
    expect((await tx(authB, award)).status).toBe(422); // le danger d'un autre ne rapporte rien

    for (let i = 0; i < 3; i++) expect((await tx(authA, { action: "AWARD", reason: "RIDE_COMPLETED" })).status).toBe(200);
    expect((await tx(authA, { action: "AWARD", reason: "RIDE_COMPLETED" })).status).toBe(429); // 3 trajets / jour
    expect((await tx(authA, { action: "AWARD", reason: "ADMIN_GRANT", amount: 500 })).status).toBe(403);

    const spend = await tx(authA, { action: "DEDUCT", reason: "POCKET_LAWYER_QUERY", amount: 5 });
    expect(spend.body.balance).toBe(25 + 36 - 5);
    expect((await tx(authA, { action: "DEDUCT", reason: "POCKET_LAWYER_QUERY", amount: 100 })).status).toBe(402);

    const top = await call(app, "GET", "/api/v1/leaderboard", null, authA);
    expect(top.body.top[0]).toEqual({ username: "PointsPG", points: 61 }); // points gagnés, dépenses non déduites

    await expect(pool.query("UPDATE points_ledger SET delta = 1000")).rejects.toThrow(/INTÉGRITÉ/i);
    const { rows } = await pool.query("SELECT brave_coins FROM users WHERE uid = $1", [a.body.uid]);
    expect(rows[0].brave_coins).toBe(56);
  });

  test("RGPD : le compte est anonymisé, les preuves restent, l'ancien jeton ne sert plus", async () => {
    const reg = await call(app, "POST", "/api/v1/auth/register", { email: "efface@example.com", username: "EffacePG", password: "MonChatDort2026!?" });
    const uid = reg.body.uid;
    const jwt = reg.body.token;
    await pool.query(
      `INSERT INTO telemetry_sessions (user_uid, hardware_id, frame_count, worm_storage_path, worm_sha256_hex)
       VALUES ($1, 'BB50V1-P07', 3, 'worm://x/y.json', $2)`, [uid, "d".repeat(64)]);

    const del = await call(app, "DELETE", "/api/v1/rgpd/account", null, { Authorization: `Bearer ${jwt}` });
    expect(del.status).toBe(200);

    const { rows } = await pool.query("SELECT email, username, password_hash, deleted_at FROM users WHERE uid = $1", [uid]);
    expect(rows[0].email).not.toContain("efface");
    expect(rows[0].username).not.toContain("EffacePG");
    expect(rows[0].password_hash).toBe("!");
    expect(rows[0].deleted_at).not.toBeNull();

    const kept = await pool.query("SELECT count(*)::int AS n FROM telemetry_sessions WHERE user_uid = $1", [uid]);
    expect(kept.rows[0].n).toBe(1); // preuve conservée, rattachée à un identifiant devenu anonyme

    expect((await call(app, "POST", "/api/v1/auth/login", { email: "efface@example.com", password: "MonChatDort2026!?" })).status).toBe(401);
    const up = await call(app, "POST", "/api/v1/telemetry/upload", { hardwareId: "BB50V1-P05", payloads: [{ timestamp: 1 }] }, { Authorization: `Bearer ${jwt}` });
    expect(up.status).toBe(401);

    // L'email libéré peut servir à un nouveau compte
    expect((await call(app, "POST", "/api/v1/auth/register", { email: "efface@example.com", username: "Nouveau", password: "MonChatDort2026!?" })).status).toBe(201);
  });

  test("RGPD : export, rectification et opposition au classement sur PostgreSQL", async () => {
    const reg = await call(app, "POST", "/api/v1/auth/register", { email: "export@example.com", username: "ExportPG", password: "MonChatDort2026!?" });
    const auth = { Authorization: `Bearer ${reg.body.token}` };
    await call(app, "POST", "/api/v1/hazards", { type: "pothole", lat: 45.04, lng: 3.88, description: "trou" }, auth);
    await call(app, "POST", "/api/v1/points/transact", { action: "AWARD", reason: "RIDE_COMPLETED" }, auth);

    const exp = await call(app, "GET", "/api/v1/rgpd/account", null, auth);
    expect(exp.status).toBe(200);
    expect(exp.body.account).toMatchObject({ email: "export@example.com", username: "ExportPG", leaderboardVisible: true });
    expect(exp.body.hazards).toHaveLength(1);
    expect(exp.body.pointsLedger).toEqual([expect.objectContaining({ action: "AWARD", reason: "RIDE_COMPLETED", delta: 12 })]);
    expect(exp.body.auditTrail.map((e) => e.action)).toEqual(["auth.register"]);

    const top = async () => (await call(app, "GET", "/api/v1/leaderboard", null, auth)).body.top.map((p) => p.username);
    expect(await top()).toContain("ExportPG");
    expect((await call(app, "PATCH", "/api/v1/rgpd/account", { leaderboardVisible: false }, auth)).status).toBe(200);
    expect(await top()).not.toContain("ExportPG");

    expect((await call(app, "PATCH", "/api/v1/rgpd/account", { username: "PilotePG", currentPassword: "MonChatDort2026!?" }, auth)).status).toBe(409);
    const ren = await call(app, "PATCH", "/api/v1/rgpd/account", { username: "ExportPG2", currentPassword: "MonChatDort2026!?" }, auth);
    expect(ren.body).toMatchObject({ username: "ExportPG2", leaderboardVisible: false });
  });

  test("journal d'audit en SQL : chaîne valide, ni UPDATE, ni DELETE récent, ni TRUNCATE", async () => {
    const { rows: [a] } = await pool.query("INSERT INTO users (email, username, password_hash, role) VALUES ('admin2-pg@example.com', 'Admin2PG', '!', 'admin') RETURNING uid");
    const admin = { Authorization: `Bearer ${signSovereignJwt({ uid: a.uid, role: "admin", username: "Admin" })}` };
    const v = await call(app, "GET", "/api/v1/admin/audit/verify", null, admin);
    expect(v.status).toBe(200);
    expect(v.body.valid).toBe(true);
    expect(v.body.count).toBeGreaterThan(5);

    await expect(pool.query("UPDATE audit_log SET outcome = 'failure' WHERE seq = 1")).rejects.toThrow(/INTÉGRITÉ/);
    await expect(pool.query("DELETE FROM audit_log WHERE seq = 1")).rejects.toThrow(/INTÉGRITÉ/);
    await expect(pool.query("TRUNCATE audit_log")).rejects.toThrow(/INTÉGRITÉ/);
    expect(await createPgStore({ pool: apiPool }).purgeAudit()).toBe(0); // rien n'a plus d'un an

    const { rows } = await pool.query("SELECT details::text AS d, actor_uid, target_id FROM audit_log");
    expect(rows.map((r) => r.d).join(" ")).not.toContain("@");
  });

  test("paiements Revolut (Revolut simulé) : livrés une fois, points achetés hors classement, factures", async () => {
    const { createRevolutClient } = require("../sovereign-core/server/revolut-merchant");
    const remote = new Map();
    let n = 0;
    const reply = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => "" });
    const fetchImpl = async (url, init) => {
      if (init.method === "POST") {
        const b = JSON.parse(init.body);
        n += 1;
        const o = { id: `pg-ord-${n}`, token: `tok_${n}`, state: "pending", amount: b.amount, currency: b.currency };
        remote.set(o.id, o);
        return reply(201, o);
      }
      return reply(200, remote.get(decodeURIComponent(url.split("/orders/")[1])));
    };
    const store = createPgStore({ pool: apiPool });
    // Base du VPS créée avant la migration 002 : grand livre sans « PURCHASE ». La migration l'ajoute.
    await pool.query(`ALTER TABLE points_ledger DROP CONSTRAINT points_ledger_action_check;
      ALTER TABLE points_ledger ADD CONSTRAINT points_ledger_action_check CHECK (action IN ('AWARD', 'DEDUCT'))`);
    expect(await createPgStore({ pool }).migrate()).toContain("002-paiements-revolut.sql");
    const check = await pool.query(`SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conname = 'points_ledger_action_check'`);
    expect(check.rows[0].d).toContain("PURCHASE");
    const payApp = createSovereignApp({ store, wormDir, revolut: createRevolutClient({ secretKey: "sk_test", fetchImpl }),
      paymentsOpenProducts: ["GARAGE_FEE", "POINTS_100"], revolutWebhookSecret: "wsk_pg" });
    const reg = await call(payApp, "POST", "/api/v1/auth/register", { email: "acheteur@example.com", username: "AcheteurPG", password: "MonChatDort2026!?" });
    const auth = { Authorization: `Bearer ${reg.body.token}` };

    // Pack de points : payé chez Revolut, livré par le suivi (sans webhook)
    const pts = await call(payApp, "POST", "/api/v1/payments/orders", { report_type: "POINTS_100", amount: 1 }, auth);
    expect(pts.body).toMatchObject({ amount: 299, status: "PENDING" });
    remote.get(pts.body.order_id).state = "completed";
    const s = await call(payApp, "GET", `/api/v1/payments/orders?case_id=${pts.body.case_id}`, null, auth);
    expect(s.body).toMatchObject({ paid: true, points_credited: 100, balance: 100 });
    expect((await store.completePaymentOrder(pts.body.order_id, { pointsToCredit: 100 })).alreadyProcessed).toBe(true);
    const led = await pool.query("SELECT action, reason, delta FROM points_ledger WHERE user_uid = $1", [reg.body.uid]);
    expect(led.rows).toEqual([{ action: "PURCHASE", reason: "POINTS_PURCHASE", delta: 100 }]);
    expect((await store.topPilots(50)).find((p) => p.username === "AcheteurPG")).toBeUndefined();

    // Droit d'entrée garage : livré par le webhook signé, une seule fois
    const g = await call(payApp, "POST", "/api/v1/payments/orders",
      { report_type: "GARAGE_FEE", charte: require("../sovereign-core/server/payments").GARAGE_CHARTER_VERSION }, auth);
    remote.get(g.body.order_id).state = "completed";
    const raw = JSON.stringify({ event: "ORDER_COMPLETED", order_id: g.body.order_id });
    const ts = String(Date.now());
    const sig = "v1=" + crypto.createHmac("sha256", "wsk_pg").update(`v1.${ts}.${raw}`).digest("hex");
    const hook = () => new Promise((resolve, reject) => {
      const req = { method: "POST", url: "/api/v1/webhooks/revolut", socket: { remoteAddress: "10.1.1.1" },
        headers: { "revolut-signature": sig, "revolut-request-timestamp": ts } };
      const res = { statusCode: 200, setHeader() {}, end(p) { resolve({ status: this.statusCode, body: JSON.parse(p) }); } };
      payApp.handleRequest(req, res, Buffer.from(raw)).catch(reject);
    });
    expect((await hook()).body.state).toBe("COMPLETED");
    expect((await hook()).body.alreadyProcessed).toBe(true);
    const u = await pool.query("SELECT is_certified_garage, certified_at FROM users WHERE uid = $1", [reg.body.uid]);
    expect(u.rows[0].is_certified_garage).toBe(true);
    expect(u.rows[0].certified_at).not.toBeNull();
    expect(await store.failPaymentOrder(g.body.order_id)).toBe(false); // une commande payée ne repasse jamais « refusée »

    expect((await pool.query("SELECT count(*)::int AS n FROM invoices_to_issue")).rows[0].n).toBe(2);
    expect((await store.listInvoicesToIssue()).map((i) => i.totals.ttc_cents).sort()).toEqual([299, 5000]);
    const list = await store.listPaymentOrders({ limit: 10 });
    expect(list.filter((o) => o.username === "AcheteurPG").map((o) => o.status)).toEqual(["COMPLETED", "COMPLETED"]);
    expect((await store.exportUserData(reg.body.uid)).payments).toHaveLength(2);
  });

  test("carnet de Nexus Atlas : une ligne par question, validées seules répétées, statut contrôlé par la base", async () => {
    const { normalizeQuestion } = require("../sovereign-core/server/nexus-brain");
    const store = createPgStore({ pool: apiPool });
    expect(await createPgStore({ pool }).migrate()).toContain("003-nexus-carnet.sql");
    const q = "Comment bien entretenir la chaîne de mon scooter ?";
    const a = await store.recordNexusAnswer({ questionNorm: normalizeQuestion(q), question: q, answer: "Graissez-la." });
    const b = await store.recordNexusAnswer({ questionNorm: normalizeQuestion(q), question: q, answer: "autre" });
    expect(a.created).toBe(true);
    expect(b).toEqual({ id: a.id, created: false });
    expect((await store.getNexusEntry(a.id))).toMatchObject({ timesAsked: 2, status: "a_verifier", answer: "Graissez-la." });
    expect(await store.findLearnedNexusAnswer(normalizeQuestion(q))).toBeNull();

    await store.updateNexusEntry(a.id, { status: "valide", answer: "Nettoyez puis graissez tous les 500 km.", reviewedBy: "admin-test" });
    expect(await store.findLearnedNexusAnswer(normalizeQuestion("Comment entretenir la chaîne de mon scooter ?")))
      .toEqual({ id: a.id, answer: "Nettoyez puis graissez tous les 500 km." });
    const after = await store.getNexusEntry(a.id);
    expect(after.reviewedBy).toBe("admin-test");
    expect(after.reviewedAt).toBeTruthy();
    expect((await store.listNexusNotebook({ status: "valide" })).map((e) => e.id)).toEqual([a.id]);
    await expect(pool.query("UPDATE nexus_learning SET status = 'peut-etre' WHERE id = $1", [a.id])).rejects.toThrow();
  });

  test("usine : numéro attribué sous verrou, une clé = un numéro, lien numéro ↔ clé définitif en SQL", async () => {
    const factory = { Authorization: `Bearer ${signSovereignJwt({ uid: "usine-pg", role: "factory", username: "Usine" })}` };
    const dev = () => {
      const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
      const pub = publicKey.export({ type: "spki", format: "der" }).subarray(-65).toString("hex");
      return { pub, pop: (c) => crypto.sign("sha256", Buffer.from(`mon50cc-factory-pop:${c}:${pub}`), privateKey).toString("hex") };
    };
    const reg = async (d) => {
      const ch = await call(app, "POST", "/api/v1/factory/challenge", {}, factory);
      return call(app, "POST", "/api/v1/factory/units",
        { ecdsaPublicKey: d.pub, challengeToken: ch.body.challengeToken, popSignature: d.pop(ch.body.challenge) }, factory);
    };
    const a = dev(), b = dev();
    // Deux postes en même temps : jamais le même numéro
    const [ra, rb] = await Promise.all([reg(a), reg(b)]);
    expect(new Set([ra.body.serial, rb.body.serial]).size).toBe(2);
    expect((await reg(a)).body).toMatchObject({ serial: ra.body.serial, created: false });

    await expect(pool.query("UPDATE blackbox_units SET ecdsa_public_key = $1 WHERE serial = $2", [b.pub, ra.body.serial]))
      .rejects.toThrow(/définitif/);
    await expect(pool.query("UPDATE blackbox_units SET serial = 'BB50V1-Z98' WHERE serial = $1", [ra.body.serial]))
      .rejects.toThrow(/définitif|INTÉGRITÉ|violates/i);
    await expect(pool.query("INSERT INTO blackbox_units (serial, ecdsa_public_key) VALUES ('BB50V1-Z97', $1)", [a.pub.toUpperCase()]))
      .rejects.toThrow(/uq_blackbox_units_pubkey|duplicate/);
    // Le statut (stock, vendu, activé…) reste modifiable : seul le lien est figé
    await pool.query("UPDATE blackbox_units SET status = 'SOLD' WHERE serial = $1", [ra.body.serial]);
  });
  test("espace garage et carnet d'entretien : accord du pilote, carte, effacement RGPD", async () => {
    // Comptes créés en base (la route d'inscription est limitée par adresse IP, déjà utilisée plus haut)
    const reg = async (username) => (await createPgStore({ pool: apiPool }).createUser({
      uid: crypto.randomUUID(), email: `${username.toLowerCase()}@example.com`, username, passwordHash: "!" })).uid;
    const pilote = await reg("CarnetPG");
    const garage = await reg("GaragePG");
    await pool.query("UPDATE users SET is_certified_garage = TRUE WHERE uid = $1", [garage]);
    const auth = (uid) => ({ Authorization: `Bearer ${signSovereignJwt({ uid, role: "user", username: "x" })}` });

    const fiche = { name: "Garage PG", address: "1 rue du Test, 43110 Aurec-sur-Loire", phone: null, email: "garage-pg@example.com", lat: 45.37, lng: 4.2 };
    expect((await call(app, "PATCH", "/api/v1/garage/profile", fiche, auth(pilote))).status).toBe(403);
    expect((await call(app, "PATCH", "/api/v1/garage/profile", fiche, auth(garage))).status).toBe(200);
    expect((await call(app, "GET", "/api/v1/garages")).body.garages).toContainEqual(fiche);

    const code = (await call(app, "POST", "/api/v1/maintenance/code", { km: 5000 }, auth(pilote))).body.code;
    expect((await call(app, "POST", "/api/v1/garage/clients", { code }, auth(garage))).body.client)
      .toMatchObject({ pilotUid: pilote, username: "CarnetPG", km: 5000 });
    expect((await call(app, "POST", "/api/v1/garage/clients", { code }, auth(garage))).status).toBe(404);
    expect((await call(app, "POST", "/api/v1/garage/maintenance",
      { pilotUid: pilote, category: "Pneus", description: "Avant", km: 5200 }, auth(garage))).status).toBe(200);
    const note = (category) => call(app, "POST", "/api/v1/maintenance", { category, km: 5300 }, auth(pilote));
    expect((await note("Vidange")).body.log).toMatchObject({ category: "Vidange", certified: false });
    const erreur = (await note("Bougie")).body.log.id;
    const effacer = (id) => call(app, "DELETE", `/api/v1/maintenance?id=${id}`, null, auth(pilote));
    expect((await effacer(erreur)).status).toBe(200);
    expect((await effacer(erreur)).status).toBe(404);
    expect((await effacer("99999999999999999999")).status).toBe(404);
    const carnet = (await call(app, "GET", "/api/v1/maintenance", null, auth(pilote))).body;
    expect(carnet.logs.map((l) => [l.category, l.certified, l.garageName])).toEqual([["Vidange", false, null], ["Pneus", true, "Garage PG"]]);
    const tableau = (await call(app, "GET", "/api/v1/garage/dashboard", null, auth(garage))).body;
    expect(tableau.clients[0].km).toBe(5200);
    expect(tableau.logs).toHaveLength(1);
    expect(tableau.notes).toEqual([expect.objectContaining({ clientName: "CarnetPG", category: "Vidange", km: 5300 })]);
    expect((await effacer(carnet.logs[1].id)).status).toBe(404); // intervention scellée par le garage

    const store = createPgStore({ pool: apiPool });
    expect((await store.exportUserData(pilote)).maintenance).toHaveLength(2);
    // Intervention du garage = preuve : scellée dans le coffre, ni modifiable ni effaçable en SQL
    const { rows: [scellee] } = await pool.query(
      "SELECT id, worm_storage_path, worm_sha256_hex FROM maintenance_logs WHERE pilot_uid = $1 AND garage_uid IS NOT NULL", [pilote]);
    expect(scellee.worm_storage_path).toMatch(/^worm:\/\//);
    expect(scellee.worm_sha256_hex).toMatch(/^[0-9a-f]{64}$/);
    await expect(pool.query("UPDATE maintenance_logs SET description = 'x' WHERE id = $1", [scellee.id])).rejects.toThrow(/scellée/);
    await expect(pool.query("DELETE FROM maintenance_logs WHERE id = $1", [scellee.id])).rejects.toThrow(/scellée/);

    // Compte supprimé : la note du pilote part, la preuve reste (identifiant devenu anonyme)
    await store.anonymizeUser(pilote);
    const { rows } = await pool.query("SELECT category FROM maintenance_logs WHERE pilot_uid = $1", [pilote]);
    expect(rows.map((r) => r.category)).toEqual(["Pneus"]);
    expect((await call(app, "GET", "/api/v1/garage/dashboard", null, auth(garage))).body.clients).toEqual([]);
  });
  test("preuves de plus de 5 ans : effaçables et effacées par la purge ; plus récentes toujours verrouillées", async () => {
    const store = createPgStore({ pool: apiPool });
    const uid = (await store.createUser({ uid: crypto.randomUUID(), email: "purge@example.com", username: "PurgePG", passwordHash: "!" })).uid;
    const ins = (age) => pool.query(
      `INSERT INTO telemetry_sessions (user_uid, hardware_id, frame_count, worm_storage_path, worm_sha256_hex, created_at)
       VALUES ($1, 'BB-PURGE', 1, 'worm://x', $2, NOW() - $3::interval) RETURNING session_id`, [uid, "a".repeat(64), age]);
    const { rows: [vieille] } = await ins("5 years 1 day");
    const { rows: [recente] } = await ins("4 years 11 months");
    await pool.query(
      `INSERT INTO maintenance_logs (pilot_uid, garage_uid, category, worm_storage_path, worm_sha256_hex, created_at)
       VALUES ($1, $1, 'Vidange', 'worm://y', $2, NOW() - INTERVAL '5 years 1 day'),
              ($1, $1, 'Pneus', 'worm://z', $2, NOW() - INTERVAL '1 year')`, [uid, "b".repeat(64)]);

    await expect(pool.query("DELETE FROM telemetry_sessions WHERE session_id = $1", [recente.session_id])).rejects.toThrow(/moins de 5 ans/);
    await expect(pool.query("UPDATE telemetry_sessions SET frame_count = 2 WHERE session_id = $1", [vieille.session_id])).rejects.toThrow(/INTÉGRITÉ/);

    const purge = await store.purgeExpiredProofs();
    expect(purge.telemetry).toBeGreaterThanOrEqual(1);
    expect(purge.maintenance).toBeGreaterThanOrEqual(1);
    const restes = await pool.query("SELECT session_id FROM telemetry_sessions WHERE user_uid = $1", [uid]);
    expect(restes.rows.map((r) => r.session_id)).toEqual([recente.session_id]);
    const carnet = await pool.query("SELECT category FROM maintenance_logs WHERE pilot_uid = $1", [uid]);
    expect(carnet.rows.map((r) => r.category)).toEqual(["Pneus"]);
  });
});

describe("Connexion coupée par PostgreSQL", () => {
  test("l'API ne s'arrête pas et la requête suivante passe (redémarrage de la base, 57P01)", async () => {
    const store = createPgStore({ connectionString: `postgres://postgres:test@127.0.0.1:${PORT}/mon50cc_test` });
    try {
      const { rows: [{ pid }] } = await store.pool.query("SELECT pg_backend_pid() AS pid");
      // La connexion reste ouverte et inactive dans le pool : on la coupe comme le ferait un redémarrage de la base.
      await pool.query("SELECT pg_terminate_backend($1)", [pid]);
      await new Promise((r) => setTimeout(r, 300));
      const { rows: [{ ok }] } = await store.pool.query("SELECT 1 AS ok");
      expect(ok).toBe(1);
    } finally {
      await store.pool.end();
    }
  });
});

describe("Console des boîtiers sur PostgreSQL (migration 014)", () => {
  test("états de blackbox-core acceptés, modification et historique ensemble, onglet périmé refusé", async () => {
    const store = createPgStore({ pool: apiPool });
    await createPgStore({ pool }).migrate();
    const pub = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" }).publicKey
      .export({ type: "spki", format: "der" }).subarray(-65).toString("hex");
    await store.createBlackboxUnit({ serial: "BB50V1-A90", ecdsaPublicKey: pub });
    const qa = await store.updateBlackboxUnit("BB50V1-A90", "IN_STOCK", { status: "QA", notes: "Banc" },
      { action: "STATUS_CHANGED", actorUid: null, details: { from: "IN_STOCK", to: "QA" } });
    expect(qa).toMatchObject({ status: "QA", notes: "Banc" });
    await expect(store.updateBlackboxUnit("BB50V1-A90", "IN_STOCK", { status: "STOLEN" }, { action: "X" }))
      .rejects.toMatchObject({ code: "STATUS_CHANGED" });
    expect((await store.getBlackboxHistory("BB50V1-A90")).map((h) => h.action)).toEqual(["STATUS_CHANGED", "REGISTERED"]);
    const unit = (await store.listBlackboxUnits()).find((u) => u.serial === "BB50V1-A90");
    expect(unit).toMatchObject({ status: "QA", ownerEmail: null, firmwareVersion: null });
  });
});

describe("Espace assureur sur PostgreSQL (migration 015)", () => {
  test("dossier seulement sur un accident signé du pilote ; effacé avec le compte", async () => {
    const store = createPgStore({ pool: apiPool });
    await createPgStore({ pool }).migrate();
    const uid = crypto.randomUUID();
    const autre = crypto.randomUUID();
    await store.createUser({ uid, email: `${uid}@test.fr`, username: `p${uid.slice(0, 8)}`, passwordHash: "!" });
    await store.createUser({ uid: autre, email: `${autre}@test.fr`, username: `a${autre.slice(0, 8)}`, passwordHash: "!" });
    const sessionId = crypto.randomUUID();
    await store.insertTelemetrySession({ sessionId, uid, hardwareId: "BB50V1-A91", isCrashReport: true, impactTimestamp: 1730000101,
      merkleVerified: true, merkleRootHex: "c".repeat(64), ecdsaVerified: true, frameCount: 42, wormStoragePath: "x", wormSha256Hex: "d".repeat(64) });
    expect((await store.listCrashSessions(uid)).map((s) => s.sessionId)).toEqual([sessionId]);
    const expiresAt = new Date(Date.now() + 3600 * 1000).toISOString();
    expect(await store.createLitigationCase({ caseCode: "LITIGE-PGPG-PGPG-PGPG-PGP1", uid: autre, sessionId, expiresAt })).toBeNull();
    expect(await store.createLitigationCase({ caseCode: "LITIGE-PGPG-PGPG-PGPG-PGP2", uid, sessionId, expiresAt }))
      .toMatchObject({ caseCode: "LITIGE-PGPG-PGPG-PGPG-PGP2" });
    expect(await store.getLitigationCase("LITIGE-PGPG-PGPG-PGPG-PGP2"))
      .toMatchObject({ impactTimestamp: 1730000101, frameCount: 42, ecdsaVerified: true, evidenceSha256: "d".repeat(64) });
    await store.saveInsurerProfile(uid, { siren: "552100050", name: "N", naf: "65.12Z", nafLabel: "L", address: "", postalCode: "",
      city: "", vatNumber: "FR00552100050", billingEmail: "f@test.fr" });
    expect(await store.getInsurerProfile(uid)).toMatchObject({ siren: "552100050", billingEmail: "f@test.fr" });
    const exp = await store.exportUserData(uid);
    expect(exp.insurerProfile).toMatchObject({ siren: "552100050" });
    expect(exp.litigationCases).toEqual([{ caseCode: "LITIGE-PGPG-PGPG-PGPG-PGP2", sessionId, createdAt: expect.any(String), expiresAt }]);
    await store.anonymizeUser(uid);
    expect(await store.getInsurerProfile(uid)).toBeNull();
    expect(await store.getLitigationCase("LITIGE-PGPG-PGPG-PGPG-PGP2")).toBeNull();
  });
});

test("compte suspendu : ses dangers sont masqués, puis reviennent (PostgreSQL)", async () => {
    const store = createPgStore({ pool: apiPool });
    const uid = require("crypto").randomUUID();
    await store.createUser({ uid, email: "suspendu@example.com", username: "SuspenduPg", passwordHash: "!" });
    await store.createHazard({ uid, type: "police", lat: -10, lng: -10 });
    const vus = async () => (await store.findHazardsNear({ lat: -10, lng: -10, radiusM: 500 })).length;
    expect(await store.setBanned(uid, true, "essai")).toBe(true);
    expect(await vus()).toBe(0);
    await store.setBanned(uid, false);
    expect(await vus()).toBe(1);
});

describe("Adresses officielles sur PostgreSQL (migration 017)", () => {
  const A = require("../sovereign-core/server/adresses");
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
  const ids = (l) => l.map((r) => r.idSource);

  test("pg_trgm chargé par le PostgreSQL de test, migration rejouable", async () => {
    const store = createPgStore({ pool: apiPool });
    await createPgStore({ pool }).migrate();
    await createPgStore({ pool }).migrate();
    const { rows } = await pool.query("SELECT similarity('wetstraat', 'wetsraat') AS s");
    expect(rows[0].s).toBeGreaterThan(0.3);
    await pool.query("DELETE FROM adresses_officielles");
  });

  test("recherche : fautes, accents, numéro dans la rue, %, _, pays séparés, proximité", async () => {
    const store = createPgStore({ pool: apiPool });
    await createPgStore({ pool }).migrate();
    await pool.query("DELETE FROM adresses_officielles");
    expect(await store.replaceOfficialAddresses("be", flux(BE()))).toEqual({ inserted: 3, previous: 0 });
    expect(ids(await store.searchOfficialAddresses({ pays: "be", q: "wetsraat 16" }))).toEqual(["1"]);
    expect(ids(await store.searchOfficialAddresses({ pays: "be", q: "Chaussée de Mons" }))).toEqual(["2"]);
    expect(ids(await store.searchOfficialAddresses({ pays: "be", q: "chaussee de mons" }))).toEqual(["2"]);
    expect(ids(await store.searchOfficialAddresses({ pays: "be", q: "rue du 11 novembre" }))).toEqual(["3"]);
    expect(ids(await store.searchOfficialAddresses({ pays: "be", q: "wetstraat 999" }))).toEqual(["1"]);
    for (const q of ["%", "_", "\\", "a", "", "%%"]) expect(await store.searchOfficialAddresses({ pays: "be", q })).toEqual([]);
    expect(await store.searchOfficialAddresses({ pays: "lu", q: "wetstraat" })).toEqual([]);
    expect(await store.searchOfficialAddresses({ pays: "be", q: "wetstraat", limit: 9999 })).toHaveLength(1);
    expect(await store.searchOfficialAddresses({ pays: "be", q: "mons" })).toMatchObject([
      { idSource: "2", rue: "Chaussée de Mons", numero: "100", boite: null, codePostal: "1070", commune: "Anderlecht", lat: 50.836, lng: 4.31 }]);

    await store.replaceOfficialAddresses("ch", flux([
      adr("a", "Rue Neuve", "1", "Lausanne", "1003", 46.52, 6.63, "A"),
      adr("b", "Rue Neuve", "1", "Lausanne", "1003", 46.0, 7.0, "B"),
    ]));
    expect(ids(await store.searchOfficialAddresses({ pays: "ch", q: "rue neuve 1", lat: 46.0, lng: 7.0 }))).toEqual(["b", "a"]);
    expect(ids(await store.searchOfficialAddresses({ pays: "ch", q: "rue neuve 1", lat: 46.52, lng: 6.63 }))).toEqual(["a", "b"]);

    // Près de Gand : la rue voisine avant As (nom court, loin) ; « wil » reste la ville de Wil, ni Adliswil tout proche, ni Bowil plus ressemblant.
    // Le magasin en mémoire doit classer pareil.
    const memoire = require("../sovereign-core/server/store-memory").createMemoryStore();
    for (const s of [store, memoire]) {
      await s.replaceOfficialAddresses("ch", flux([
        adr("loin", "Kerkstraat", "1", "As", "3665", 51.0, 5.58),
        adr("pres10", "Kerkstraat", "10", "Destelbergen", "9070", 51.05, 3.73),
        adr("pres", "Kerkstraat", "1", "Destelbergen", "9070", 51.05, 3.8),
        adr("adliswil", "Bahnhofstrasse", "1", "Adliswil", "8134", 47.31, 8.52),
        adr("wil", "Bahnhofstrasse", "1", "Wil (SG) Bronschhofen", "9552", 47.48, 9.03),
        adr("bowil", "Bahnhofstrasse", "1", "Bowil", "3533", 46.9, 7.7),
      ]), { minRatio: 0 });
      expect(ids(await s.searchOfficialAddresses({ pays: "ch", q: "kerkstraat 1", lat: 51.05, lng: 3.72 }))).toEqual(["pres", "loin", "pres10"]);
      expect(ids(await s.searchOfficialAddresses({ pays: "ch", q: "bahnhofstrasse 1 wil", lat: 47.37, lng: 8.54 }))).toHaveProperty("0", "wil");
    }
  });

  test("la requête de recherche utilise l'index trigramme (un ILIKE par mot)", async () => {
    const vues = [];
    // la recherche passe par un client dédié (transaction + délai) : on espionne ses requêtes
    const espion = { query: (texte, params) => pool.query(texte, params), connect: async () => {
      const c = await pool.connect();
      const q = c.query;
      const rendre = c.release;
      c.query = (texte, params) => { vues.push([texte, params]); return q.call(c, texte, params); };
      c.release = (e) => { c.query = q; c.release = rendre; return rendre.call(c, e); }; // le client rendu au pool n'est plus espionné
      return c;
    } };
    const store = createPgStore({ pool: espion });
    await createPgStore({ pool }).migrate();
    await pool.query("DELETE FROM adresses_officielles");
    // noms rares et variés : un mot ne correspond qu'à peu de lignes, l'index trigramme devient intéressant
    const mot = (i) => { const c = "bcdfghjklmnprstvz", v = "aeiou"; let r = ""; for (let n = i + 1000; n > 0; n = Math.floor(n / 17)) r += c[n % 17] + v[n % 5]; return r; };
    const lignes = Array.from({ length: 6000 }, (_, i) => adr(String(i), `Avenue ${mot(i)}`, String(i % 90), "Bruxelles", "1000", 50.8, 4.3));
    await store.replaceOfficialAddresses("be", flux(lignes));
    await pool.query("ANALYZE adresses_officielles");
    vues.length = 0;
    await store.searchOfficialAddresses({ pays: "be", q: `avenue ${mot(4321)} 12` });
    const [texte, params] = vues.find(([t]) => /FROM adresses_officielles/.test(t));
    expect(texte).not.toMatch(/ALL\(/);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL enable_seqscan = off"); // sur une petite table, PostgreSQL choisirait sinon un balayage complet
      // sur 6 000 lignes l'index (pays) paraît moins cher que le trigramme : on l'écarte (annulé par le ROLLBACK)
      await client.query("DROP INDEX idx_adresses_officielles_pays");
      const plan = (await client.query("EXPLAIN " + texte, params)).rows.map((r) => r["QUERY PLAN"]).join("\n");
      expect(plan).toMatch(/Bitmap Index Scan on idx_adresses_officielles_recherche/);
    } finally {
      // même si une assertion échoue : jamais de transaction ouverte (verrou du DROP INDEX) rendue au pool
      try { await client.query("ROLLBACK"); } catch { /* connexion déjà perdue */ }
      client.release();
    }
    await pool.query("DELETE FROM adresses_officielles");
  });

  test("recherche trop lente (> 1 s, mots très fréquents) : réponse vide, délai posé dans la transaction, connexion rendue saine", async () => {
    const vues = [];
    const client = {
      query: async (texte, params) => {
        vues.push([texte, params]);
        if (/FROM adresses_officielles/.test(texte)) throw Object.assign(new Error("canceling statement due to statement timeout"), { code: "57014" });
        return { rows: [] };
      },
      release: jest.fn(),
    };
    const store = createPgStore({ pool: { query: jest.fn(), connect: async () => client } });
    expect(await store.searchOfficialAddresses({ pays: "be", q: "rue" })).toEqual([]);
    expect(vues.map(([t]) => t.split("\n")[0].slice(0, 48))).toEqual([
      "BEGIN", "SELECT set_config('statement_timeout', $1, true)", expect.stringContaining("SELECT id_source"), "ROLLBACK"]);
    expect(vues[1][1]).toEqual(["1000"]);
    expect(client.release).toHaveBeenCalledWith(false);
    // toute autre erreur reste une erreur (la route répond 500, jamais un faux « aucun résultat »)
    client.query = async (texte) => { if (/FROM adresses_officielles/.test(texte)) throw Object.assign(new Error("panne"), { code: "XX000" }); return { rows: [] }; };
    await expect(store.searchOfficialAddresses({ pays: "be", q: "rue" })).rejects.toThrow("panne");
  });

  test("remplacement trop petit, vide ou interrompu : TOO_SMALL, les anciennes lignes restent", async () => {
    const store = createPgStore({ pool: apiPool });
    await createPgStore({ pool }).migrate();
    await pool.query("DELETE FROM adresses_officielles");
    await store.replaceOfficialAddresses("be", flux(BE()));
    await expect(store.replaceOfficialAddresses("be", flux(BE().slice(0, 1)))).rejects.toMatchObject({ code: "TOO_SMALL" });
    await expect(store.replaceOfficialAddresses("be", flux([]))).rejects.toMatchObject({ code: "TOO_SMALL" });
    async function* casse() { yield BE()[0]; throw new Error("coupé"); }
    await expect(store.replaceOfficialAddresses("be", casse())).rejects.toThrow("coupé");
    expect((await pool.query("SELECT count(*)::int AS n FROM adresses_officielles WHERE pays = 'be'")).rows[0].n).toBe(3);
    expect(await store.replaceOfficialAddresses("be", flux(BE()))).toEqual({ inserted: 3, previous: 3 });
    // plus d'un lot de 1 000 : insertion par lots
    const gros = Array.from({ length: 2500 }, (_, i) => adr(String(i), `Rue ${i}`, "1", "Gand", "9000", 51.05, 3.72));
    expect(await store.replaceOfficialAddresses("be", flux(gros))).toEqual({ inserted: 2500, previous: 3 });
    await pool.query("DELETE FROM adresses_officielles");
  });
});
