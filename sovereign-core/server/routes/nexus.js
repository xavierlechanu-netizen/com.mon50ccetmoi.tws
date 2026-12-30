/**
 * Nexus Atlas : question du pilote, carnet de l'administrateur.
 */
"use strict";

const { AUDIT_ACTIONS } = require("../audit-log");
const { NEXT } = require("../commun");

module.exports = function createNexusRoutes({ store, nexusBrain, nexusVerifier, isRateLimited, rejectTooManyAttempts, extractBearerUser, extractPrivilegedUser, audit }) {
    const nexusLimit = { maxAttempts: 20, windowMs: 10 * 60 * 1000, hits: new Map() };
    const NEXUS_DECISIONS = { valider: "valide", corriger: "valide", refuser: "refuse" };

    return async function handle(req, res, { url, pathname, body }) {
        // 5 quater. NEXUS ATLAS : question du pilote (l'appli a déjà essayé ses commandes et Légifrance).
        //          Urgence → « SOS » sans jamais passer par Mistral (nexus-brain.js).
        if (req.method === "POST" && pathname === "/api/v1/nexus/ask") {
            const authUser = extractBearerUser(req);
            if (!authUser) {
                res.statusCode = 401;
                res.end(JSON.stringify({ error: "Connectez-vous pour parler à Nexus Atlas." }));
                return;
            }
            if (typeof body.question !== "string" || !body.question.trim() || body.question.length > 2000) {
                res.statusCode = 400;
                res.end(JSON.stringify({ error: "Question vide ou trop longue." }));
                return;
            }
            if (isRateLimited(`nexus:${authUser.uid}`, nexusLimit)) {
                rejectTooManyAttempts(res, nexusLimit);
                return;
            }
            const out = await nexusBrain.ask({ question: body.question, driving: body.driving === true });
            res.statusCode = 200;
            res.end(JSON.stringify(out));
            return;
        }

        // 5 quinquies. NEXUS ATLAS, administrateur : carnet d'apprentissage (questions les plus posées
        //              d'abord) et décision (valider, corriger, refuser). Chaque lecture et décision est notée.
        const nexusEntryMatch = pathname.match(/^\/api\/v1\/admin\/nexus\/carnet(?:\/(\d{1,12}))?$/);
        if (nexusEntryMatch && (req.method === "GET" || req.method === "POST")) {
            const authUser = await extractPrivilegedUser(req);
            if (!authUser || authUser.role !== "admin") {
                res.statusCode = 403;
                res.end(JSON.stringify({ error: "Réservé aux administrateurs." }));
                return;
            }
            if (req.method === "GET" && !nexusEntryMatch[1]) {
                const status = url.searchParams.get("status");
                await audit({ action: AUDIT_ACTIONS.ADMIN_NEXUS_READ, actorUid: authUser.uid, actorRole: authUser.role });
                res.statusCode = 200;
                res.end(JSON.stringify({
                    mistral: nexusBrain.llmConfigured,
                    enAttente: nexusVerifier.pending(),
                    entries: await store.listNexusNotebook({ status: status || null, limit: Number(url.searchParams.get("limit")) || 100 }),
                }));
                return;
            }
            const id = Number(nexusEntryMatch[1]);
            const decision = NEXUS_DECISIONS[body.decision];
            const answer = typeof body.answer === "string" ? body.answer.trim() : "";
            if (req.method !== "POST" || !id || !decision || (body.decision === "corriger" && (!answer || answer.length > 4000))) {
                res.statusCode = 400;
                res.end(JSON.stringify({ error: "Décision attendue : valider, corriger (avec la réponse corrigée) ou refuser." }));
                return;
            }
            const updated = await store.updateNexusEntry(id, {
                status: decision, answer: body.decision === "corriger" ? answer : undefined, reviewedBy: authUser.uid,
            });
            if (!updated) {
                res.statusCode = 404;
                res.end(JSON.stringify({ error: "Entrée introuvable." }));
                return;
            }
            await audit({ action: AUDIT_ACTIONS.ADMIN_NEXUS_REVIEW, actorUid: authUser.uid, actorRole: authUser.role,
                targetType: "nexus_entry", targetId: String(id), details: { decision: body.decision } });
            res.statusCode = 200;
            res.end(JSON.stringify(updated));
            return;
        }

        return NEXT;
    };
};
