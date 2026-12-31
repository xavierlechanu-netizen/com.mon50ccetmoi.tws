/**
 * store-memory.js — Stockage en mémoire (développement et tests uniquement).
 *
 * Même contrat que store-pg.js : toutes les méthodes sont asynchrones et renvoient les mêmes
 * formes d'objets. Les données disparaissent à l'arrêt du serveur : interdit en production.
 */
"use strict";

const crypto = require("crypto");
const { StoreError } = require("./store-errors");
const { requeteRecherche } = require("./adresses");
const { sealEntry, AUDIT_RETENTION_DAYS } = require("./audit-log");
const { bestLearnedMatch, VALIDATED } = require("./nexus-brain");

/** Un danger disparaît de la carte quand les 👎 dépassent les 👍 de 2. */
const HAZARD_HIDE_AT = -2;

// --- Adresses officielles : mêmes règles que store-pg.js, en JavaScript (tests et développement) ---
function trigrammes(s) {
    const r = new Set();
    for (const m of s.split(" ").filter(Boolean)) {
        const p = "  " + m + " ";
        for (let i = 0; i + 3 <= p.length; i++) r.add(p.slice(i, i + 3));
    }
    return r;
}
/** Comme similarity() de pg_trgm : trigrammes communs / trigrammes réunis. */
function similarite(a, b) {
    const x = trigrammes(a), y = trigrammes(b);
    let c = 0;
    for (const t of x) if (y.has(t)) c++;
    const reunis = x.size + y.size - c;
    return reunis ? c / reunis : 0;
}
/** Vrai si a et b diffèrent d'une lettre au plus (ajout, retrait ou remplacement). */
function aUneLettrePres(a, b) {
    if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) i++;
    if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1);
    const [court, long] = a.length < b.length ? [a, b] : [b, a];
    return court.slice(i) === long.slice(i + 1);
}

