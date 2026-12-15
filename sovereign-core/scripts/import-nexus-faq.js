#!/usr/bin/env node
/**
 * Réponses de Nexus Atlas écrites à l'avance (24/11/2026, relues par Xavier) : nexus-faq.json.
 * - « valide » : Nexus les répète tout de suite, sans IA.
 * - « a_verifier » : conseils d'entretien, gardés en brouillon jusqu'à validation par un garage partenaire
 *   (page admin-nexus.html) ; Nexus ne les répète pas avant.
 * N'ajoute que les questions absentes de la base. Une question déjà en base n'est jamais touchée : ni son
 * statut (sinon une réponse validée dans admin-nexus repasserait en brouillon, vu le 15/12/2026), ni son texte
 * (corrigé peut-être avec « Corriger »), ni son compteur. Pour changer une réponse existante : admin-nexus.html.
 * Sans --apply : liste ce qui serait ajouté, sans rien écrire.
 *   docker compose -f docker-compose.vps.yml exec -T sovereign-api node scripts/import-nexus-faq.js [--apply]
 */
"use strict";

const fs = require("fs");
const path = require("path");
const { normalizeQuestion } = require("../server/nexus-brain");

const LIST_MAX = 500; // plafond de listNexusNotebook

async function importFaq(store, faq, { apply = false, reviewer = `faq-${new Date().toISOString().slice(0, 10)}` } = {}) {
    const norms = new Set(faq.map((e) => normalizeQuestion(e.q)));
    if (norms.size !== faq.length) throw new Error("deux questions identiques une fois normalisées");
    const known = await store.listNexusNotebook({ limit: LIST_MAX });
    if (known.length >= LIST_MAX) throw new Error(`carnet de ${LIST_MAX} lignes ou plus : impossible de savoir ce qui existe déjà`);
    const existing = new Set(known.map((e) => e.questionNorm));
    const nouvelles = faq.filter((e) => !existing.has(normalizeQuestion(e.q)));
    if (apply) {
        for (const e of nouvelles) {
            const { id } = await store.recordNexusAnswer({ questionNorm: normalizeQuestion(e.q), question: e.q, answer: e.a });
            await store.updateNexusEntry(id, {
                status: e.statut, answer: e.a, reviewNote: e.note, ...(e.statut === "valide" ? { reviewedBy: reviewer } : {}),
            });
        }
    }
    return { nouvelles: nouvelles.map((e) => e.q), dejaEnBase: faq.length - nouvelles.length };
}

async function main() {
    const { createPgStore } = require("../server/store-pg");
    const faq = JSON.parse(fs.readFileSync(path.join(__dirname, "nexus-faq.json"), "utf8"));
    const apply = process.argv.includes("--apply");
    const store = createPgStore({ connectionString: process.env.DATABASE_URL });
    const { nouvelles, dejaEnBase } = await importFaq(store, faq, { apply });
    console.log(`${apply ? "COPIE" : "SIMULATION"} : ${nouvelles.length} nouvelle(s), ${dejaEnBase} déjà en base (laissées telles quelles).`);
    for (const q of nouvelles) console.log(`  + ${q}`);
    process.exit(0); // le pool de connexions ne se ferme pas tout seul
}

if (require.main === module) {
    main().catch((e) => {
        console.error("Arrêt :", e.message);
        process.exit(1);
    });
}

module.exports = { importFaq };
