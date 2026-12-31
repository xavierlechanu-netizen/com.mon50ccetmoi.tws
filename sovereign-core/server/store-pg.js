/**
 * store-pg.js — Stockage PostgreSQL (production : OVHcloud Managed PostgreSQL, schéma db/schema.sql).
 *
 * Même contrat que store-memory.js. Requêtes paramétrées uniquement ($1, $2…) : aucune
 * concaténation de données utilisateur dans le SQL.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const { Pool } = require("pg");
const { StoreError } = require("./store-errors");
const { requeteRecherche } = require("./adresses");
const { sealEntry, AUDIT_RETENTION_DAYS } = require("./audit-log");
const { bestLearnedMatch, VALIDATED } = require("./nexus-brain");

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MIGRATIONS_DIR = path.join(__dirname, "../db/migrations");
const iso = (d) => (d instanceof Date ? d.toISOString() : d);

function mapUser(r) {
    if (!r) return null;
    return {
        uid: r.uid,
        email: r.email,
        username: r.username,
        passwordHash: r.password_hash,
        role: r.role,
        braveCoins: r.brave_coins,
        hideFromLeaderboard: Boolean(r.hide_from_leaderboard),
        isBanned: Boolean(r.is_banned),
        isCertifiedGarage: Boolean(r.is_certified_garage),
        premiumUntil: iso(r.premium_until) || null,
        createdAt: iso(r.created_at),
        passwordChangedAt: iso(r.password_changed_at) || null,
        birthDate: r.birth_date || null,
    };
}

/** Commande Revolut (table revolut_orders), même forme que store-memory.js. */
/** Entrée du carnet d'apprentissage de Nexus Atlas (table nexus_learning). */
function mapNexus(r) {
    if (!r) return null;
    return {
        id: Number(r.id), questionNorm: r.question_norm, question: r.question, answer: r.answer, status: r.status,
        category: r.category, timesAsked: r.times_asked, reviewNote: r.review_note, reviewedBy: r.reviewed_by,
        reviewedAt: iso(r.reviewed_at) || null, createdAt: iso(r.created_at),
    };
}

function mapOrder(r) {
    if (!r) return null;
    return {
        revolutOrderId: r.revolut_order_id,
        caseId: r.case_id,
        uid: r.user_uid,
        product: r.report_type,
        category: r.category,
        amountCents: r.amount_cents,
        currency: String(r.currency || "EUR").trim(),
        status: r.status,
        orderToken: r.order_token,
        createdAt: iso(r.created_at),
        completedAt: iso(r.completed_at) || null,
        charterVersion: r.charter_version || null,
    };
}

function mapAudit(r) {
    return {
        seq: Number(r.seq),
        at: iso(r.at),
        actorUid: r.actor_uid,
        actorRole: r.actor_role,
        action: r.action,
        targetType: r.target_type,
        targetId: r.target_id,
        outcome: r.outcome,
        details: r.details || {},
        prevHash: r.prev_hash,
        hash: r.hash,
    };
}

function mapUnit(r) {
    if (!r) return null;
    return {
        serial: r.serial,
        revision: r.revision,
        status: r.status,
        ecdsaPublicKey: r.ecdsa_public_key,
        ownerUid: r.owner_uid,
        firmwareVersion: r.firmware_version || null,
        bleMac: r.ble_mac || null,
        notes: r.notes || null,
        activatedAt: iso(r.activated_at) || null,
        createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : r.created_at,
        updatedAt: iso(r.updated_at) || null,
    };
}

/** Colonnes modifiables depuis la console des boîtiers (blackbox-admin.js). */
const UNIT_COLUMNS = { status: "status", ownerUid: "owner_uid", activatedAt: "activated_at",
    firmwareVersion: "firmware_version", bleMac: "ble_mac", notes: "notes" };

/** Un danger disparaît de la carte quand les 👎 dépassent les 👍 de 2. */
const HAZARD_HIDE_AT = -2;

const DELAI_RECHERCHE_ADRESSES_MS = 1000;