function createMemoryStore({ blackboxUnits = [], users = [] } = {}) {
    const usersById = new Map();
    const usersByEmail = new Map();
    const usernames = new Set();
    const units = new Map();
    const sessions = [];
    const insurerProfiles = new Map(); // uid → entreprise vérifiée (espace assureur)
    const litigationCases = new Map(); // code → { uid, sessionId, createdAt, expiresAt }
    const hazards = [];
    const waitlist = new Map(); // email → date d'inscription
    const hazardVotes = new Map(); // `${hazardId}|${uid}` → 1 ou -1
    const ledger = [];
    const quotas = new Map(); // `${uid}|${jour}` → { motif: points, __unverified: points }
    const audit = []; // journal d'audit (ajout seul, chaîné : audit-log.js)
    const nexus = new Map(); // carnet d'apprentissage de Nexus Atlas, par numéro
    let nexusSeq = 0;
    const orders = new Map(); // commandes Revolut, par identifiant Revolut (payments.js)
    const invoices = new Map(); // factures à émettre, par identifiant de commande
    const firebaseErasures = []; // effacements RGPD à finir dans Firebase (migration 003)
    let firebaseErasureSeq = 0;
    const passwordResets = new Map(); // empreinte du lien → { uid, expiresAt } (migration 005)
    const profiles = new Map(); // uid → profil du pilote (migration 006)
    const achievements = new Map(); // `${uid}|${code}` → badge personnel (migration 004)
    // Espace garage et carnet d'entretien (migration 009, garages.js)
    const garageProfiles = new Map(); // uid du garage → fiche
    const garageCodes = new Map(); // empreinte du code → { pilotUid, km, expiresAt }
    const garageClients = new Map(); // `${garageUid}|${pilotUid}` → { garageUid, pilotUid, km, linkedAt }
    const maintenance = [];
    let maintenanceSeq = 0;
    const activeUser = (uid) => { const u = usersById.get(uid); return u && !u.deletedAt ? u : null; };

    // Utilisateurs pré-enregistrés (tests) : [{ uid, email?, username?, role? }]
    for (const u of users) {
        const user = {
            email: `${u.uid}@test.invalid`, username: u.uid, passwordHash: "!", role: "user",
            braveCoins: 0, createdAt: new Date().toISOString(), ...u,
        };
        usersById.set(user.uid, user);
        usersByEmail.set(user.email, user);
        usernames.add(user.username.toLowerCase());
    }

    const officialAddresses = new Map(); // pays -> lignes de adresses_officielles
    const unitHistory = []; // historique de la console des boîtiers (blackbox-admin.js)
    for (const unit of blackboxUnits) {
        units.set(unit.serial, { status: "ACTIVE", revision: "V1", ownerUid: null, ...unit });
    }

    return {
        kind: "memory",

        async ping() {},

        async createUser({ uid, email, username, passwordHash, role = "user" }) {
            if (usersByEmail.has(email)) throw new StoreError("EMAIL_TAKEN", "Cet email est déjà enregistré.");
            if (usernames.has(username.toLowerCase())) throw new StoreError("USERNAME_TAKEN", "Ce pseudonyme est déjà pris.");
            const user = { uid, email, username, passwordHash, role, braveCoins: 0, createdAt: new Date().toISOString() };
            usersById.set(uid, user);
            usersByEmail.set(email, user);
            usernames.add(username.toLowerCase());
            return { ...user };
        },

        async findUserByEmail(email) {
            const u = usersByEmail.get(email);
            return u ? { ...u } : null;
        },

        async findUserByUsername(username) {
            for (const u of usersById.values()) if (u.username.toLowerCase() === username.toLowerCase() && !u.deletedAt) return { ...u };
            return null;
        },

        async findUserById(uid) {
            const u = usersById.get(uid);
            return u && !u.deletedAt ? { ...u } : null;
        },

        async setBirthDate(uid, birthDate) {
            const u = usersById.get(uid);
            if (u && !u.deletedAt) u.birthDate = birthDate;
        },

        async updatePasswordHash(uid, passwordHash) {
            const u = usersById.get(uid);
            if (!u || u.deletedAt) return false;
            u.passwordHash = passwordHash;
            return true;
        },

        /** Mot de passe oublié : un seul lien en cours par pilote. */
        async createPasswordReset({ uid, tokenHash, expiresAt }) {
            for (const [k, r] of passwordResets) if (r.uid === uid) passwordResets.delete(k);
            passwordResets.set(tokenHash, { uid, expiresAt });
        },

        async findPasswordResetUser(tokenHash) {
            const reset = passwordResets.get(tokenHash);
            return reset && Date.parse(reset.expiresAt) > Date.now() ? this.findUserById(reset.uid) : null;
        },

        /** Lien valable : le consomme et change le mot de passe. Renvoie l'identifiant, sinon null. */
        async consumePasswordReset(tokenHash, passwordHash) {
            const reset = passwordResets.get(tokenHash);
            if (!reset || Date.parse(reset.expiresAt) <= Date.now()) return null;
            passwordResets.delete(tokenHash);
            const u = usersById.get(reset.uid);
            if (!u || u.deletedAt || u.isBanned) return null;
            u.passwordHash = passwordHash;
            u.passwordChangedAt = new Date().toISOString();
            return u.uid;
        },

        async setBanned(uid, banned) {
            const u = usersById.get(uid);
            if (!u || u.deletedAt) return false;
            u.isBanned = Boolean(banned);
            return true;
        },

        /** RGPD : identité effacée, preuves conservées sous un identifiant anonyme. */
        async anonymizeUser(uid) {
            const u = usersById.get(uid);
            if (!u || u.deletedAt) return false;
            // Reste à effacer chez Firebase (store-pg.js, même règle)
            if (u.firebaseUid || u.createdAt < "2026-11-25") {
                firebaseErasures.push({ id: ++firebaseErasureSeq, email: u.email, firebaseUid: u.firebaseUid || null,
                    requestedAt: new Date().toISOString() });
            }
            usersByEmail.delete(u.email);
            usernames.delete(u.username.toLowerCase());
            Object.assign(u, {
                email: `${uid}@supprime.invalid`,
                username: `supprime-${uid}`,
                passwordHash: "!",
                braveCoins: 0,
                firebaseUid: null,
                hideFromLeaderboard: false,
                birthDate: null,
                deletedAt: new Date().toISOString(),
            });
            // Texte libre des signalements (il peut identifier) : effacé ; le danger reste signalé
            for (const h of hazards) if (h.uid === uid) h.description = "";
            for (const k of hazardVotes.keys()) if (k.endsWith(`|${uid}`)) hazardVotes.delete(k);
            for (const [k, a] of achievements) if (a.uid === uid) achievements.delete(k);
            profiles.delete(uid);
            insurerProfiles.delete(uid);
            for (const [k, c] of litigationCases) if (c.uid === uid) litigationCases.delete(k);
            for (const [k, r] of passwordResets) if (r.uid === uid) passwordResets.delete(k);
            // Carnet et espace garage (store-pg.js, même règle)
            garageProfiles.delete(uid);
            for (const [k, c] of garageCodes) if (c.pilotUid === uid) garageCodes.delete(k);
            for (const [k, c] of garageClients) if (c.pilotUid === uid || c.garageUid === uid) garageClients.delete(k);
            // Interventions scellées par un garage : des preuves, gardées (art. 17.3.e)
            for (let i = maintenance.length - 1; i >= 0; i--) {
                if (maintenance[i].pilotUid === uid && !maintenance[i].garageUid) maintenance.splice(i, 1);
            }
            return true;
        },

        // ─── Espace garage et carnet d'entretien (migration 009) ────────────
        async saveGarageProfile(uid, { name, address, phone = null, email = null, lat, lng }) {
            garageProfiles.set(uid, { name, address, phone, email, lat, lng });
        },

        async getGarageProfile(uid) {
            const p = garageProfiles.get(uid);
            return p ? { ...p } : null;
        },

        async listCertifiedGarages() {
            return [...garageProfiles.entries()]
                .filter(([uid]) => { const u = activeUser(uid); return u && u.isCertifiedGarage && !u.isBanned; })
                .map(([, p]) => ({ ...p }))
                .sort((a, b) => a.name.localeCompare(b.name));
        },

        /** Faux si ce code est déjà pris par un autre pilote (le service en tire un autre). */
        async saveGarageCode({ pilotUid, codeHash, km = null, expiresAt }) {
            const other = garageCodes.get(codeHash);
            if (other && other.pilotUid !== pilotUid) return false;
            for (const [k, c] of garageCodes) if (c.pilotUid === pilotUid) garageCodes.delete(k);
            garageCodes.set(codeHash, { pilotUid, km, expiresAt });
            return true;
        },

        async consumeGarageCode(codeHash) {
            const c = garageCodes.get(codeHash);
            garageCodes.delete(codeHash);
            return c && Date.parse(c.expiresAt) > Date.now() && activeUser(c.pilotUid)
                ? { pilotUid: c.pilotUid, km: c.km } : null;
        },

        async linkGarageClient({ garageUid, pilotUid, km = null }) {
            const key = `${garageUid}|${pilotUid}`;
            const old = garageClients.get(key);
            const best = [old && old.km, km].filter((x) => Number.isInteger(x));
            garageClients.set(key, { garageUid, pilotUid, km: best.length ? Math.max(...best) : null,
                linkedAt: old ? old.linkedAt : new Date().toISOString() });
        },

        async unlinkGarageClient(garageUid, pilotUid) {
            return garageClients.delete(`${garageUid}|${pilotUid}`);
        },

        async isGarageClient(garageUid, pilotUid) {
            return garageClients.has(`${garageUid}|${pilotUid}`);
        },

        async listGarageClients(garageUid) {
            return [...garageClients.values()].filter((c) => c.garageUid === garageUid && activeUser(c.pilotUid))
                .map((c) => {
                    const p = profiles.get(c.pilotUid) || {};
                    return { pilotUid: c.pilotUid, username: activeUser(c.pilotUid).username, brand: p.brand || null,
                        model: p.model || null, km: c.km, linkedAt: c.linkedAt };
                });
        },

        async listPilotGarages(pilotUid) {
            return [...garageClients.values()].filter((c) => c.pilotUid === pilotUid)
                .map((c) => ({ garageId: c.garageUid, name: (garageProfiles.get(c.garageUid) || {}).name || "Garage", linkedAt: c.linkedAt }));
        },

        async addMaintenanceLog({ pilotUid, garageUid = null, category, description = "", km = null, wormStoragePath = null, wormSha256Hex = null }) {
            if (garageUid && !(wormStoragePath && wormSha256Hex)) throw new Error("Intervention de garage sans preuve scellée");
            const log = { id: ++maintenanceSeq, pilotUid, garageUid, category, description, km, wormStoragePath, wormSha256Hex,
                createdAt: new Date().toISOString() };
            maintenance.push(log);
            if (garageUid && Number.isInteger(km)) await this.linkGarageClient({ garageUid, pilotUid, km });
            return { id: log.id, category, description, km, createdAt: log.createdAt, certified: Boolean(garageUid), proofSha256: wormSha256Hex };
        },

        async listMaintenanceByPilot(pilotUid, limit = 100) {
            return maintenance.filter((m) => m.pilotUid === pilotUid).reverse().slice(0, limit)
                .map((m) => ({ id: m.id, category: m.category, description: m.description, km: m.km, createdAt: m.createdAt,
                    certified: Boolean(m.garageUid),
                    garageName: m.garageUid ? ((garageProfiles.get(m.garageUid) || {}).name || "Garage") : null,
                    proofSha256: m.wormSha256Hex }));
        },

        async listMaintenanceByGarage(garageUid, limit = 200) {
            return maintenance.filter((m) => m.garageUid === garageUid && activeUser(m.pilotUid)).reverse().slice(0, limit)
                .map((m) => ({ id: m.id, pilotUid: m.pilotUid, clientName: activeUser(m.pilotUid).username,
                    category: m.category, description: m.description, km: m.km, createdAt: m.createdAt }));
        },

        async listClientNotes(garageUid, limit = 200) {
            return maintenance.filter((m) => !m.garageUid && garageClients.has(`${garageUid}|${m.pilotUid}`) && activeUser(m.pilotUid))
                .reverse().slice(0, limit)
                .map((m) => ({ id: m.id, clientName: activeUser(m.pilotUid).username,
                    category: m.category, description: m.description, km: m.km, createdAt: m.createdAt }));
        },

        async deletePilotNote(pilotUid, id) {
            const i = maintenance.findIndex((m) => m.id === id && m.pilotUid === pilotUid && !m.garageUid);
            if (i >= 0) maintenance.splice(i, 1);
            return i >= 0;
        },

        async saveProfile(uid, { brand = null, model = null, department = null, ghostMode = false, registeredAt = null }) {
            profiles.set(uid, { brand, model, department, ghostMode: Boolean(ghostMode), registeredAt });
        },

        async getProfile(uid) {
            const p = profiles.get(uid);
            return p ? { ...p } : null;
        },

        /** Badge personnel, avec un trajet déclaré facultatif. Faux s'il était déjà attribué. */
        async grantAchievement({ uid, code, emoji, title, trip = null }) {
            const key = `${uid}|${code}`;
            if (achievements.has(key)) return false;
            achievements.set(key, { uid, code, emoji, title, trip, grantedAt: new Date().toISOString() });
            return true;
        },

        async listAchievements(uid) {
            return [...achievements.values()].filter((a) => a.uid === uid)
                .map(({ code, emoji, title, trip, grantedAt }) => ({ code, emoji, title, trip, grantedAt }));
        },

        /** Effacements RGPD à finir dans Firebase, du plus ancien au plus récent. */
        async listFirebaseErasures() {
            return firebaseErasures.map((e) => ({ ...e }));
        },

        /** Rectification (RGPD art. 16) et opposition au classement (art. 21). */
        async updateUserProfile(uid, { email, username, hideFromLeaderboard } = {}) {
            const u = usersById.get(uid);
            if (!u || u.deletedAt) throw new StoreError("USER_NOT_FOUND", "Profil utilisateur introuvable.");
            if (email !== undefined && email !== u.email && usersByEmail.has(email)) {
                throw new StoreError("EMAIL_TAKEN", "Cet email est déjà enregistré.");
            }
            if (username !== undefined && username.toLowerCase() !== u.username.toLowerCase() && usernames.has(username.toLowerCase())) {
                throw new StoreError("USERNAME_TAKEN", "Ce pseudonyme est déjà pris.");
            }
            if (email !== undefined && email !== u.email) {
                usersByEmail.delete(u.email);
                u.email = email;
                usersByEmail.set(email, u);
            }
            if (username !== undefined && username !== u.username) {
                usernames.delete(u.username.toLowerCase());
                u.username = username;
                usernames.add(username.toLowerCase());
            }
            if (hideFromLeaderboard !== undefined) u.hideFromLeaderboard = Boolean(hideFromLeaderboard);
            return { ...u };
        },

        /** Droit d'accès et portabilité (RGPD art. 15 et 20) : tout ce que le serveur garde sur le compte. */
        async exportUserData(uid) {
            const u = usersById.get(uid);
            if (!u || u.deletedAt) return null;
            return {
                account: {
                    uid: u.uid, email: u.email, username: u.username, role: u.role, braveCoins: u.braveCoins || 0,
                    leaderboardVisible: !u.hideFromLeaderboard, createdAt: u.createdAt,
                    birthDate: u.birthDate || null,

                },
                hazards: hazards.filter((h) => h.uid === uid).map(({ hazardId, type, lat, lng, description, active, createdAt }) =>
                    ({ hazardId, type, lat, lng, description, active, createdAt })),
                pointsLedger: ledger.filter((l) => l.uid === uid).map(({ action, reason, delta, balanceAfter, createdAt }) =>
                    ({ action, reason, delta, balanceAfter, createdAt: createdAt || null })),
                telemetrySessions: sessions.filter((s) => s.uid === uid).map((s) => ({
                    sessionId: s.sessionId, hardwareId: s.hardwareId, isCrashReport: s.isCrashReport,
                    impactTimestamp: s.impactTimestamp, frameCount: s.frameCount, merkleRootHex: s.merkleRootHex,
                    wormStoragePath: s.wormStoragePath, wormSha256Hex: s.wormSha256Hex, sealedAt: s.sealedAt || null,
                })),
                blackboxUnits: [...units.values()].filter((x) => x.ownerUid === uid)
                    .map(({ serial, revision, status, createdAt }) => ({ serial, revision, status, createdAt })),
                payments: [...orders.values()].filter((o) => o.uid === uid)
                    .map(({ caseId, product, amountCents, currency, status, createdAt, completedAt }) =>
                        ({ caseId, product, amountCents, currency, status, createdAt, completedAt })),
                achievements: await this.listAchievements(uid),
                profile: await this.getProfile(uid),
                maintenance: await this.listMaintenanceByPilot(uid, 10000),
                garagesAuthorized: await this.listPilotGarages(uid),
                garageProfile: await this.getGarageProfile(uid),
                insurerProfile: await this.getInsurerProfile(uid),
                litigationCases: [...litigationCases].filter(([, c]) => c.uid === uid)
                    .map(([caseCode, { sessionId, createdAt, expiresAt }]) => ({ caseCode, sessionId, createdAt, expiresAt })),
            };
        },

        // ─── Journal d'audit (ajout seul, chaîné) ───────────────────────────
        async appendAudit(event) {
            const entry = sealEntry(event, audit[audit.length - 1] || null);
            audit.push(Object.freeze({ ...entry, details: Object.freeze({ ...entry.details }) }));
            return { ...entry };
        },
        async listAudit({ afterSeq = 0, limit = 200, subjectUid = null } = {}) {
            return audit
                .filter((e) => e.seq > afterSeq && (!subjectUid || e.actorUid === subjectUid || e.targetId === subjectUid))
                .slice(0, Math.min(Math.max(limit, 1), 1000))
                .map((e) => ({ ...e, details: { ...e.details } }));
        },
        /** Preuves de plus de 5 ans (Boîte Noire, interventions de garage) : effacées (store-pg.js, même règle). */
        async purgeExpiredProofs(now = Date.now()) {
            const limit = new Date(now);
            limit.setFullYear(limit.getFullYear() - 5);
            const old = (d) => Boolean(d) && Date.parse(d) < limit.getTime();
            const before = [sessions.length, maintenance.length];
            for (let i = sessions.length - 1; i >= 0; i--) if (old(sessions[i].sealedAt)) sessions.splice(i, 1);
            for (let i = maintenance.length - 1; i >= 0; i--) {
                if (maintenance[i].garageUid && old(maintenance[i].createdAt)) maintenance.splice(i, 1);
            }
            for (const [k, c] of litigationCases) if (Date.parse(c.expiresAt) < now) litigationCases.delete(k);
            return { telemetry: before[0] - sessions.length, maintenance: before[1] - maintenance.length };
        },

        async purgeAudit(now = Date.now()) {
            const limit = now - AUDIT_RETENTION_DAYS * 24 * 3600 * 1000;
            let n = 0;
            while (audit.length && Date.parse(audit[0].at) < limit) {
                audit.shift();
                n += 1;
            }
            return n;
        },

        async migrate() {
            return [];
        },

        async getBlackboxUnit(serial) {
            const u = units.get(serial);
            return u ? { ...u } : null;
        },

        async listBlackboxUnits() {
            return [...units.values()].sort((a, b) => a.serial.localeCompare(b.serial))
                .map((u) => ({ ...u, ownerEmail: (usersById.get(u.ownerUid) || {}).email || null }));
        },

        async getBlackboxHistory(serial) {
            return unitHistory.filter((h) => h.serial === serial).reverse().map(({ serial: _s, ...h }) => h);
        },

        async updateBlackboxUnit(serial, expectedStatus, changes, history) {
            const u = units.get(serial);
            if (!u || u.status !== expectedStatus) throw new StoreError("STATUS_CHANGED", "Le boîtier a changé entre-temps : rechargez la page.");
            for (const k of ["status", "ownerUid", "activatedAt", "firmwareVersion", "bleMac", "notes"]) {
                if (k in changes) u[k] = changes[k];
            }
            u.updatedAt = new Date().toISOString();
            unitHistory.push({ serial, action: history.action, actorUid: history.actorUid || null,
                details: history.details || {}, createdAt: u.updatedAt });
            return { ...u };
        },

        async findBlackboxUnitByPublicKey(ecdsaPublicKey) {
            const k = String(ecdsaPublicKey).toLowerCase();
            for (const u of units.values()) if (String(u.ecdsaPublicKey).toLowerCase() === k) return { ...u };
            return null;
        },

        async registerFactoryUnit({ ecdsaPublicKey, revision, type, nextSerial }) {
            const existing = await this.findBlackboxUnitByPublicKey(ecdsaPublicKey);
            if (existing) return { unit: existing, created: false };
            const serial = nextSerial([...units.keys()], revision, type);
            return { unit: await this.createBlackboxUnit({ serial, revision, ecdsaPublicKey }), created: true };
        },

        async createBlackboxUnit({ serial, revision = "V1", ecdsaPublicKey, ownerUid = null }) {
            if (units.has(serial)) throw new StoreError("UNIT_EXISTS", "Boîtier déjà enregistré (la clé ne peut pas être remplacée).");
            if (await this.findBlackboxUnitByPublicKey(ecdsaPublicKey)) {
                throw new StoreError("KEY_EXISTS", "Cette clé appartient déjà à un autre boîtier.");
            }
            const unit = {
                serial,
                revision,
                ecdsaPublicKey,
                ownerUid,
                status: ownerUid ? "ACTIVE" : "IN_STOCK",
                createdAt: new Date().toISOString(),
            };
            units.set(serial, unit);
            return { ...unit };
        },

        async findTelemetrySession(uid, merkleRootHex) {
            const s = sessions.find((x) => x.uid === uid && x.merkleRootHex === merkleRootHex);
            return s ? { ...s } : null;
        },

        async listCrashSessions(uid) {
            return sessions.filter((s) => s.uid === uid && s.isCrashReport && s.ecdsaVerified).reverse().slice(0, 20)
                .map((s) => ({ sessionId: s.sessionId, hardwareId: s.hardwareId, impactTimestamp: s.impactTimestamp ?? null,
                    frameCount: s.frameCount, createdAt: s.sealedAt || null }));
        },

        async createLitigationCase({ caseCode, uid, sessionId, expiresAt }) {
            const s = sessions.find((x) => x.sessionId === sessionId && x.uid === uid && x.isCrashReport && x.ecdsaVerified);
            if (!s) return null;
            const expires = new Date(expiresAt).toISOString();
            litigationCases.set(caseCode, { uid, sessionId, createdAt: new Date().toISOString(), expiresAt: expires });
            return { caseCode, expiresAt: expires };
        },

        async getLitigationCase(caseCode) {
            const c = litigationCases.get(caseCode);
            if (!c || Date.parse(c.expiresAt) <= Date.now()) return null;
            const s = sessions.find((x) => x.sessionId === c.sessionId);
            if (!s) return null;
            return { caseCode, createdAt: c.createdAt, expiresAt: c.expiresAt, impactTimestamp: s.impactTimestamp ?? null,
                frameCount: s.frameCount, ecdsaVerified: s.ecdsaVerified, evidenceSha256: s.wormSha256Hex, sealedAt: s.sealedAt || null };
        },

        async getInsurerProfile(uid) {
            const p = insurerProfiles.get(uid);
            return p ? { ...p } : null;
        },

        async saveInsurerProfile(uid, p) {
            insurerProfiles.set(uid, { ...p, verifiedAt: new Date().toISOString() });
        },

        async insertTelemetrySession(rec) {
            const session = { ...rec };
            sessions.push(session);
            return { ...session };
        },

        // ─── Dangers ─────────────────────────────────────────────────────────
        async createHazard({ uid, type, lat, lng, description = "", appType = null }) {
            const h = { hazardId: crypto.randomUUID(), uid, type, appType, lat, lng, description, votes: 0, active: true,
                createdAt: new Date().toISOString() };
            hazards.push(h);
            return { hazardId: h.hazardId, type, appType, lat, lng, description, createdAt: h.createdAt };
        },
        async isHazardAuthor(hazardId, uid) {
            return hazards.some((h) => h.hazardId === hazardId && h.uid === uid);
        },
        async voteHazard({ hazardId, uid, vote }) {
            // Danger masqué compris : une confirmation doit pouvoir le faire revenir
            const h = hazards.find((x) => x.hazardId === hazardId);
            if (!h) return null;
            hazardVotes.set(`${hazardId}|${uid}`, vote);
            h.votes = [...hazardVotes].filter(([k]) => k.startsWith(`${hazardId}|`)).reduce((n, [, v]) => n + v, 0);
            // Retiré par son auteur : masqué, sauf si les confirmations des autres compensent son vote
            h.active = h.votes > (hazardVotes.get(`${hazardId}|${h.uid}`) === -1 ? -1 : HAZARD_HIDE_AT);
            return { votes: h.votes, active: h.active };
        },
        /** Liste d'attente de la Boîte Noire : vrai si l'adresse est nouvelle. */
        async addToWaitlist(email) {
            if (waitlist.has(email)) return false;
            waitlist.set(email, new Date().toISOString());
            return true;
        },
        async countHazardsSince(uid, sinceMs) {
            return hazards.filter((h) => h.uid === uid && Date.parse(h.createdAt) > sinceMs).length;
        },
        async findHazardsNear({ lat, lng, radiusM, limit = 200, sinceMs = 0, confirmedSinceMs = sinceMs, potholeSinceMs = sinceMs,
            trustedAgeMs = 0 }) {
            // Défaut de la route signalé au même endroit (~50 m) par un autre pilote : gardé plus longtemps
            const confirmed = (h) => ["pothole", "roadwork", "obstacle"].includes(h.type) && Date.parse(h.createdAt) > confirmedSinceMs &&
                hazards.some((o) => o.active && o.type === h.type && o.uid !== h.uid && Date.parse(o.createdAt) > confirmedSinceMs &&
                    Math.abs(o.lat - h.lat) < 0.00045 && Math.abs(o.lng - h.lng) < 0.00065);
            // Nid-de-poule : gardé si le compte de son auteur était assez ancien, ou si un autre pilote le confirme
            const trouGarde = (h) => h.type === "pothole" && Date.parse(h.createdAt) > potholeSinceMs &&
                (Date.parse(usersById.get(h.uid)?.createdAt) <= Date.parse(h.createdAt) - trustedAgeMs ||
                    [...hazardVotes].some(([k, v]) => v === 1 && k.startsWith(`${h.hazardId}|`) && !k.endsWith(`|${h.uid}`)));
            const R = 6371000;
            const rad = (d) => (d * Math.PI) / 180;
            return hazards
                .filter((h) => h.active && !usersById.get(h.uid)?.isBanned && (Date.parse(h.createdAt) > sinceMs || trouGarde(h) || confirmed(h)))
                .map((h) => {
                    const a = Math.sin(rad(h.lat - lat) / 2) ** 2 +
                        Math.cos(rad(lat)) * Math.cos(rad(h.lat)) * Math.sin(rad(h.lng - lng) / 2) ** 2;
                    return { ...h, distanceM: Math.round(2 * R * Math.asin(Math.sqrt(a))) };
                })
                .filter((h) => h.distanceM <= radiusM)
                .sort((a, b) => a.distanceM - b.distanceM)
                .slice(0, limit)
                .map(({ hazardId, type, appType, lat: la, lng: ln, description, votes, createdAt, distanceM }) =>
                    ({ hazardId, type, appType: appType || null, lat: la, lng: ln, description, votes, createdAt, distanceM }));
        },

        // ─── Points ──────────────────────────────────────────────────────────
        async applyPointsTransaction(t) {
            const user = usersById.get(t.uid);
            if (!user || user.deletedAt) throw new StoreError("USER_NOT_FOUND", "Profil utilisateur introuvable.");
            if (user.isBanned) throw new StoreError("BANNED", "Compte suspendu. Transactions bloquées.");
            if (t.idempotencyKey) {
                const prev = ledger.find((l) => l.uid === t.uid && l.idempotencyKey === t.idempotencyKey);
                if (prev) return { idempotent: true, balance: prev.balanceAfter, delta: 0 };
            }
            if (t.hazardId) {
                const h = hazards.find((x) => x.hazardId === t.hazardId);
                if (!h || h.uid !== t.uid || Date.now() - Date.parse(h.createdAt) > 48 * 3600 * 1000) {
                    throw new StoreError("PROOF_FAILED", "Signalement introuvable, trop ancien ou créé par un autre compte.");
                }
            }
            const day = new Date().toISOString().slice(0, 10);
            const quota = quotas.get(`${t.uid}|${day}`) || {};
            if (t.action === "AWARD") {
                const caps = t.checkCaps(quota);
                if (!caps.ok) throw new StoreError("CAP_REACHED", caps.reason);
            }
            const before = user.braveCoins || 0;
            if (t.action === "DEDUCT" && before < t.amount) {
                throw new StoreError("INSUFFICIENT_FUNDS", `Solde insuffisant : vous avez ${before} Pts mon50cc, il en faut ${t.amount}.`);
            }
            const delta = t.action === "DEDUCT" ? -t.amount : t.amount;
            user.braveCoins = before + delta;
            ledger.push({ uid: t.uid, action: t.action, reason: t.reason, description: t.description || t.reason,
                delta, balanceAfter: user.braveCoins, idempotencyKey: t.idempotencyKey || null,
                createdAt: new Date().toISOString() });
            if (t.action === "AWARD") {
                quota[t.reason] = (quota[t.reason] || 0) + t.amount;
                if (t.unverified) quota.__unverified = (quota.__unverified || 0) + t.amount;
                quotas.set(`${t.uid}|${day}`, quota);
            }
            return { idempotent: false, balance: user.braveCoins, delta };
        },
        // ─── Paiements Revolut (payments.js) ─────────────────────────────────
        async createPaymentOrder(o) {
            if ([...orders.values()].some((x) => x.caseId === o.caseId) || orders.has(o.revolutOrderId)) {
                throw new StoreError("ORDER_EXISTS", "Commande déjà enregistrée.");
            }
            const order = { revolutOrderId: o.revolutOrderId, caseId: o.caseId, uid: o.uid, product: o.product,
                category: o.category, amountCents: o.amountCents, currency: o.currency || "EUR", status: "PENDING",
                orderToken: o.orderToken, createdAt: new Date().toISOString(), completedAt: null,
                charterVersion: o.charterVersion || null };
            orders.set(order.revolutOrderId, order);
            return { ...order };
        },
        async findPaymentOrder(revolutOrderId) {
            const o = orders.get(revolutOrderId);
            return o ? { ...o } : null;
        },
        async findPaymentOrderByCase(caseId) {
            const o = [...orders.values()].find((x) => x.caseId === caseId);
            return o ? { ...o } : null;
        },
        async listPendingPaymentOrders(uid, product) {
            return [...orders.values()].reverse().filter((x) => x.uid === uid && x.product === product &&
                x.status === "PENDING").slice(0, 5).map((o) => ({ ...o }));
        },
        async findReusablePendingOrder(uid, product, sinceMs) {
            const o = [...orders.values()].reverse().find((x) => x.uid === uid && x.product === product &&
                x.status === "PENDING" && x.orderToken && Date.parse(x.createdAt) > sinceMs);
            return o ? { ...o } : null;
        },
        async completePaymentOrder(revolutOrderId, { pointsToCredit = 0, certifyGarage = false, goldDays = 0, invoice = null } = {}) {
            const o = orders.get(revolutOrderId);
            if (!o) return { notFound: true };
            if (o.status === "COMPLETED") return { alreadyProcessed: true, order: { ...o } };
            o.status = "COMPLETED";
            o.completedAt = new Date().toISOString();
            const user = usersById.get(o.uid);
            let balance = null;
            if (pointsToCredit > 0 && user) {
                user.braveCoins = (user.braveCoins || 0) + pointsToCredit;
                balance = user.braveCoins;
                ledger.push({ uid: o.uid, action: "PURCHASE", reason: "POINTS_PURCHASE", delta: pointsToCredit,
                    balanceAfter: balance, idempotencyKey: `revolut:${revolutOrderId}`, createdAt: o.completedAt });
            }
            if (certifyGarage && user) {
                user.isCertifiedGarage = true;
                user.certifiedAt = user.certifiedAt || o.completedAt;
            }
            if (goldDays > 0 && user) {
                const from = Math.max(Date.parse(user.premiumUntil || 0) || 0, Date.now());
                user.premiumUntil = new Date(from + goldDays * 86400000).toISOString();
            }
            if (invoice && !invoices.has(revolutOrderId)) invoices.set(revolutOrderId, { ...invoice, paid_at: o.completedAt });
            return { processed: true, balance, order: { ...o } };
        },
        async failPaymentOrder(revolutOrderId) {
            const o = orders.get(revolutOrderId);
            if (!o || o.status !== "PENDING") return false;
            o.status = "FAILED";
            return true;
        },
        async listPaymentOrders({ limit = 100 } = {}) {
            return [...orders.values()].reverse().slice(0, Math.min(Math.max(limit, 1), 500)).map((o) => {
                const u = usersById.get(o.uid);
                return { ...o, username: u ? u.username : null, firebaseUid: (u && u.firebaseUid) || null };
            });
        },
        async listInvoicesToIssue() {
            return [...invoices.values()].map((i) => ({ ...i }));
        },

        /** Historique des points d'un pilote, du plus récent au plus ancien (store-pg.js, même forme). */
        /** Articles de la boutique achetés (store-pg.js, même règle). */
        async listShopPurchases(uid) {
            return ledger.filter((l) => l.uid === uid && l.reason === "SHOP_PURCHASE" && String(l.idempotencyKey).startsWith("shop:"))
                .map((l) => l.idempotencyKey.slice(5));
        },

        async countShopPurchases(item) {
            return ledger.filter((l) => l.reason === "SHOP_PURCHASE" && l.idempotencyKey === `shop:${item}`).length;
        },

        async listPointsHistory(uid, limit = 30) {
            return ledger.filter((l) => l.uid === uid).slice(-limit).reverse()
                .map(({ action, reason, description, delta, balanceAfter, createdAt }) =>
                    ({ action, reason, description: description || reason, delta, balanceAfter, createdAt }));
        },

        // ─── Carnet d'apprentissage de Nexus Atlas (nexus-brain.js) ─────────
        async recordNexusAnswer({ questionNorm, question, answer }) {
            const existing = [...nexus.values()].find((e) => e.questionNorm === questionNorm);
            if (existing) {
                existing.timesAsked += 1;
                return { id: existing.id, created: false };
            }
            const id = ++nexusSeq;
            nexus.set(id, { id, questionNorm, question, answer, status: "a_verifier", category: null, timesAsked: 1,
                reviewNote: null, reviewedBy: null, reviewedAt: null, createdAt: new Date().toISOString() });
            return { id, created: true };
        },
        async findLearnedNexusAnswer(questionNorm) {
            const validated = [...nexus.values()].filter((e) => VALIDATED.includes(e.status));
            const hit = bestLearnedMatch(questionNorm, validated);
            return hit ? { id: hit.id, answer: hit.answer } : null;
        },
        async countNexusQuestion(id) {
            const e = nexus.get(Number(id));
            if (e) e.timesAsked += 1;
        },
        async getNexusEntry(id) {
            const e = nexus.get(Number(id));
            return e ? { ...e } : null;
        },
        async updateNexusEntry(id, { status, answer, category, reviewNote, reviewedBy } = {}) {
            const e = nexus.get(Number(id));
            if (!e) return null;
            if (status !== undefined) e.status = status;
            if (answer !== undefined) e.answer = answer;
            if (category !== undefined) e.category = category;
            if (reviewNote !== undefined) e.reviewNote = reviewNote;
            if (reviewedBy !== undefined) { e.reviewedBy = reviewedBy; e.reviewedAt = new Date().toISOString(); }
            return { ...e };
        },
        async listNexusNotebook({ status = null, limit = 100 } = {}) {
            return [...nexus.values()]
                .filter((e) => !status || e.status === status)
                .sort((a, b) => b.timesAsked - a.timesAsked || b.id - a.id)
                .slice(0, Math.min(Math.max(limit, 1), 500))
                .map((e) => ({ ...e }));
        },

        async topPilots(limit = 10) {
            const sums = new Map();
            for (const l of ledger) if (l.action === "AWARD") sums.set(l.uid, (sums.get(l.uid) || 0) + l.delta);
            return [...sums.entries()]
                .map(([uid, points]) => ({ user: usersById.get(uid), points }))
                .filter((x) => x.user && !x.user.deletedAt && !x.user.hideFromLeaderboard)
                .sort((a, b) => b.points - a.points)
                .slice(0, limit)
                .map((x) => ({ username: x.user.username, points: x.points }));
        },

        /** Remplace les adresses officielles d'un pays en une fois ; refusé (TOO_SMALL) si le nouveau fichier est vide ou trop petit. */
        async replaceOfficialAddresses(pays, lignes, { minRatio = 0.8 } = {}) {
            const nouvelles = [];
            for await (const l of lignes) nouvelles.push({ ...l });
            const previous = (officialAddresses.get(pays) || []).length;
            if (nouvelles.length === 0 || (previous > 0 && nouvelles.length < previous * minRatio)) {
                throw new StoreError("TOO_SMALL", `Registre des adresses (${pays}) trop petit : ${nouvelles.length} lignes pour ${previous} en base.`);
            }
            officialAddresses.set(pays, nouvelles);
            return { inserted: nouvelles.length, previous };
        },

        /** Recherche d'adresse : tous les mots de la rue, sinon à une lettre près ; le numéro ne fait que classer. */
        async searchOfficialAddresses({ pays, q, lat, lng, limit = 8 }) {
            const r = requeteRecherche(q);
            if (r.texte.length < 2) return [];
            const max = Math.min(20, Math.max(1, Math.trunc(Number(limit)) || 8));
            const jetons = r.jetons.length ? r.jetons : [r.numero];
            const base = officialAddresses.get(pays) || [];
            let trouvees = base.filter((a) => jetons.every((j) => a.recherche.includes(j)));
            if (!trouvees.length) {
                trouvees = base.filter((a) => {
                    const mots = a.recherche.split(" ");
                    return jetons.every((j) => mots.some((m) => aUneLettrePres(m, j)));
                });
            }
            const proche = Number.isFinite(lat) && Number.isFinite(lng);
            const classees = trouvees.map((a) => {
                const numero = a.numero.toLowerCase();
                const dist = proche ? (a.lat - lat) ** 2 + ((a.lng - lng) * Math.cos((lat * Math.PI) / 180)) ** 2 : 0;
                // même règle que store-pg.js : à moins de 20 km environ et mots entiers, le plus proche d'abord
                const entiers = jetons.every((j) => ` ${a.recherche} `.includes(` ${j} `));
                const pres = proche && Math.abs(a.lat - lat) < 0.2 && Math.abs(a.lng - lng) < 0.3 && entiers;
                return {
                    a, dist, entiers,
                    num: !r.numero || !numero.startsWith(r.numero) ? 0 : numero === r.numero ? 2 : 1,
                    pres: pres ? dist : Number.MAX_VALUE,
                    sim: similarite(a.recherche, r.texte),
                };
            });
            classees.sort((x, y) => y.num - x.num || x.pres - y.pres || y.entiers - x.entiers || y.sim - x.sim || x.dist - y.dist);
            return classees.slice(0, max).map(({ a }) => ({ ...a }));
        },

        async close() {},
    };
}

module.exports = { createMemoryStore };
