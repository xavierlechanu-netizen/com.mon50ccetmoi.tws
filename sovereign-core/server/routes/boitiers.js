/**
 * Boîte Noire : envoi des accidents, boîtiers, espace assureur, mise en service en usine.
 */
"use strict";

const crypto = require("crypto");
const { signSovereignJwt, verifySovereignJwt } = require("../crypto-auth");
const { StoreError } = require("../store-errors");
const { AUDIT_ACTIONS } = require("../audit-log");
const { createBlackboxAdmin, BlackboxAdminError } = require("../blackbox-admin");
const { verifyInsurer, VerificationError } = require("../insurer-verification");
const blackboxCore = require("../../../functions/api/blackbox-core");
const { NEXT, EMAIL_RE } = require("../commun");

// Heure d'une trame du boîtier : avant le 1/1/2024, ce n'est pas une heure GPS mais le temps depuis l'allumage
const GPS_TIME_MIN = 1704067200;

module.exports = function createBoitiersRoutes({ options, store, wormVault, isRateLimited, rejectTooManyAttempts, extractBearerUser, extractPrivilegedUser, audit }) {
    // Envois de la Boîte Noire : rares (un par accident), et chaque scellé coûte 5 ans de stockage
    const uploadLimit = { maxAttempts: 20, windowMs: 3600 * 1000, hits: new Map() };
    // Espace assureur : dossiers créés par un pilote, vérifications SIREN, recherches de code
    const litigationLimit = { maxAttempts: 10, windowMs: 24 * 3600 * 1000, hits: new Map() };
    const insurerLimit = { maxAttempts: 30, windowMs: 10 * 60 * 1000, hits: new Map() };
    // Refus notés au journal d'audit, qui ne s'efface pas avant un an : 20 par compte et par heure suffisent comme trace
    const deniedLimit = { maxAttempts: 20, windowMs: 3600 * 1000, hits: new Map() };
    // shortcut: verrou en mémoire (un seul processus API) ; index unique en base s'il y en a plusieurs
    const sealing = new Set();
    const blackboxAdmin = createBlackboxAdmin({ store });

    return async function handle(req, res, { pathname, body }) {
        // 4. TÉLÉVERSEMENT TÉLÉMÉTRIE BOÎTE NOIRE REV3 (Merkle + ECDSA P-256 + WORM)
        if (req.method === "POST" && pathname === "/api/v1/telemetry/upload") {
            const authUser = extractBearerUser(req);
            if (!authUser) {
                res.statusCode = 401;
                res.end(JSON.stringify({ error: "Authentification JWT ES256 requise." }));
                return;
            }

            // La clé publique envoyée par le client (ecdsaPublicKey) est volontairement ignorée :
            // seule la clé enregistrée au provisionnement du boîtier fait foi.
            const {
                hardwareId,
                payloads,
                isCrashReport,
                impactTimestamp,
                merkleSeedHex,
                ecdsaSignature
            } = body;

            if (isRateLimited(authUser.uid, uploadLimit)) return rejectTooManyAttempts(res, uploadLimit);

            // Un jeton encore valide d'un compte anonymisé (RGPD) ne doit plus rien déposer
            if (!(await store.findUserById(authUser.uid))) {
                res.statusCode = 401;
                res.end(JSON.stringify({ error: "Compte introuvable ou supprimé." }));
                return;
            }

            const unit = typeof hardwareId === "string" ? await store.getBlackboxUnit(hardwareId) : null;
            if (!unit || unit.ownerUid !== authUser.uid || unit.status !== "ACTIVE") {
                res.statusCode = 403;
                res.end(JSON.stringify({ error: "Boîtier inconnu, inactif ou non rattaché à ce compte." }));
                return;
            }

            if (!Array.isArray(payloads) || payloads.length === 0 || payloads.length > 5000) {
                res.statusCode = 400;
                res.end(JSON.stringify({ error: "Lot de trames invalide (1 à 5000 trames)." }));
                return;
            }

            // Preuve = trames chaînées ET signées par le boîtier. Rien de non signé n'est scellé :
            // une trame sans signature n'est qu'une déclaration de l'utilisateur.
            if (typeof merkleSeedHex !== "string" || !/^[0-9a-fA-F]{64}$/.test(merkleSeedHex) ||
                typeof ecdsaSignature !== "string" || ecdsaSignature.length === 0) {
                res.statusCode = 422;
                res.end(JSON.stringify({ error: "Preuve non signée : graine de Merkle et signature ECDSA du boîtier obligatoires." }));
                return;
            }

            // Seuls les octets bruts du boîtier : dans l'ancien format, l'heure et les valeurs n'étaient pas signées.
            // shortcut: options.legacyFrames ne sert qu'aux anciens tests (trames fabriquées à la main), jamais en production
            if (!options.legacyFrames && !payloads.every((f) => f && typeof f.raw === "string")) {
                res.statusCode = 422;
                res.end(JSON.stringify({ error: "Format de trames refusé : seules les trames brutes du boîtier sont acceptées." }));
                return;
            }

            // La vérification porte sur le lot COMPLET, tel que le boîtier l'a chaîné et signé.
            // (Filtrer la fenêtre de l'accident avant de vérifier casserait la chaîne et ferait
            // refuser une vraie preuve dès qu'une trame sort de la fenêtre.)
            // Trames brutes du boîtier ({ raw }) décodées ici : on ne croit que ses octets.
            let frames;
            try {
                frames = blackboxCore.normalizeTelemetryFrames(payloads);
            } catch (e) {
                res.statusCode = 400;
                res.end(JSON.stringify({ error: e.message }));
                return;
            }
            const merkleVerification = blackboxCore.verifyMerkleChain(frames, merkleSeedHex);
            if (!merkleVerification.valid) {
                res.statusCode = 422;
                res.end(JSON.stringify({ error: "Chaîne de trames rompue : " + merkleVerification.reason }));
                return;
            }
            const ecdsaVerified = blackboxCore.verifyEcdsaP256Signature(
                blackboxCore.eventSignedMessage(merkleSeedHex, frames[0].seqId, frames[frames.length - 1].seqId, merkleVerification.finalHashHex),
                ecdsaSignature,
                unit.ecdsaPublicKey
            );
            if (!ecdsaVerified) {
                res.statusCode = 422;
                res.end(JSON.stringify({ error: "Signature ECDSA du boîtier invalide." }));
                return;
            }

            // Fenêtre de l'accident (±30 s) : repérée pour le rapport, mais le lot signé est scellé
            // en entier, sinon personne (assureur, expert, juge) ne pourrait revérifier la signature.
            let crashWindow = null;
            if (isCrashReport) {
                if (typeof impactTimestamp !== "number") {
                    res.statusCode = 400;
                    res.end(JSON.stringify({ error: "Horodatage du choc requis pour un rapport d'accident." }));
                    return;
                }
                const inWindow = blackboxCore.filterCrashWindowFrames(
                    frames,
                    impactTimestamp,
                    blackboxCore.CRASH_WINDOW_SECONDS
                );
                if (inWindow.length === 0) {
                    res.statusCode = 422;
                    res.end(JSON.stringify({ error: "Aucune trame dans la fenêtre de ±30 s autour du choc." }));
                    return;
                }
                // Le drapeau « accident » et l'heure viennent du téléphone, non signés : sans choc dans les
                // trames signées, un trajet banal passerait pour un accident.
                if (!inWindow.some((f) => f.gForce >= blackboxCore.SHOCK_G)) {
                    res.statusCode = 422;
                    res.end(JSON.stringify({ error: `Aucun choc de ${blackboxCore.SHOCK_G} G ou plus dans la fenêtre : ce n'est pas un accident.` }));
                    return;
                }
                crashWindow = {
                    seconds: blackboxCore.CRASH_WINDOW_SECONDS,
                    firstSeqId: inWindow[0].seqId,
                    lastSeqId: inWindow[inWindow.length - 1].seqId,
                    frameCount: inWindow.length
                };
            }
            // Trame brute : seuls les octets signés vont au coffre, rien de ce que le client ajoute à côté
            const finalFrames = payloads.map((f) => (f && typeof f.raw === "string" ? { raw: f.raw } : f));

            // Même envoi répété (réseau coupé avant la réponse) : même preuve, 201, rien de plus au coffre
            const existing = await store.findTelemetrySession(authUser.uid, merkleVerification.finalHashHex);
            if (existing) {
                res.statusCode = 201;
                res.end(JSON.stringify({ success: true, duplicate: true, ...existing }));
                return;
            }
            const sealingKey = `${authUser.uid}:${merkleVerification.finalHashHex}`;
            if (sealing.has(sealingKey)) {
                res.statusCode = 409;
                res.end(JSON.stringify({ error: "Cet accident est déjà en cours d'enregistrement : réessayez." }));
                return;
            }
            sealing.add(sealingKey);
            let sessionRecord;
            try {
                const evidenceReceipt = await wormVault.sealTelemetryEvidence(authUser.uid, {
                    uid: authUser.uid,
                    hardwareId: unit.serial,
                    isCrashReport: Boolean(isCrashReport),
                    impactTimestamp: typeof impactTimestamp === "number" ? impactTimestamp : null,
                    crashWindow,
                    merkleSeedHex: merkleSeedHex.toLowerCase(),
                    merkleRootHex: merkleVerification.finalHashHex,
                    ecdsaSignature,
                    ecdsaPublicKey: unit.ecdsaPublicKey,
                    merkleVerified: true,
                    ecdsaVerified: true,
                    frames: finalFrames
                });

                sessionRecord = await store.insertTelemetrySession({
                    sessionId: crypto.randomUUID(),
                    uid: authUser.uid,
                    hardwareId: unit.serial,
                    isCrashReport: Boolean(isCrashReport),
                    impactTimestamp: typeof impactTimestamp === "number" ? Math.round(impactTimestamp) : null,
                    frameCount: finalFrames.length,
                    merkleVerified: true,
                    merkleRootHex: merkleVerification.finalHashHex,
                    ecdsaVerified: true,
                    wormStoragePath: evidenceReceipt.storagePath,
                    wormSha256Hex: evidenceReceipt.sha256Hex,
                    sealedAt: evidenceReceipt.sealedAt
                });
            } finally {
                sealing.delete(sealingKey);
            }
            await audit({ action: AUDIT_ACTIONS.EVIDENCE_SEALED, actorUid: authUser.uid, actorRole: authUser.role,
                targetType: "telemetry_session", targetId: sessionRecord.sessionId,
                details: { frames: finalFrames.length, crash: Boolean(isCrashReport), unit: unit.serial } });

            res.statusCode = 201;
            res.end(JSON.stringify({
                success: true,
                ...sessionRecord
            }));
            return;
        }

        // 4b. PROVISIONNEMENT D'UN BOÎTIER (admin) : la clé publique est figée à cette étape
        if (req.method === "POST" && pathname === "/api/v1/admin/blackbox/units") {
            const authUser = await extractPrivilegedUser(req);
            if (!authUser || authUser.role !== "admin") {
                if (authUser && !isRateLimited(authUser.uid, deniedLimit)) {
                    await audit({ action: AUDIT_ACTIONS.ADMIN_BLACKBOX_PROVISION, outcome: "denied",
                        actorUid: authUser.uid, actorRole: authUser.role });
                }
                res.statusCode = 403;
                res.end(JSON.stringify({ error: "Réservé aux administrateurs." }));
                return;
            }
            const { serial, ecdsaPublicKey, ownerUid, revision } = body;
            if (typeof serial !== "string" || !blackboxCore.isValidSerial(serial) ||
                !blackboxCore.isValidEcdsaPublicKey(ecdsaPublicKey)) {
                res.statusCode = 400;
                res.end(JSON.stringify({ error: "Numéro de série ou clé publique ECDSA P-256 invalide." }));
                return;
            }
            let unit;
            try {
                unit = await store.createBlackboxUnit({
                    serial,
                    revision: typeof revision === "string" ? revision : "V1",
                    ecdsaPublicKey: ecdsaPublicKey.trim(),
                    ownerUid: typeof ownerUid === "string" ? ownerUid : null
                });
            } catch (e) {
                if (e instanceof StoreError) {
                    res.statusCode = (e.code === "UNIT_EXISTS" || e.code === "KEY_EXISTS") ? 409 : 400;
                    res.end(JSON.stringify({ error: e.message }));
                    return;
                }
                throw e;
            }
            await audit({ action: AUDIT_ACTIONS.ADMIN_BLACKBOX_PROVISION, actorUid: authUser.uid, actorRole: authUser.role,
                targetType: "blackbox_unit", targetId: unit.serial, details: { assigned: Boolean(unit.ownerUid) } });
            res.statusCode = 201;
            res.end(JSON.stringify({ serial: unit.serial, status: unit.status, ownerUid: unit.ownerUid }));
            return;
        }

        // 4a-bis. ESPACE ASSUREUR : le pilote ouvre un dossier sur un accident signé et scellé ;
        // l'assureur vérifie son entreprise (SIREN) et retrouve le dossier par son code (72 h).
        if (pathname === "/api/v1/telemetry/crashes" || pathname === "/api/v1/litigation/cases" ||
            pathname === "/api/v1/insurer/profile" || pathname.startsWith("/api/v1/insurer/cases/")) {
            const authUser = extractBearerUser(req);
            const send = (status, data) => { res.statusCode = status; res.end(JSON.stringify(data)); };
            if (!authUser) return send(401, { error: "Connexion requise." });

            if (req.method === "GET" && pathname === "/api/v1/telemetry/crashes") {
                return send(200, { crashes: await store.listCrashSessions(authUser.uid) });
            }
            if (req.method === "POST" && pathname === "/api/v1/litigation/cases") {
                if (isRateLimited(authUser.uid, litigationLimit)) return rejectTooManyAttempts(res, litigationLimit);
                // 16 signes tirés au hasard (≈ 80 bits) : un code ne se devine pas
                const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
                const raw = Array.from({ length: 16 }, () => alphabet[crypto.randomInt(alphabet.length)]).join("");
                const caseCode = `LITIGE-${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}-${raw.slice(12)}`;
                const created = await store.createLitigationCase({ caseCode, uid: authUser.uid,
                    sessionId: body && body.sessionId, expiresAt: new Date(Date.now() + 72 * 3600 * 1000).toISOString() });
                if (!created) return send(404, { error: "Accident introuvable sur ce compte." });
                return send(201, created);
            }
            if (req.method === "GET" && pathname === "/api/v1/insurer/profile") {
                const p = await store.getInsurerProfile(authUser.uid);
                return send(200, p ? { registered: true, name: p.name, siren: p.siren, nafLabel: p.nafLabel, billingEmail: p.billingEmail }
                    : { registered: false });
            }
            if (req.method === "POST" && pathname === "/api/v1/insurer/profile") {
                if (isRateLimited(authUser.uid, insurerLimit)) return rejectTooManyAttempts(res, insurerLimit);
                const email = body && typeof body.billingEmail === "string" ? body.billingEmail.trim().toLowerCase() : "";
                if (email.length > 254 || !EMAIL_RE.test(email)) return send(400, { error: "Adresse email de facturation invalide." });
                let company;
                try {
                    company = await verifyInsurer(body && body.siren, options.insurerFetch || globalThis.fetch);
                } catch (e) {
                    if (!(e instanceof VerificationError)) throw e;
                    return send(e.code === "DIRECTORY_DOWN" ? 503 : e.code === "NOT_INSURANCE" ? 403 : 400, { error: e.message });
                }
                // shortcut: prouve que le SIREN a une activité autorisée (ALLOWED_NAF), pas que ce compte y travaille ;
                // à vérifier (email du domaine de l'entreprise, contrat signé) avant d'ouvrir la vente des rapports.
                await store.saveInsurerProfile(authUser.uid, { ...company, billingEmail: email });
                return send(200, { name: company.name, siren: company.siren, naf: company.naf, nafLabel: company.nafLabel,
                    address: company.address, vatNumber: company.vatNumber });
            }
            const codeMatch = pathname.match(/^\/api\/v1\/insurer\/cases\/(LITIGE-[A-Z0-9-]{4,57})$/);
            if (req.method === "GET" && codeMatch) {
                if (isRateLimited(authUser.uid, insurerLimit)) return rejectTooManyAttempts(res, insurerLimit);
                const c = await store.getLitigationCase(codeMatch[1]);
                await audit({ action: AUDIT_ACTIONS.B2B_REPORT_ACCESS, outcome: c ? "success" : "denied", actorUid: authUser.uid,
                    actorRole: authUser.role, targetType: "insurer_report", targetId: codeMatch[1], details: { part: "preview" } });
                if (!c) return send(404, { error: "Dossier introuvable ou expiré (valable 72 h). Vérifiez le code transmis par le conducteur." });
                // Aperçu seulement : rien qui identifie le conducteur. shortcut: le rapport payé n'existe pas
                // encore (vente des rapports fermée, catégorie non livrable dans payments.js) ; à faire avant d'ouvrir la vente.
                // Sans signal GPS, le boîtier compte depuis son allumage (main.c) : pas une date, donc null
                const gpsTime = c.impactTimestamp >= GPS_TIME_MIN;
                return send(200, { caseCode: c.caseCode, expiresAt: c.expiresAt,
                    impactAt: gpsTime ? new Date(c.impactTimestamp * 1000).toISOString() : null, receivedAt: c.sealedAt,
                    signedByUnit: c.ecdsaVerified === true, frameCount: c.frameCount, paid: false });
            }
            return send(405, { error: "Méthode non autorisée." });
        }

        // 4b-ter. CONSOLE DES BOÎTIERS (admin-blackbox.html) : liste, historique, état, attribution, infos
        const unitAdminMatch = pathname.match(/^\/api\/v1\/admin\/blackbox\/units(?:\/([A-Za-z0-9-]{1,32})\/(history|status|assign|unassign|info))?$/);
        if (unitAdminMatch && (req.method === "GET" || unitAdminMatch[1])) {
            const authUser = await extractPrivilegedUser(req);
            if (!authUser || authUser.role !== "admin") {
                // Un compte connecté qui tente la console sans être admin laisse une trace (audit 11/12/2026)
                if (authUser && !isRateLimited(authUser.uid, deniedLimit)) {
                    await audit({ action: req.method === "GET" ? AUDIT_ACTIONS.ADMIN_BLACKBOX_READ : AUDIT_ACTIONS.ADMIN_BLACKBOX_UPDATE,
                        outcome: "denied", actorUid: authUser.uid, actorRole: authUser.role,
                        targetType: "blackbox_unit", targetId: unitAdminMatch[1] || null, details: { op: unitAdminMatch[2] || "list" } });
                }
                res.statusCode = 403;
                res.end(JSON.stringify({ error: "Réservé aux administrateurs." }));
                return;
            }
            const [, serial, op] = unitAdminMatch;
            const isRead = req.method === "GET";
            if (isRead !== (!op || op === "history") || (!isRead && req.method !== "POST")) {
                res.statusCode = 405;
                res.end(JSON.stringify({ error: "Méthode non autorisée." }));
                return;
            }
            try {
                let result;
                if (!op) result = { units: await blackboxAdmin.list() };
                else if (op === "history") result = { history: await blackboxAdmin.history(serial) };
                else {
                    const fn = { status: "setStatus", assign: "assign", unassign: "unassign", info: "updateInfo" }[op];
                    result = await blackboxAdmin[fn](serial, body || {}, authUser.uid);
                    await audit({ action: AUDIT_ACTIONS.ADMIN_BLACKBOX_UPDATE, actorUid: authUser.uid, actorRole: authUser.role,
                        targetType: "blackbox_unit", targetId: serial, details: { op } });
                }
                res.statusCode = 200;
                res.end(JSON.stringify(result));
            } catch (e) {
                if (e instanceof BlackboxAdminError || (e instanceof StoreError && e.code === "STATUS_CHANGED")) {
                    res.statusCode = e instanceof StoreError ? 409 : e.status;
                    res.end(JSON.stringify({ error: e.message }));
                    return;
                }
                throw e;
            }
            return;
        }

        // 4b-bis. MISE EN SERVICE EN USINE — le boîtier fabrique sa clé dans la puce ; le serveur
        // attribue le numéro de série et le lie définitivement à cette clé. Preuve de possession :
        // le boîtier signe un défi du serveur (une usine ne peut pas présenter une clé fabriquée
        // sur son propre PC sans que la puce l'ait signée). Comptes « factory » ou « admin ».
        if (req.method === "POST" && (pathname === "/api/v1/factory/challenge" || pathname === "/api/v1/factory/units")) {
            const authUser = await extractPrivilegedUser(req);
            if (!authUser || (authUser.role !== "factory" && authUser.role !== "admin")) {
                res.statusCode = 403;
                res.end(JSON.stringify({ error: "Réservé à la mise en service en usine." }));
                return;
            }
            if (pathname === "/api/v1/factory/challenge") {
                const challenge = crypto.randomBytes(32).toString("hex");
                // Défi signé et daté (5 min) : vérifiable par n'importe quelle instance du serveur
                const challengeToken = signSovereignJwt({ uid: `factory-pop:${authUser.uid}`, purpose: "factory-pop", ctx: { challenge, by: authUser.uid } }, { expiresInSec: 300 });
                res.statusCode = 200;
                res.end(JSON.stringify({ challenge, challengeToken, expiresInSec: 300 }));
                return;
            }
            const { ecdsaPublicKey, challengeToken, popSignature } = body;
            const revision = body.revision === undefined ? "V1" : body.revision;
            const type = body.type === undefined ? "SERIES" : body.type;
            if (typeof ecdsaPublicKey !== "string" || !/^04[0-9a-fA-F]{128}$/.test(ecdsaPublicKey) ||
                !blackboxCore.isValidEcdsaPublicKey(ecdsaPublicKey) ||
                !blackboxCore.HW_REVISIONS.includes(revision) || !["SERIES", "PROTOTYPE"].includes(type)) {
                res.statusCode = 400;
                res.end(JSON.stringify({ error: "Clé publique (04 + 128 hex), révision ou type invalide." }));
                return;
            }
            const ch = typeof challengeToken === "string" ? verifySovereignJwt(challengeToken) : { valid: false };
            if (!ch.valid || ch.payload.purpose !== "factory-pop" || !ch.payload.ctx || ch.payload.ctx.by !== authUser.uid ||
                !/^[0-9a-f]{64}$/.test(ch.payload.ctx.challenge || "")) {
                res.statusCode = 401;
                res.end(JSON.stringify({ error: "Défi absent, expiré ou émis pour un autre poste." }));
                return;
            }
            const pubHex = ecdsaPublicKey.toLowerCase();
            const message = Buffer.from(`mon50cc-factory-pop:${ch.payload.ctx.challenge}:${pubHex}`, "utf8");
            if (typeof popSignature !== "string" || !blackboxCore.verifyEcdsaP256Signature(message, popSignature, pubHex)) {
                res.statusCode = 422;
                res.end(JSON.stringify({ error: "Le boîtier n'a pas prouvé qu'il détient la clé privée." }));
                return;
            }
            let reg;
            try {
                reg = await store.registerFactoryUnit({ ecdsaPublicKey: pubHex, revision, type, nextSerial: blackboxCore.nextSerial });
            } catch (e) {
                if (e instanceof StoreError || /prototypes/.test(e.message)) {
                    res.statusCode = 409;
                    res.end(JSON.stringify({ error: e.message }));
                    return;
                }
                throw e;
            }
            if (reg.created) {
                await audit({ action: AUDIT_ACTIONS.FACTORY_UNIT_REGISTERED, actorUid: authUser.uid, actorRole: authUser.role,
                    targetType: "blackbox_unit", targetId: reg.unit.serial, details: { revision, type } });
            }
            // Même clé présentée deux fois (outil relancé) → même numéro, rien de créé
            res.statusCode = reg.created ? 201 : 200;
            res.end(JSON.stringify({ serial: reg.unit.serial, revision: reg.unit.revision, created: reg.created }));
            return;
        }

        return NEXT;
    };
};