function createPgStore({ connectionString, pool } = {}) {
    let db = pool;
    if (!db) {
        // Délais : une base bloquée doit faire échouer la demande, pas l'attendre sans fin
        db = new Pool({ connectionString, max: 10, idleTimeoutMillis: 30000,
            connectionTimeoutMillis: 5000, statement_timeout: 10000, query_timeout: 15000 });
        // Sans écouteur, une connexion inactive coupée par la base (redémarrage, 57P01) arrête tout le processus.
        db.on("error", (e) => console.error("[PostgreSQL] connexion perdue :", e.message));
    }

    return {
        kind: "postgres",
        pool: db,

        async ping() {
            await db.query("SELECT 1");
        },

        async createUser({ uid, email, username, passwordHash, role = "user" }) {
            try {
                const { rows } = await db.query(
                    `INSERT INTO users (uid, email, username, password_hash, role)
                     VALUES ($1, $2, $3, $4, $5) RETURNING *`,
                    [uid, email, username, passwordHash, role]
                );
                return mapUser(rows[0]);
            } catch (e) {
                if (e.code === "23505") {
                    const onEmail = /email/i.test(e.constraint || "");
                    throw onEmail
                        ? new StoreError("EMAIL_TAKEN", "Cet email est déjà enregistré.")
                        : new StoreError("USERNAME_TAKEN", "Ce pseudonyme est déjà pris.");
                }
                throw e;
            }
        },

        async findUserByEmail(email) {
            const { rows } = await db.query(
                "SELECT * FROM users WHERE email = $1 AND deleted_at IS NULL", [email]
            );
            return mapUser(rows[0]);
        },

        async findUserByUsername(username) {
            const { rows } = await db.query(
                "SELECT * FROM users WHERE lower(username) = lower($1) AND deleted_at IS NULL", [username]
            );
            return mapUser(rows[0]);
        },

        async findUserById(uid) {
            if (!UUID_RE.test(String(uid))) return null;
            const { rows } = await db.query(
                "SELECT * FROM users WHERE uid = $1 AND deleted_at IS NULL", [uid]
            );
            return mapUser(rows[0]);
        },

        /** Suspension (scripts/suspendre.js) : réversible, ses signalements sont masqués tant qu'elle dure. */
        async setBanned(uid, banned, reason = null) {
            if (!UUID_RE.test(String(uid))) return false;
            const { rowCount } = await db.query(
                "UPDATE users SET is_banned = $2, ban_reason = $3, updated_at = NOW() WHERE uid = $1 AND deleted_at IS NULL",
                [uid, Boolean(banned), banned ? reason : null]
            );
            return rowCount === 1;
        },

        async setBirthDate(uid, birthDate) {
            await db.query("UPDATE users SET birth_date = $2, updated_at = NOW() WHERE uid = $1 AND deleted_at IS NULL", [uid, birthDate]);
        },

        async updatePasswordHash(uid, passwordHash) {
            if (!UUID_RE.test(String(uid))) return false;
            const { rowCount } = await db.query(
                "UPDATE users SET password_hash = $2, updated_at = NOW() WHERE uid = $1 AND deleted_at IS NULL",
                [uid, passwordHash]
            );
            return rowCount === 1;
        },

        /**
         * RGPD art. 17 : l'identité est effacée (email, pseudo, mot de passe, clés biométriques).
         * Les preuves (télémétrie, grand livre) sont conservées sous l'identifiant devenu anonyme
         * (art. 17.3.e : constatation et défense de droits en justice). Une suppression physique
         * serait d'ailleurs refusée par les triggers d'immuabilité.
         */
        async anonymizeUser(uid) {
            if (!UUID_RE.test(String(uid))) return false;
            const client = await db.connect();
            try {
                await client.query("BEGIN");
                // Reste à effacer chez Firebase tant que le déménagement n'est pas fini (migration 003) :
                // noté AVANT l'anonymisation, qui retire l'email et l'identifiant Firebase.
                await client.query(
                    `INSERT INTO rgpd_firebase_a_effacer (email, firebase_uid)
                     SELECT email, firebase_uid FROM users WHERE uid = $1 AND deleted_at IS NULL
                        AND (firebase_uid IS NOT NULL OR created_at < '2026-11-25')`,
                    [uid]
                );
                const { rowCount } = await client.query(
                    `UPDATE users SET email = $2, username = $3, password_hash = '!', brave_coins = 0, firebase_uid = NULL,
                            is_premium = FALSE, premium_plan = NULL, ban_reason = NULL, hide_from_leaderboard = FALSE,
                            birth_date = NULL,
                            deleted_at = NOW(), updated_at = NOW()
                      WHERE uid = $1 AND deleted_at IS NULL`,
                    [uid, `${uid}@supprime.invalid`, `supprime-${uid}`]
                );
                if (rowCount === 0) {
                    await client.query("ROLLBACK");
                    return false;
                }
                await client.query("DELETE FROM pilot_achievements WHERE user_uid = $1", [uid]);
                await client.query("DELETE FROM pilot_profiles WHERE user_uid = $1", [uid]);
                await client.query("DELETE FROM password_reset_tokens WHERE user_uid = $1", [uid]);
                // Carnet et espace garage (migration 009) : les notes du pilote sont effacées ; les
                // interventions scellées par un garage sont des preuves et restent (art. 17.3.e).
                await client.query("DELETE FROM maintenance_logs WHERE pilot_uid = $1 AND garage_uid IS NULL", [uid]);
                await client.query("DELETE FROM garage_clients WHERE pilot_uid = $1 OR garage_uid = $1", [uid]);
                await client.query("DELETE FROM garage_access_codes WHERE pilot_uid = $1", [uid]);
                await client.query("DELETE FROM garage_profiles WHERE user_uid = $1", [uid]);
                // Texte libre des signalements (il peut identifier) : effacé ; le danger reste signalé
                await client.query("UPDATE hazards SET description = '' WHERE user_uid = $1 AND description <> ''", [uid]);
                await client.query("DELETE FROM hazard_votes WHERE user_uid = $1", [uid]);
                // Espace assureur (migration 015) : entreprise et dossiers ouverts
                await client.query("DELETE FROM insurer_profiles WHERE uid = $1", [uid]);
                await client.query("DELETE FROM litigation_cases WHERE user_uid = $1", [uid]);
                await client.query("COMMIT");
                return true;
            } catch (e) {
                await client.query("ROLLBACK").catch(() => {});
                throw e;
            } finally {
                client.release();
            }
        },

        /** Mot de passe oublié : un seul lien en cours par pilote. */
        async createPasswordReset({ uid, tokenHash, expiresAt }) {
            await db.query(
                `INSERT INTO password_reset_tokens (user_uid, token_hash, expires_at) VALUES ($1, $2, $3)
                 ON CONFLICT (user_uid) DO UPDATE SET token_hash = EXCLUDED.token_hash, expires_at = EXCLUDED.expires_at`,
                [uid, tokenHash, expiresAt]
            );
        },

        /** Compte d'un lien encore valable, sans le consommer. */
        async findPasswordResetUser(tokenHash) {
            const { rows } = await db.query(
                `SELECT u.* FROM users u JOIN password_reset_tokens t ON t.user_uid = u.uid
                  WHERE t.token_hash = $1 AND t.expires_at > NOW() AND u.deleted_at IS NULL`,
                [tokenHash]
            );
            return mapUser(rows[0]);
        },

        /** Lien valable : le consomme et change le mot de passe en une seule requête. Sinon null. */
        async consumePasswordReset(tokenHash, passwordHash) {
            const { rows } = await db.query(
                `WITH t AS (DELETE FROM password_reset_tokens WHERE token_hash = $1 AND expires_at > NOW() RETURNING user_uid)
                 UPDATE users u SET password_hash = $2, password_changed_at = NOW(), updated_at = NOW()
                 FROM t WHERE u.uid = t.user_uid AND u.deleted_at IS NULL AND u.is_banned IS NOT TRUE
                 RETURNING u.uid`,
                [tokenHash, passwordHash]
            );
            return rows[0] ? rows[0].uid : null;
        },

        async saveProfile(uid, { brand = null, model = null, department = null, ghostMode = false, registeredAt = null }) {
            await db.query(
                `INSERT INTO pilot_profiles (user_uid, brand, model, department, ghost_mode, registered_at)
                 VALUES ($1, $2, $3, $4, $5, $6)
                 ON CONFLICT (user_uid) DO UPDATE SET brand = EXCLUDED.brand, model = EXCLUDED.model,
                   department = EXCLUDED.department, ghost_mode = EXCLUDED.ghost_mode,
                   registered_at = EXCLUDED.registered_at, updated_at = NOW()`,
                [uid, brand, model, department, Boolean(ghostMode), registeredAt]
            );
        },

        async getProfile(uid) {
            if (!UUID_RE.test(String(uid))) return null;
            const { rows: [p] } = await db.query("SELECT * FROM pilot_profiles WHERE user_uid = $1", [uid]);
            return p ? { brand: p.brand, model: p.model, department: p.department, ghostMode: p.ghost_mode, registeredAt: iso(p.registered_at) } : null;
        },

        // ─── Espace garage et carnet d'entretien (migration 009, garages.js) ─
        async saveGarageProfile(uid, { name, address, phone = null, email = null, lat, lng }) {
            await db.query(
                `INSERT INTO garage_profiles (user_uid, name, address, phone, email, lat, lng) VALUES ($1, $2, $3, $4, $5, $6, $7)
                 ON CONFLICT (user_uid) DO UPDATE SET name = EXCLUDED.name, address = EXCLUDED.address,
                   phone = EXCLUDED.phone, email = EXCLUDED.email, lat = EXCLUDED.lat, lng = EXCLUDED.lng, updated_at = NOW()`,
                [uid, name, address, phone, email, lat, lng]
            );
        },

        async getGarageProfile(uid) {
            if (!UUID_RE.test(String(uid))) return null;
            const { rows: [p] } = await db.query("SELECT name, address, phone, email, lat, lng FROM garage_profiles WHERE user_uid = $1", [uid]);
            return p ? { name: p.name, address: p.address, phone: p.phone, email: p.email, lat: p.lat, lng: p.lng } : null;
        },

        async listCertifiedGarages() {
            const { rows } = await db.query(
                `SELECT g.name, g.address, g.phone, g.email, g.lat, g.lng FROM garage_profiles g JOIN users u ON u.uid = g.user_uid
                  WHERE u.is_certified_garage AND u.deleted_at IS NULL AND u.is_banned IS NOT TRUE ORDER BY g.name`
            );
            return rows.map((p) => ({ name: p.name, address: p.address, phone: p.phone, email: p.email, lat: p.lat, lng: p.lng }));
        },

        /** Faux si ce code est déjà pris par un autre pilote (le service en tire un autre). */
        async saveGarageCode({ pilotUid, codeHash, km = null, expiresAt }) {
            try {
                await db.query(
                    `INSERT INTO garage_access_codes (pilot_uid, code_hash, km, expires_at) VALUES ($1, $2, $3, $4)
                     ON CONFLICT (pilot_uid) DO UPDATE SET code_hash = EXCLUDED.code_hash, km = EXCLUDED.km, expires_at = EXCLUDED.expires_at`,
                    [pilotUid, codeHash, km, expiresAt]
                );
                return true;
            } catch (e) {
                if (e.code === "23505") return false;
                throw e;
            }
        },

        async consumeGarageCode(codeHash) {
            const { rows: [c] } = await db.query(
                `WITH c AS (DELETE FROM garage_access_codes WHERE code_hash = $1 RETURNING pilot_uid, km, expires_at)
                 SELECT c.pilot_uid, c.km FROM c JOIN users u ON u.uid = c.pilot_uid
                  WHERE c.expires_at > NOW() AND u.deleted_at IS NULL`,
                [codeHash]
            );
            return c ? { pilotUid: c.pilot_uid, km: c.km } : null;
        },

        async linkGarageClient({ garageUid, pilotUid, km = null }) {
            await db.query(
                `INSERT INTO garage_clients (garage_uid, pilot_uid, km) VALUES ($1, $2, $3)
                 ON CONFLICT (garage_uid, pilot_uid) DO UPDATE SET km = GREATEST(garage_clients.km, EXCLUDED.km)`,
                [garageUid, pilotUid, km]
            );
        },

        async unlinkGarageClient(garageUid, pilotUid) {
            if (!UUID_RE.test(String(garageUid)) || !UUID_RE.test(String(pilotUid))) return false;
            const { rowCount } = await db.query("DELETE FROM garage_clients WHERE garage_uid = $1 AND pilot_uid = $2", [garageUid, pilotUid]);
            return rowCount === 1;
        },

        async isGarageClient(garageUid, pilotUid) {
            if (!UUID_RE.test(String(garageUid)) || !UUID_RE.test(String(pilotUid))) return false;
            const { rowCount } = await db.query("SELECT 1 FROM garage_clients WHERE garage_uid = $1 AND pilot_uid = $2", [garageUid, pilotUid]);
            return rowCount === 1;
        },

        async listGarageClients(garageUid) {
            const { rows } = await db.query(
                `SELECT c.pilot_uid, u.username, p.brand, p.model, c.km, c.linked_at FROM garage_clients c
                   JOIN users u ON u.uid = c.pilot_uid LEFT JOIN pilot_profiles p ON p.user_uid = c.pilot_uid
                  WHERE c.garage_uid = $1 AND u.deleted_at IS NULL ORDER BY c.linked_at DESC`,
                [garageUid]
            );
            return rows.map((r) => ({ pilotUid: r.pilot_uid, username: r.username, brand: r.brand, model: r.model,
                km: r.km, linkedAt: iso(r.linked_at) }));
        },

        async listPilotGarages(pilotUid) {
            const { rows } = await db.query(
                `SELECT c.garage_uid, g.name, c.linked_at FROM garage_clients c LEFT JOIN garage_profiles g ON g.user_uid = c.garage_uid
                  WHERE c.pilot_uid = $1 ORDER BY c.linked_at`,
                [pilotUid]
            );
            return rows.map((r) => ({ garageId: r.garage_uid, name: r.name || "Garage", linkedAt: iso(r.linked_at) }));
        },

        async addMaintenanceLog({ pilotUid, garageUid = null, category, description = "", km = null, wormStoragePath = null, wormSha256Hex = null }) {
            const { rows: [m] } = await db.query(
                `INSERT INTO maintenance_logs (pilot_uid, garage_uid, category, description, km, worm_storage_path, worm_sha256_hex)
                 VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, created_at`,
                [pilotUid, garageUid, category, description, km, wormStoragePath, wormSha256Hex]
            );
            if (garageUid && Number.isInteger(km)) await this.linkGarageClient({ garageUid, pilotUid, km });
            return { id: Number(m.id), category, description, km, createdAt: iso(m.created_at), certified: Boolean(garageUid),
                proofSha256: wormSha256Hex };
        },

        async listMaintenanceByPilot(pilotUid, limit = 100) {
            if (!UUID_RE.test(String(pilotUid))) return [];
            const { rows } = await db.query(
                `SELECT m.id, m.category, m.description, m.km, m.created_at, m.garage_uid, m.worm_sha256_hex, g.name AS garage_name
                   FROM maintenance_logs m LEFT JOIN garage_profiles g ON g.user_uid = m.garage_uid
                  WHERE m.pilot_uid = $1 ORDER BY m.created_at DESC, m.id DESC LIMIT $2`,
                [pilotUid, limit]
            );
            return rows.map((r) => ({ id: Number(r.id), category: r.category, description: r.description, km: r.km,
                createdAt: iso(r.created_at), certified: Boolean(r.garage_uid), garageName: r.garage_uid ? (r.garage_name || "Garage") : null,
                proofSha256: r.worm_sha256_hex || null }));
        },

        async listMaintenanceByGarage(garageUid, limit = 200) {
            const { rows } = await db.query(
                `SELECT m.id, m.pilot_uid, u.username, m.category, m.description, m.km, m.created_at
                   FROM maintenance_logs m JOIN users u ON u.uid = m.pilot_uid
                  WHERE m.garage_uid = $1 AND u.deleted_at IS NULL ORDER BY m.created_at DESC, m.id DESC LIMIT $2`,
                [garageUid, limit]
            );
            return rows.map((r) => ({ id: Number(r.id), pilotUid: r.pilot_uid, clientName: r.username, category: r.category,
                description: r.description, km: r.km, createdAt: iso(r.created_at) }));
        },

        /** Carnet amateur des pilotes qui ont donné leur accord à ce garage (et ne l'ont pas retiré). */
        async listClientNotes(garageUid, limit = 200) {
            const { rows } = await db.query(
                `SELECT m.id, u.username, m.category, m.description, m.km, m.created_at
                   FROM garage_clients c JOIN maintenance_logs m ON m.pilot_uid = c.pilot_uid AND m.garage_uid IS NULL
                   JOIN users u ON u.uid = c.pilot_uid
                  WHERE c.garage_uid = $1 AND u.deleted_at IS NULL ORDER BY m.created_at DESC, m.id DESC LIMIT $2`,
                [garageUid, limit]
            );
            return rows.map((r) => ({ id: Number(r.id), clientName: r.username, category: r.category,
                description: r.description, km: r.km, createdAt: iso(r.created_at) }));
        },

        async deletePilotNote(pilotUid, id) {
            if (!Number.isSafeInteger(id)) return false;
            const { rowCount } = await db.query(
                "DELETE FROM maintenance_logs WHERE id = $1 AND pilot_uid = $2 AND garage_uid IS NULL", [id, pilotUid]);
            return rowCount === 1;
        },

        /** Badge personnel, avec un trajet déclaré facultatif. Faux s'il était déjà attribué. */
        async grantAchievement({ uid, code, emoji, title, trip = null }) {
            const { rowCount } = await db.query(
                `INSERT INTO pilot_achievements (user_uid, code, emoji, title, trip) VALUES ($1, $2, $3, $4, $5)
                 ON CONFLICT (user_uid, code) DO NOTHING`,
                [uid, code, emoji, title, trip ? JSON.stringify(trip) : null]
            );
            return rowCount === 1;
        },

        async listAchievements(uid) {
            if (!UUID_RE.test(String(uid))) return [];
            const { rows } = await db.query(
                "SELECT code, emoji, title, trip, granted_at FROM pilot_achievements WHERE user_uid = $1 ORDER BY granted_at", [uid]
            );
            return rows.map((r) => ({ code: r.code, emoji: r.emoji, title: r.title, trip: r.trip, grantedAt: iso(r.granted_at) }));
        },

        /** Effacements RGPD à finir dans Firebase, du plus ancien au plus récent. */
        async listFirebaseErasures() {
            const { rows } = await db.query(
                "SELECT id, email, firebase_uid, demande_le FROM rgpd_firebase_a_effacer ORDER BY id"
            );
            return rows.map((r) => ({ id: Number(r.id), email: r.email, firebaseUid: r.firebase_uid || null,
                requestedAt: new Date(r.demande_le).toISOString() }));
        },

        /** Rectification (RGPD art. 16) et opposition au classement (art. 21). */
        async updateUserProfile(uid, { email, username, hideFromLeaderboard } = {}) {
            if (!UUID_RE.test(String(uid))) throw new StoreError("USER_NOT_FOUND", "Profil utilisateur introuvable.");
            try {
                const { rows } = await db.query(
                    `UPDATE users SET email = COALESCE($2, email), username = COALESCE($3, username),
                            hide_from_leaderboard = COALESCE($4, hide_from_leaderboard), updated_at = NOW()
                      WHERE uid = $1 AND deleted_at IS NULL RETURNING *`,
                    [uid, email === undefined ? null : email, username === undefined ? null : username,
                        hideFromLeaderboard === undefined ? null : Boolean(hideFromLeaderboard)]
                );
                if (!rows[0]) throw new StoreError("USER_NOT_FOUND", "Profil utilisateur introuvable.");
                return mapUser(rows[0]);
            } catch (e) {
                if (e.code === "23505") {
                    const onEmail = /email/i.test(e.constraint || "");
                    throw onEmail
                        ? new StoreError("EMAIL_TAKEN", "Cet email est déjà enregistré.")
                        : new StoreError("USERNAME_TAKEN", "Ce pseudonyme est déjà pris.");
                }
                throw e;
            }
        },

        /** Droit d'accès et portabilité (RGPD art. 15 et 20) : tout ce que le serveur garde sur le compte. */
        async exportUserData(uid) {
            const user = await this.findUserById(uid);
            if (!user) return null;
            const [hz, led, tel, bb, pay, achievements, profile, cases] = await Promise.all([
                db.query(`SELECT hazard_id, type, lat, lng, description, active, created_at FROM hazards
                           WHERE user_uid = $1 ORDER BY created_at`, [uid]),
                db.query(`SELECT action, reason, delta, balance_after, created_at FROM points_ledger
                           WHERE user_uid = $1 ORDER BY created_at`, [uid]),
                db.query(`SELECT session_id, hardware_id, is_crash_report, impact_timestamp, frame_count, merkle_root_hex,
                                 worm_storage_path, worm_sha256_hex, created_at FROM telemetry_sessions
                           WHERE user_uid = $1 ORDER BY created_at`, [uid]),
                db.query("SELECT serial, revision, status, created_at FROM blackbox_units WHERE owner_uid = $1 ORDER BY serial", [uid]),
                db.query("SELECT * FROM revolut_orders WHERE user_uid = $1 ORDER BY created_at", [uid]),
                this.listAchievements(uid),
                this.getProfile(uid),
                db.query("SELECT case_code, session_id, created_at, expires_at FROM litigation_cases WHERE user_uid = $1 ORDER BY created_at", [uid]),
            ]);
            return {
                account: {
                    uid: user.uid, email: user.email, username: user.username, role: user.role,
                    braveCoins: user.braveCoins, leaderboardVisible: !user.hideFromLeaderboard, createdAt: user.createdAt,
                    birthDate: user.birthDate,

                },
                hazards: hz.rows.map((r) => ({ hazardId: r.hazard_id, type: r.type, lat: r.lat, lng: r.lng,
                    description: r.description, active: r.active, createdAt: iso(r.created_at) })),
                pointsLedger: led.rows.map((r) => ({ action: r.action, reason: r.reason, delta: r.delta,
                    balanceAfter: r.balance_after, createdAt: iso(r.created_at) })),
                telemetrySessions: tel.rows.map((r) => ({ sessionId: r.session_id, hardwareId: r.hardware_id,
                    isCrashReport: r.is_crash_report, impactTimestamp: r.impact_timestamp === null ? null : Number(r.impact_timestamp),
                    frameCount: r.frame_count, merkleRootHex: r.merkle_root_hex, wormStoragePath: r.worm_storage_path,
                    wormSha256Hex: r.worm_sha256_hex, sealedAt: iso(r.created_at) })),
                blackboxUnits: bb.rows.map((r) => ({ serial: r.serial, revision: r.revision, status: r.status, createdAt: iso(r.created_at) })),
                payments: pay.rows.map(mapOrder).map(({ caseId, product, amountCents, currency, status, createdAt, completedAt }) =>
                    ({ caseId, product, amountCents, currency, status, createdAt, completedAt })),
                achievements,
                profile,
                maintenance: await this.listMaintenanceByPilot(uid, 10000),
                garagesAuthorized: await this.listPilotGarages(uid),
                garageProfile: await this.getGarageProfile(uid),
                insurerProfile: await this.getInsurerProfile(uid),
                litigationCases: cases.rows.map((r) => ({ caseCode: r.case_code, sessionId: r.session_id,
                    createdAt: iso(r.created_at), expiresAt: iso(r.expires_at) })),
            };
        },

        // ─── Journal d'audit (ajout seul, chaîné : audit-log.js) ────────────

        /** Écrit une entrée sous verrou : deux requêtes simultanées ne cassent jamais la chaîne. */
        async appendAudit(event) {
            const client = await db.connect();
            try {
                await client.query("BEGIN");
                await client.query("SELECT pg_advisory_xact_lock(hashtext('audit_log'))");
                const { rows } = await client.query("SELECT seq, hash FROM audit_log ORDER BY seq DESC LIMIT 1");
                const entry = sealEntry(event, rows[0] ? { seq: Number(rows[0].seq), hash: rows[0].hash } : null);
                await client.query(
                    `INSERT INTO audit_log (seq, at, actor_uid, actor_role, action, target_type, target_id, outcome, details, prev_hash, hash)
                     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
                    [entry.seq, entry.at, entry.actorUid, entry.actorRole, entry.action, entry.targetType, entry.targetId,
                        entry.outcome, JSON.stringify(entry.details), entry.prevHash, entry.hash]
                );
                await client.query("COMMIT");
                return entry;
            } catch (e) {
                await client.query("ROLLBACK").catch(() => {});
                throw e;
            } finally {
                client.release();
            }
        },

        async listAudit({ afterSeq = 0, limit = 200, subjectUid = null } = {}) {
            const max = Math.min(Math.max(Number(limit) || 200, 1), 1000);
            const { rows } = subjectUid
                ? await db.query(
                    `SELECT * FROM audit_log WHERE seq > $1 AND (actor_uid = $2 OR target_id = $2) ORDER BY seq LIMIT $3`,
                    [afterSeq, subjectUid, max])
                : await db.query("SELECT * FROM audit_log WHERE seq > $1 ORDER BY seq LIMIT $2", [afterSeq, max]);
            return rows.map(mapAudit);
        },

        /** Purge des entrées de plus d'un an (seule suppression que le trigger accepte). */
        async purgeAudit() {
            const { rowCount } = await db.query(
                `DELETE FROM audit_log WHERE at < NOW() - make_interval(days => $1)`, [AUDIT_RETENTION_DAYS]
            );
            return rowCount;
        },

        /** Preuves de plus de 5 ans (Boîte Noire, interventions de garage) : effacées (migrations 009 et 011). */
        async purgeExpiredProofs() {
            const tel = await db.query("DELETE FROM telemetry_sessions WHERE created_at < NOW() - INTERVAL '5 years'");
            const mnt = await db.query(
                "DELETE FROM maintenance_logs WHERE garage_uid IS NOT NULL AND created_at < NOW() - INTERVAL '5 years'"
            );
            // Dossiers assureur : valables 72 h seulement (migration 015)
            await db.query("DELETE FROM litigation_cases WHERE expires_at < NOW()");
            return { telemetry: tel.rowCount, maintenance: mnt.rowCount };
        },

        /** Migrations db/migrations/*.sql, rejouables sans effet, appliquées au démarrage. */
        async migrate(dir = MIGRATIONS_DIR) {
            const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /^\d+.*\.sql$/.test(f)).sort() : [];
            for (const f of files) await db.query(fs.readFileSync(path.join(dir, f), "utf8"));
            return files;
        },

        /**
         * Remplace les adresses officielles d'un pays dans une seule transaction : si le nouveau fichier est
         * vide ou a perdu plus de 20 % des lignes (TOO_SMALL), tout est annulé et l'ancien reste en place.
         * shortcut: suppression puis insertion dans une transaction, la table gonfle un peu entre deux
         * nettoyages automatiques ; passer à une table de remplacement si la base grossit trop.
         */
        async replaceOfficialAddresses(pays, lignes, { minRatio = 0.8 } = {}) {
            const client = await db.connect();
            let cassee = false; // ROLLBACK impossible : la connexion est détruite au lieu de retourner au pool
            try {
                await client.query("BEGIN");
                const previous = (await client.query("SELECT count(*)::int AS n FROM adresses_officielles WHERE pays = $1", [pays])).rows[0].n;
                await client.query("DELETE FROM adresses_officielles WHERE pays = $1", [pays]);
                let inserted = 0;
                let lot = [];
                const vider = async () => {
                    if (!lot.length) return;
                    const col = (k) => lot.map((l) => l[k] ?? null);
                    await client.query(
                        `INSERT INTO adresses_officielles (pays, id_source, rue, numero, boite, code_postal, commune, lat, lng, recherche)
                         SELECT $1, * FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::float8[], $9::float8[], $10::text[])`,
                        [pays, col("idSource"), col("rue"), col("numero"), col("boite"), col("codePostal"), col("commune"), col("lat"), col("lng"), col("recherche")]);
                    inserted += lot.length;
                    lot = [];
                };
                for await (const l of lignes) {
                    lot.push(l);
                    if (lot.length >= 1000) await vider();
                }
                await vider();
                if (inserted === 0 || (previous > 0 && inserted < previous * minRatio)) {
                    throw new StoreError("TOO_SMALL", `Registre des adresses (${pays}) trop petit : ${inserted} lignes pour ${previous} en base.`);
                }
                await client.query("COMMIT");
                return { inserted, previous };
            } catch (e) {
                cassee = await client.query("ROLLBACK").then(() => false, () => true);
                throw e;
            } finally {
                client.release(cassee);
            }
        },

        /**
         * Recherche d'adresse. 1re passe : tous les mots de la rue (hors numéro) contenus dans la ligne ;
         * le numéro ne fait que classer (« Rue du 11 Novembre » existe). Si rien : passe floue par trigrammes.
         * Les mots sont des paramètres, jamais du SQL ; %, _ et \ y sont échappés.
         */
        async searchOfficialAddresses({ pays, q, lat, lng, limit = 8 }) {
            const r = requeteRecherche(q);
            if (r.texte.length < 2) return [];
            const max = Math.min(20, Math.max(1, Math.trunc(Number(limit)) || 8));
            const motif = (s) => s.replace(/[\\%_]/g, "\\$&");
            const jetons = (r.jetons.length ? r.jetons : [r.numero]).map((j) => `%${motif(j)}%`);
            const proche = Number.isFinite(lat) && Number.isFinite(lng);
            const commun = [pays, r.texte, r.numero ? `${motif(r.numero)}%` : null, proche ? lat : null, proche ? lng : null, max];
            const colonnes = "id_source, rue, numero, boite, code_postal, commune, lat, lng, recherche";
            const distance = "(lat - $4::float8) ^ 2 + ((lng - $5::float8) * cos(radians($4::float8))) ^ 2";
            const fin = (avant, score) => `ORDER BY (CASE WHEN numero ILIKE rtrim($3, '%') THEN 2 WHEN numero ILIKE $3 THEN 1 ELSE 0 END) DESC,
                ${avant}${score} DESC, ${distance} ASC LIMIT $6`;
            // Une condition ILIKE par mot : seul un ILIKE isolé peut utiliser l'index GIN (pas ILIKE ALL(tableau)).
            // Seuls les repères $n sont écrits dans le SQL, les mots restent des paramètres.
            const conditions = jetons.map((_, i) => `recherche ILIKE $${i + 7}`).join(" AND ");
            // À moins de 20 km environ et avec les mots entiers, le plus proche d'abord : la ressemblance seule favorise les
            // communes au nom court (« kerkstraat 1 » depuis Gand donnait As). Mots entiers, même loin : « wil » n'est pas « Bowil ».
            const entiers = jetons.map((_, i) => `' ' || recherche || ' ' LIKE '% ' || trim('%' from $${i + 7}) || ' %'`).join(" AND ");
            const pres = `(CASE WHEN abs(lat - $4::float8) < 0.2 AND abs(lng - $5::float8) < 0.3 AND ${entiers} THEN ${distance} END) ASC NULLS LAST, (${entiers}) DESC, `;
            // 21/12/2026, mesuré sur 6,5 M d'adresses belges : « rue » 6 s, « straat » 9 s, « 16 » 5 s (des millions de lignes
            // à classer). Plus d'une seconde = on abandonne, la recherche répond « rien » et le client garde Photon, comme avant.
            const client = await db.connect();
            let cassee = false;
            try {
                await client.query("BEGIN");
                await client.query("SELECT set_config('statement_timeout', $1, true)", [String(DELAI_RECHERCHE_ADRESSES_MS)]);
                let { rows } = await client.query(
                    `SELECT ${colonnes} FROM adresses_officielles WHERE pays = $1 AND ${conditions}
                     ${fin(pres, "similarity(recherche, $2)")}`, [...commun, ...jetons]);
                if (!rows.length) {
                    await client.query("SELECT set_config('pg_trgm.word_similarity_threshold', '0.4', true)");
                    rows = (await client.query(
                        `SELECT ${colonnes} FROM adresses_officielles WHERE pays = $1 AND $2 <% recherche
                         ${fin("", "word_similarity($2, recherche)")}`, commun)).rows;
                }
                await client.query("COMMIT");
                return rows.map((x) => ({ idSource: x.id_source, rue: x.rue, numero: x.numero, boite: x.boite,
                    codePostal: x.code_postal, commune: x.commune, lat: x.lat, lng: x.lng, recherche: x.recherche }));
            } catch (e) {
                cassee = await client.query("ROLLBACK").then(() => false, () => true);
                if (e && e.code === "57014") return []; // requête annulée par le délai ci-dessus
                throw e;
            } finally {
                client.release(cassee);
            }
        },

        async getBlackboxUnit(serial) {
            const { rows } = await db.query("SELECT * FROM blackbox_units WHERE serial = $1", [serial]);
            return mapUnit(rows[0]);
        },

        /** Console des boîtiers : tous les boîtiers, avec l'email du client attribué. */
        async listBlackboxUnits() {
            const { rows } = await db.query(
                `SELECT b.*, u.email AS owner_email FROM blackbox_units b
                   LEFT JOIN users u ON u.uid = b.owner_uid ORDER BY b.serial`);
            return rows.map((r) => ({ ...mapUnit(r), ownerEmail: r.owner_email || null }));
        },

        async getBlackboxHistory(serial) {
            const { rows } = await db.query(
                "SELECT action, actor_uid, details, created_at FROM blackbox_unit_history WHERE serial = $1 ORDER BY created_at DESC LIMIT 200",
                [serial]);
            return rows.map((r) => ({ action: r.action, actorUid: r.actor_uid, details: r.details || {}, createdAt: iso(r.created_at) }));
        },

        /**
         * Modifie un boîtier et note la ligne d'historique dans la même transaction. Refusé si son
         * état a changé entre-temps (deux onglets de la console) : STATUS_CHANGED.
         */
        async updateBlackboxUnit(serial, expectedStatus, changes, history) {
            const keys = Object.keys(changes).filter((k) => UNIT_COLUMNS[k]);
            const client = typeof db.connect === "function" ? await db.connect() : db;
            try {
                await client.query("BEGIN");
                const sets = keys.map((k, i) => `${UNIT_COLUMNS[k]} = $${i + 3}`);
                const { rows } = await client.query(
                    `UPDATE blackbox_units SET ${[...sets, "updated_at = NOW()"].join(", ")}
                      WHERE serial = $1 AND status = $2 RETURNING *`,
                    [serial, expectedStatus, ...keys.map((k) => changes[k])]);
                if (!rows[0]) throw new StoreError("STATUS_CHANGED", "Le boîtier a changé entre-temps : rechargez la page.");
                await client.query(
                    "INSERT INTO blackbox_unit_history (serial, action, actor_uid, details) VALUES ($1, $2, $3, $4)",
                    [serial, history.action, history.actorUid || null, JSON.stringify(history.details || {})]);
                await client.query("COMMIT");
                return mapUnit(rows[0]);
            } catch (e) {
                await client.query("ROLLBACK").catch(() => {});
                throw e;
            } finally {
                if (client !== db && typeof client.release === "function") client.release();
            }
        },

        async findBlackboxUnitByPublicKey(ecdsaPublicKey) {
            const { rows } = await db.query("SELECT * FROM blackbox_units WHERE lower(ecdsa_public_key) = lower($1)", [ecdsaPublicKey]);
            return mapUnit(rows[0]);
        },

        /**
         * Mise en service en usine : attribue le prochain numéro à une clé publique.
         * Verrou transactionnel : deux postes d'usine ne reçoivent jamais le même numéro.
         * Même clé présentée deux fois (outil relancé) → même numéro, rien de créé.
         */
        async registerFactoryUnit({ ecdsaPublicKey, revision, type, nextSerial }) {
            const client = typeof db.connect === "function" ? await db.connect() : db;
            try {
                await client.query("BEGIN");
                await client.query("SELECT pg_advisory_xact_lock(hashtext('blackbox_serials'))");
                const found = await client.query("SELECT * FROM blackbox_units WHERE lower(ecdsa_public_key) = lower($1)", [ecdsaPublicKey]);
                if (found.rows[0]) {
                    await client.query("COMMIT");
                    return { unit: mapUnit(found.rows[0]), created: false };
                }
                const { rows: all } = await client.query("SELECT serial FROM blackbox_units");
                const serial = nextSerial(all.map((r) => r.serial), revision, type);
                const { rows } = await client.query(
                    `INSERT INTO blackbox_units (serial, revision, status, ecdsa_public_key)
                     VALUES ($1, $2, 'IN_STOCK', $3) RETURNING *`,
                    [serial, revision, ecdsaPublicKey]
                );
                await client.query(
                    "INSERT INTO blackbox_unit_history (serial, action, details) VALUES ($1, $2, $3)",
                    [serial, "FACTORY_REGISTERED", JSON.stringify({ type })]
                );
                await client.query("COMMIT");
                return { unit: mapUnit(rows[0]), created: true };
            } catch (e) {
                await client.query("ROLLBACK").catch(() => {});
                throw e;
            } finally {
                if (client !== db && typeof client.release === "function") client.release();
            }
        },

        async createBlackboxUnit({ serial, revision = "V1", ecdsaPublicKey, ownerUid = null }) {
            try {
                const { rows } = await db.query(
                    `INSERT INTO blackbox_units (serial, revision, status, ecdsa_public_key, owner_uid, activated_at)
                     VALUES ($1, $2, $3, $4, $5, CASE WHEN $5::uuid IS NULL THEN NULL ELSE NOW() END)
                     RETURNING *`,
                    [serial, revision, ownerUid ? "ACTIVE" : "IN_STOCK", ecdsaPublicKey, ownerUid]
                );
                await db.query(
                    "INSERT INTO blackbox_unit_history (serial, action, details) VALUES ($1, $2, $3)",
                    [serial, "REGISTERED", JSON.stringify({ ownerUid })]
                );
                return mapUnit(rows[0]);
            } catch (e) {
                if (e.code === "23505" && /pubkey/.test(e.constraint || "")) throw new StoreError("KEY_EXISTS", "Cette clé appartient déjà à un autre boîtier.");
                if (e.code === "23505") throw new StoreError("UNIT_EXISTS", "Boîtier déjà enregistré (la clé ne peut pas être remplacée).");
                if (e.code === "23503" || e.code === "22P02") throw new StoreError("OWNER_NOT_FOUND", "Propriétaire du boîtier introuvable.");
                throw e;
            }
        },

        async findTelemetrySession(uid, merkleRootHex) {
            const { rows } = await db.query(
                `SELECT session_id AS "sessionId", hardware_id AS "hardwareId", frame_count AS "frameCount",
                        merkle_root_hex AS "merkleRootHex", ecdsa_verified AS "ecdsaVerified"
                   FROM telemetry_sessions WHERE user_uid = $1 AND merkle_root_hex = $2 LIMIT 1`,
                [uid, merkleRootHex]
            );
            return rows[0] || null;
        },

        /** Accidents signés et scellés de ce pilote : de quoi ouvrir un dossier pour son assureur. */
        async listCrashSessions(uid) {
            const { rows } = await db.query(
                `SELECT session_id, hardware_id, impact_timestamp, frame_count, created_at FROM telemetry_sessions
                  WHERE user_uid = $1 AND is_crash_report AND ecdsa_verified ORDER BY created_at DESC LIMIT 20`, [uid]);
            return rows.map((r) => ({ sessionId: r.session_id, hardwareId: r.hardware_id,
                impactTimestamp: r.impact_timestamp === null ? null : Number(r.impact_timestamp),
                frameCount: r.frame_count, createdAt: iso(r.created_at) }));
        },

        /** Dossier assureur : seulement sur un accident signé de CE pilote, sinon null. */
        async createLitigationCase({ caseCode, uid, sessionId, expiresAt }) {
            if (!UUID_RE.test(String(sessionId))) return null;
            const { rows } = await db.query(
                `INSERT INTO litigation_cases (case_code, user_uid, session_id, expires_at)
                 SELECT $1, $2, session_id, $4 FROM telemetry_sessions
                  WHERE session_id = $3 AND user_uid = $2 AND is_crash_report AND ecdsa_verified
                 RETURNING case_code, expires_at`, [caseCode, uid, sessionId, expiresAt]);
            return rows[0] ? { caseCode: rows[0].case_code, expiresAt: iso(rows[0].expires_at) } : null;
        },

        /** Dossier encore valable, avec les faits du sceau ; null s'il n'existe pas ou a expiré. */
        async getLitigationCase(caseCode) {
            const { rows } = await db.query(
                `SELECT c.case_code, c.created_at, c.expires_at, t.impact_timestamp, t.frame_count, t.ecdsa_verified,
                        t.worm_sha256_hex, t.created_at AS sealed_at
                   FROM litigation_cases c JOIN telemetry_sessions t ON t.session_id = c.session_id
                  WHERE c.case_code = $1 AND c.expires_at > NOW()`, [caseCode]);
            const r = rows[0];
            return r ? { caseCode: r.case_code, createdAt: iso(r.created_at), expiresAt: iso(r.expires_at),
                impactTimestamp: r.impact_timestamp === null ? null : Number(r.impact_timestamp),
                frameCount: r.frame_count, ecdsaVerified: r.ecdsa_verified, evidenceSha256: r.worm_sha256_hex,
                sealedAt: iso(r.sealed_at) } : null;
        },

        async getInsurerProfile(uid) {
            if (!UUID_RE.test(String(uid))) return null;
            const { rows } = await db.query("SELECT * FROM insurer_profiles WHERE uid = $1", [uid]);
            const r = rows[0];
            return r ? { siren: r.siren, name: r.name, naf: r.naf, nafLabel: r.naf_label, address: r.address,
                postalCode: r.postal_code, city: r.city, vatNumber: r.vat_number, billingEmail: r.billing_email,
                verifiedAt: iso(r.verified_at) } : null;
        },

        async saveInsurerProfile(uid, p) {
            await db.query(
                `INSERT INTO insurer_profiles (uid, siren, name, naf, naf_label, address, postal_code, city, vat_number, billing_email)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
                 ON CONFLICT (uid) DO UPDATE SET siren = EXCLUDED.siren, name = EXCLUDED.name, naf = EXCLUDED.naf,
                   naf_label = EXCLUDED.naf_label, address = EXCLUDED.address, postal_code = EXCLUDED.postal_code,
                   city = EXCLUDED.city, vat_number = EXCLUDED.vat_number, billing_email = EXCLUDED.billing_email,
                   verified_at = NOW()`,
                [uid, p.siren, p.name, p.naf, p.nafLabel, p.address, p.postalCode, p.city, p.vatNumber, p.billingEmail]);
        },

        async insertTelemetrySession(rec) {
            const { rows } = await db.query(
                `INSERT INTO telemetry_sessions
                   (session_id, user_uid, hardware_id, is_crash_report, impact_timestamp, merkle_verified,
                    merkle_root_hex, ecdsa_verified, frame_count, worm_storage_path, worm_sha256_hex)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
                 RETURNING session_id, created_at`,
                [rec.sessionId, rec.uid, rec.hardwareId, rec.isCrashReport, rec.impactTimestamp,
                    rec.merkleVerified, rec.merkleRootHex, rec.ecdsaVerified, rec.frameCount,
                    rec.wormStoragePath, rec.wormSha256Hex]
            );
            return { ...rec, sessionId: rows[0].session_id };
        },

        // ─── Dangers signalés ───────────────────────────────────────────────

        async createHazard({ uid, type, lat, lng, description = "", appType = null }) {
            const { rows } = await db.query(
                `INSERT INTO hazards (user_uid, type, lat, lng, description, app_type)
                 VALUES ($1, $2, $3, $4, $5, $6) RETURNING hazard_id, created_at`,
                [uid, type, lat, lng, description, appType]
            );
            return { hazardId: rows[0].hazard_id, type, appType, lat, lng, description, createdAt: rows[0].created_at.toISOString() };
        },

        async isHazardAuthor(hazardId, uid) {
            if (!UUID_RE.test(String(hazardId))) return false;
            const { rowCount } = await db.query("SELECT 1 FROM hazards WHERE hazard_id = $1 AND user_uid = $2", [hazardId, uid]);
            return rowCount === 1;
        },

        async voteHazard({ hazardId, uid, vote }) {
            if (!UUID_RE.test(String(hazardId))) return null;
            const client = await db.connect();
            try {
                await client.query("BEGIN");
                // Danger masqué compris : une confirmation doit pouvoir le faire revenir
                const { rows: [h] } = await client.query("SELECT 1 FROM hazards WHERE hazard_id = $1 FOR UPDATE", [hazardId]);
                if (!h) {
                    await client.query("ROLLBACK");
                    return null;
                }
                await client.query(
                    `INSERT INTO hazard_votes (hazard_id, user_uid, vote) VALUES ($1, $2, $3)
                     ON CONFLICT (hazard_id, user_uid) DO UPDATE SET vote = EXCLUDED.vote`,
                    [hazardId, uid, vote]
                );
                // Retiré par son auteur : masqué, sauf si les confirmations des autres compensent son vote
                const { rows: [r] } = await client.query(
                    `UPDATE hazards h SET votes = s.total,
                            active = s.total > CASE WHEN EXISTS (SELECT 1 FROM hazard_votes a WHERE a.hazard_id = $1
                                                                    AND a.user_uid = h.user_uid AND a.vote = -1) THEN -1 ELSE $2::int END
                       FROM (SELECT COALESCE(SUM(vote), 0)::int AS total FROM hazard_votes WHERE hazard_id = $1) s
                      WHERE h.hazard_id = $1 RETURNING h.votes, h.active`,
                    [hazardId, HAZARD_HIDE_AT]
                );
                await client.query("COMMIT");
                return { votes: r.votes, active: r.active };
            } catch (e) {
                await client.query("ROLLBACK").catch(() => {});
                throw e;
            } finally {
                client.release();
            }
        },

        /** Liste d'attente de la Boîte Noire : vrai si l'adresse est nouvelle. */
        async addToWaitlist(email) {
            const { rowCount } = await db.query(
                "INSERT INTO blackbox_waitlist (email) VALUES ($1) ON CONFLICT (email) DO NOTHING", [email]
            );
            return rowCount === 1;
        },

        async countHazardsSince(uid, sinceMs) {
            const { rows } = await db.query(
                "SELECT count(*)::int AS n FROM hazards WHERE user_uid = $1 AND created_at > to_timestamp($2 / 1000.0)",
                [uid, sinceMs]
            );
            return rows[0].n;
        },

        /** Dangers actifs dans un rayon (mètres) : pré-filtre par rectangle, puis distance exacte (haversine). */
        async findHazardsNear({ lat, lng, radiusM, limit = 200, sinceMs = 0, confirmedSinceMs = sinceMs, potholeSinceMs = sinceMs,
            trustedAgeMs = 0 }) {
            const dLat = radiusM / 111320;
            const dLng = radiusM / (111320 * Math.max(Math.cos((lat * Math.PI) / 180), 0.01));
            const { rows } = await db.query(
                `SELECT * FROM (
                    SELECT hazard_id, type, app_type, lat, lng, description, votes, created_at,
                           2 * 6371000 * asin(sqrt(
                               power(sin(radians(lat - $1) / 2), 2) +
                               cos(radians($1)) * cos(radians(lat)) * power(sin(radians(lng - $2) / 2), 2)
                           )) AS distance_m
                      FROM hazards z
                     -- Défaut de la route signalé au même endroit (~50 m) par un autre pilote : gardé plus longtemps
                     WHERE active AND (created_at > to_timestamp($7 / 1000.0) OR (
                           -- Nid-de-poule : gardé si le compte de son auteur était assez ancien, ou si un autre pilote le confirme
                           type = 'pothole' AND created_at > to_timestamp($9 / 1000.0) AND (
                               EXISTS (SELECT 1 FROM users a WHERE a.uid = z.user_uid AND a.created_at <= z.created_at - $10 * INTERVAL '1 millisecond')
                               OR EXISTS (SELECT 1 FROM hazard_votes v WHERE v.hazard_id = z.hazard_id AND v.vote = 1 AND v.user_uid <> z.user_uid))) OR (
                           type IN ('pothole', 'roadwork', 'obstacle') AND created_at > to_timestamp($8 / 1000.0) AND EXISTS (
                               SELECT 1 FROM hazards o WHERE o.active AND o.type = z.type AND o.user_uid <> z.user_uid
                                  AND o.created_at > to_timestamp($8 / 1000.0)
                                  AND abs(o.lat - z.lat) < 0.00045 AND abs(o.lng - z.lng) < 0.00065)))
                       AND NOT EXISTS (SELECT 1 FROM users b WHERE b.uid = z.user_uid AND b.is_banned)
                       AND lat BETWEEN $1 - $4 AND $1 + $4 AND lng BETWEEN $2 - $5 AND $2 + $5
                 ) h WHERE distance_m <= $3 ORDER BY distance_m LIMIT $6`,
                [lat, lng, radiusM, dLat, dLng, limit, sinceMs, confirmedSinceMs, potholeSinceMs, trustedAgeMs]
            );
            return rows.map((r) => ({
                hazardId: r.hazard_id, type: r.type, appType: r.app_type || null, lat: r.lat, lng: r.lng, description: r.description,
                votes: r.votes, createdAt: r.created_at.toISOString(), distanceM: Math.round(r.distance_m),
            }));
        },

        // ─── Points (grand livre immuable) ──────────────────────────────────

        /**
         * Applique une transaction de points de façon atomique (verrou sur le compte).
         * @param {object} t { uid, action, reason, description, amount, unverified, idempotencyKey, metadata,
         *                     hazardId?, checkCaps(quotaData) → {ok, reason} }
         */
        async applyPointsTransaction(t) {
            if (!UUID_RE.test(String(t.uid))) throw new StoreError("USER_NOT_FOUND", "Profil utilisateur introuvable.");
            const client = await db.connect();
            try {
                await client.query("BEGIN");
                const u = await client.query(
                    "SELECT brave_coins, is_banned FROM users WHERE uid = $1 AND deleted_at IS NULL FOR UPDATE", [t.uid]
                );
                if (!u.rows[0]) throw new StoreError("USER_NOT_FOUND", "Profil utilisateur introuvable.");
                if (u.rows[0].is_banned) throw new StoreError("BANNED", "Compte suspendu. Transactions bloquées.");

                if (t.idempotencyKey) {
                    const prev = await client.query(
                        "SELECT balance_after FROM points_ledger WHERE user_uid = $1 AND idempotency_key = $2", [t.uid, t.idempotencyKey]
                    );
                    if (prev.rows[0]) {
                        await client.query("ROLLBACK");
                        return { idempotent: true, balance: prev.rows[0].balance_after, delta: 0 };
                    }
                }

                if (t.hazardId) {
                    const ok = UUID_RE.test(String(t.hazardId)) && (await client.query(
                        `SELECT 1 FROM hazards WHERE hazard_id = $1 AND user_uid = $2 AND created_at > NOW() - INTERVAL '48 hours'`,
                        [t.hazardId, t.uid]
                    )).rowCount === 1;
                    if (!ok) throw new StoreError("PROOF_FAILED", "Signalement introuvable, trop ancien ou créé par un autre compte.");
                }

                if (t.action === "AWARD") {
                    const q = await client.query(
                        "SELECT reason, amount FROM points_daily_quota WHERE user_uid = $1 AND day = CURRENT_DATE", [t.uid]
                    );
                    const quota = Object.fromEntries(q.rows.map((r) => [r.reason, r.amount]));
                    const caps = t.checkCaps(quota);
                    if (!caps.ok) throw new StoreError("CAP_REACHED", caps.reason);
                }

                const before = u.rows[0].brave_coins;
                if (t.action === "DEDUCT" && before < t.amount) {
                    throw new StoreError("INSUFFICIENT_FUNDS", `Solde insuffisant : vous avez ${before} Pts mon50cc, il en faut ${t.amount}.`);
                }
                const delta = t.action === "DEDUCT" ? -t.amount : t.amount;
                const after = before + delta;

                await client.query("UPDATE users SET brave_coins = $2, updated_at = NOW() WHERE uid = $1", [t.uid, after]);
                await client.query(
                    `INSERT INTO points_ledger (user_uid, action, reason, description, delta, amount, balance_before,
                                                balance_after, idempotency_key, metadata)
                     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
                    [t.uid, t.action, t.reason, t.description, delta, t.amount, before, after,
                        t.idempotencyKey || null, t.metadata ? JSON.stringify(t.metadata) : null]
                );
                if (t.action === "AWARD") {
                    const reasons = t.unverified ? [t.reason, "__unverified"] : [t.reason];
                    for (const r of reasons) {
                        await client.query(
                            `INSERT INTO points_daily_quota (user_uid, day, reason, amount) VALUES ($1, CURRENT_DATE, $2, $3)
                             ON CONFLICT (user_uid, day, reason) DO UPDATE SET amount = points_daily_quota.amount + EXCLUDED.amount`,
                            [t.uid, r, t.amount]
                        );
                    }
                }
                await client.query("COMMIT");
                return { idempotent: false, balance: after, delta };
            } catch (e) {
                await client.query("ROLLBACK").catch(() => {});
                throw e;
            } finally {
                client.release();
            }
        },

        // ─── Paiements Revolut (payments.js) ─────────────────────────────────

        async createPaymentOrder(o) {
            const { rows } = await db.query(
                `INSERT INTO revolut_orders (revolut_order_id, case_id, user_uid, report_type, category, amount_cents,
                                             currency, status, order_token, charter_version)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, 'PENDING', $8, $9) RETURNING *`,
                [o.revolutOrderId, o.caseId, o.uid, o.product, o.category, o.amountCents, o.currency || "EUR", o.orderToken,
                    o.charterVersion || null]
            );
            return mapOrder(rows[0]);
        },

        async findPaymentOrder(revolutOrderId) {
            const { rows } = await db.query("SELECT * FROM revolut_orders WHERE revolut_order_id = $1", [revolutOrderId]);
            return mapOrder(rows[0]);
        },

        async findPaymentOrderByCase(caseId) {
            const { rows } = await db.query("SELECT * FROM revolut_orders WHERE case_id = $1", [caseId]);
            return mapOrder(rows[0]);
        },

        /** Commande en attente récente du même acheteur pour le même produit (double clic, fenêtre fermée). */
        async listPendingPaymentOrders(uid, product) {
            if (!UUID_RE.test(String(uid))) return [];
            const { rows } = await db.query(
                `SELECT * FROM revolut_orders WHERE user_uid = $1 AND report_type = $2 AND status = 'PENDING'
                  ORDER BY created_at DESC LIMIT 5`,
                [uid, product]
            );
            return rows.map(mapOrder);
        },

        async findReusablePendingOrder(uid, product, sinceMs) {
            if (!UUID_RE.test(String(uid))) return null;
            const { rows } = await db.query(
                `SELECT * FROM revolut_orders WHERE user_uid = $1 AND report_type = $2 AND status = 'PENDING'
                    AND order_token IS NOT NULL AND created_at > to_timestamp($3 / 1000.0)
                  ORDER BY created_at DESC LIMIT 1`,
                [uid, product, sinceMs]
            );
            return mapOrder(rows[0]);
        },

        /**
         * Commande payée : passage à COMPLETED et livraison dans la même transaction, une seule fois.
         * @param {string} revolutOrderId
         * @param {{pointsToCredit?: number, certifyGarage?: boolean, goldDays?: number, invoice?: object}} delivery
         */
        async completePaymentOrder(revolutOrderId, { pointsToCredit = 0, certifyGarage = false, goldDays = 0, invoice = null } = {}) {
            const client = await db.connect();
            try {
                await client.query("BEGIN");
                const { rows } = await client.query("SELECT * FROM revolut_orders WHERE revolut_order_id = $1 FOR UPDATE", [revolutOrderId]);
                const order = rows[0];
                if (!order) {
                    await client.query("ROLLBACK");
                    return { notFound: true };
                }
                if (order.status === "COMPLETED") {
                    await client.query("ROLLBACK");
                    return { alreadyProcessed: true, order: mapOrder(order) };
                }
                const done = await client.query(
                    `UPDATE revolut_orders SET status = 'COMPLETED', completed_at = NOW(), updated_at = NOW()
                      WHERE revolut_order_id = $1 RETURNING *`, [revolutOrderId]
                );
                let balance = null;
                if (pointsToCredit > 0) {
                    const u = await client.query("SELECT brave_coins FROM users WHERE uid = $1 FOR UPDATE", [order.user_uid]);
                    const before = u.rows[0].brave_coins;
                    balance = before + pointsToCredit;
                    await client.query("UPDATE users SET brave_coins = $2, updated_at = NOW() WHERE uid = $1", [order.user_uid, balance]);
                    await client.query(
                        `INSERT INTO points_ledger (user_uid, action, reason, description, delta, amount, balance_before,
                                                    balance_after, idempotency_key, metadata)
                         VALUES ($1, 'PURCHASE', 'POINTS_PURCHASE', $2, $3, $3, $4, $5, $6, $7)`,
                        [order.user_uid, `Pack de points ${order.report_type} (Revolut)`, pointsToCredit, before, balance,
                            `revolut:${revolutOrderId}`, JSON.stringify({ revolutOrderId, product: order.report_type })]
                    );
                }
                if (certifyGarage) {
                    await client.query(
                        `UPDATE users SET is_certified_garage = TRUE, certified_at = COALESCE(certified_at, NOW()), updated_at = NOW()
                          WHERE uid = $1`, [order.user_uid]
                    );
                }
                if (goldDays > 0) {
                    // Prolonge à partir de la fin de la période en cours (un rachat anticipé ne perd aucun jour)
                    await client.query(
                        `UPDATE users SET is_premium = TRUE, premium_plan = 'GOLD',
                                premium_until = GREATEST(COALESCE(premium_until, NOW()), NOW()) + make_interval(days => $2),
                                updated_at = NOW()
                          WHERE uid = $1`, [order.user_uid, goldDays]
                    );
                }
                if (invoice) {
                    await client.query(
                        `INSERT INTO invoices_to_issue (revolut_order_id, invoice) VALUES ($1, $2)
                         ON CONFLICT (revolut_order_id) DO NOTHING`, [revolutOrderId, JSON.stringify(invoice)]
                    );
                }
                await client.query("COMMIT");
                return { processed: true, balance, order: mapOrder(done.rows[0]) };
            } catch (e) {
                await client.query("ROLLBACK").catch(() => {});
                throw e;
            } finally {
                client.release();
            }
        },

        /** Paiement refusé ou annulé (jamais une commande déjà payée). Vrai si la commande a changé. */
        async failPaymentOrder(revolutOrderId) {
            const { rowCount } = await db.query(
                `UPDATE revolut_orders SET status = 'FAILED', failed_at = NOW(), updated_at = NOW()
                  WHERE revolut_order_id = $1 AND status = 'PENDING'`, [revolutOrderId]
            );
            return rowCount === 1;
        },

        /** Administrateur : dernières commandes, avec le pseudo et l'identifiant Firebase de l'acheteur. */
        async listPaymentOrders({ limit = 100 } = {}) {
            const max = Math.min(Math.max(Number(limit) || 100, 1), 500);
            const { rows } = await db.query(
                `SELECT o.*, u.username, u.firebase_uid FROM revolut_orders o JOIN users u ON u.uid = o.user_uid
                  ORDER BY o.created_at DESC LIMIT $1`, [max]
            );
            return rows.map((r) => ({ ...mapOrder(r), username: r.username, firebaseUid: r.firebase_uid || null }));
        },

        /** Factures à émettre (export CSV pour Kolecto). */
        async listInvoicesToIssue() {
            const { rows } = await db.query(
                "SELECT invoice, paid_at FROM invoices_to_issue WHERE status = 'A_EMETTRE' ORDER BY paid_at"
            );
            return rows.map((r) => ({ ...r.invoice, paid_at: iso(r.paid_at) }));
        },

        /** Classement : points GAGNÉS (jamais achetés ni dépensés), comptes anonymisés exclus. */
        /** Historique des points d'un pilote, du plus récent au plus ancien. */
        /** Articles de la boutique achetés (shop.js) : la ligne du grand livre est la preuve d'achat. */
        async listShopPurchases(uid) {
            if (!UUID_RE.test(String(uid))) return [];
            const { rows } = await db.query(
                `SELECT substr(idempotency_key, 6) AS item FROM points_ledger
                  WHERE user_uid = $1 AND reason = 'SHOP_PURCHASE' AND idempotency_key LIKE 'shop:%'`, [uid]
            );
            return rows.map((r) => r.item);
        },

        async countShopPurchases(item) {
            const { rows } = await db.query(
                "SELECT COUNT(*)::int AS n FROM points_ledger WHERE reason = 'SHOP_PURCHASE' AND idempotency_key = $1", [`shop:${item}`]
            );
            return rows[0].n;
        },

        async listPointsHistory(uid, limit = 30) {
            if (!UUID_RE.test(String(uid))) return [];
            const { rows } = await db.query(
                `SELECT action, reason, description, delta, balance_after, created_at FROM points_ledger
                  WHERE user_uid = $1 ORDER BY created_at DESC, ledger_id DESC LIMIT $2`,
                [uid, limit]
            );
            return rows.map((r) => ({ action: r.action, reason: r.reason, description: r.description, delta: r.delta,
                balanceAfter: r.balance_after, createdAt: new Date(r.created_at).toISOString() }));
        },

        // ─── Carnet d'apprentissage de Nexus Atlas (nexus-brain.js) ─────────
        async recordNexusAnswer({ questionNorm, question, answer }) {
            const { rows } = await db.query(
                `INSERT INTO nexus_learning (question_norm, question, answer) VALUES ($1, $2, $3)
                 ON CONFLICT (question_norm) DO UPDATE SET times_asked = nexus_learning.times_asked + 1, updated_at = NOW()
                 RETURNING id, (xmax = 0) AS created`,
                [String(questionNorm).slice(0, 500), String(question).slice(0, 500), answer]
            );
            return { id: Number(rows[0].id), created: rows[0].created };
        },
        async findLearnedNexusAnswer(questionNorm) {
            const { rows } = await db.query(
                `SELECT id, question_norm, answer FROM nexus_learning WHERE status = ANY($1)
                  ORDER BY (question_norm = $2) DESC, times_asked DESC LIMIT 500`,
                [VALIDATED, questionNorm]
            );
            const hit = bestLearnedMatch(questionNorm, rows.map((r) => ({ id: Number(r.id), questionNorm: r.question_norm, answer: r.answer })));
            return hit ? { id: hit.id, answer: hit.answer } : null;
        },
        async countNexusQuestion(id) {
            await db.query("UPDATE nexus_learning SET times_asked = times_asked + 1, updated_at = NOW() WHERE id = $1", [id]);
        },
        async getNexusEntry(id) {
            const { rows } = await db.query("SELECT * FROM nexus_learning WHERE id = $1", [id]);
            return mapNexus(rows[0]);
        },
        async updateNexusEntry(id, { status, answer, category, reviewNote, reviewedBy } = {}) {
            const { rows } = await db.query(
                `UPDATE nexus_learning SET status = COALESCE($2, status), answer = COALESCE($3, answer),
                        category = COALESCE($4, category), review_note = COALESCE($5, review_note),
                        reviewed_by = COALESCE($6, reviewed_by),
                        reviewed_at = CASE WHEN $6::text IS NULL THEN reviewed_at ELSE NOW() END, updated_at = NOW()
                  WHERE id = $1 RETURNING *`,
                [id, status ?? null, answer ?? null, category ?? null, reviewNote ?? null, reviewedBy ?? null]
            );
            return mapNexus(rows[0]);
        },
        async listNexusNotebook({ status = null, limit = 100 } = {}) {
            const max = Math.min(Math.max(Number(limit) || 100, 1), 500);
            const { rows } = status
                ? await db.query("SELECT * FROM nexus_learning WHERE status = $1 ORDER BY times_asked DESC, id DESC LIMIT $2", [status, max])
                : await db.query("SELECT * FROM nexus_learning ORDER BY times_asked DESC, id DESC LIMIT $1", [max]);
            return rows.map(mapNexus);
        },

        async topPilots(limit = 10) {
            const { rows } = await db.query(
                `SELECT u.username, SUM(l.delta)::int AS points
                   FROM points_ledger l JOIN users u ON u.uid = l.user_uid
                  WHERE l.action = 'AWARD' AND u.deleted_at IS NULL AND NOT u.hide_from_leaderboard
                  GROUP BY u.uid, u.username ORDER BY points DESC LIMIT $1`,
                [limit]
            );
            return rows.map((r) => ({ username: r.username, points: r.points }));
        },

        async close() {
            if (!pool) await db.end();
        },
    };
}

module.exports = { createPgStore };
