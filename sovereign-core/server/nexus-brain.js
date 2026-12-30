/**
 * nexus-brain.js — Cerveau de Nexus Atlas sur le serveur souverain (19/11/2026).
 *
 * Décidé avec l'utilisateur : Nexus Atlas répond d'abord avec ce qu'il sait ; s'il n'a pas la réponse,
 * il passe la question à Mistral 7B, installé SUR LE VPS (Ollama, aucun service extérieur, gratuit).
 *
 * Ordre, pour chaque question (l'appli a déjà essayé ses commandes et sa base Légifrance) :
 *   1. URGENCE (chute, accident, blessure, secours…) : réponse « SOS » tout de suite. JAMAIS Mistral,
 *      jamais gardée dans le carnet. Règle absolue de l'utilisateur.
 *   2. Réponses APPRISES et validées (carnet d'apprentissage) : réponse immédiate.
 *   3. LOI (amende, permis, autoroute, débridage…) : jamais Mistral. Elle vient de la base Légifrance
 *      de l'appli ; si elle n'y est pas, Nexus Atlas le dit.
 *   4. MISTRAL 7B : réponse avec la personnalité et les règles de Nexus Atlas. Gardée dans le carnet,
 *      puis vérifiée (nexus-verifier.js).
 *   5. Mistral occupé, trop lent ou absent : « Je n'ai pas la réponse pour l'instant. Réessayez un peu
 *      plus tard. » Jamais de réponse inventée.
 *
 * Testé : tests/nexus-brain.test.js (Mistral simulé).
 */
"use strict";

const REPLY_LATER = "Je n'ai pas la réponse pour l'instant. Réessayez un peu plus tard.";
// Mistral est coupé chaque nuit de 1 h à 5 h, heure de Paris (cron /etc/cron.d/mon50cc-nuit, deploy/install.sh).
const REPLY_NIGHT = "Je ne suis pas disponible à cette heure (de 1 h à 5 h du matin), pour votre sécurité : reposez-vous. Réessayez ce matin.";
const REPLY_EMERGENCY = "Urgence détectée. Annulez l'alerte SOS si tout va bien. " +
    "En cas de blessure ou de danger, appelez le 112.";
const REPLY_DISTRESS = "Appelez le 3114, le numéro national de prévention du suicide : gratuit, 24 heures sur 24. " +
    "En danger immédiat, appelez le 112. Annulez l'alerte SOS si vous ne voulez pas prévenir vos proches.";
const REPLY_LAW_UNKNOWN = "Je ne réponds aux questions de loi qu'avec les textes officiels (Légifrance), " +
    "et celle-ci n'est pas encore dans ma base. Consultez la rubrique « Code de la route » de l'appli " +
    "ou legifrance.gouv.fr.";
const MAX_QUESTION = 500;

/** Texte comparable : minuscules, sans accents, sans ponctuation, espaces simples. */
function normalizeQuestion(text) {
    return String(text || "")
        .toLowerCase()
        .normalize("NFD").replace(/[̀-ͯ]/g, "")
        .replace(/[’`]/g, "'")
        .replace(/[^a-z0-9' ]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}

// Urgences : mots et expressions (sur le texte normalisé, sans accents). Mêmes règles que l'appli
// (src/js/nexus-brain-local.js) ; tests/nexus-brain.test.js vérifie que les deux listes sont identiques.
// Seuls, ces appels à l'aide accompagnent souvent une simple panne (« en panne, aidez-moi »)
// Détresse (16/12/2026) : le 3114 en plus du 112 ; le compte à rebours vers les proches reste
const DETRESSE = /\bsuicid|\bje (vais|veux) (mourir(?! de rire)|me tuer|en finir($| avec (la|ma) vie))\b|\benvie (de mourir(?! de rire)|d'en finir|de me tuer)\b|\b(veux plus|plus envie de) vivre\b(?! (en|a|au|aux|dans|chez|ici|la bas)\b)|\bj'en (peux|peu) plus de (vivre|ma vie)\b(?! (en|a|au|aux|dans|chez|ici|la bas)\b)/;
const CHUTE_OU_ACCIDENT = /\b(chute|accident|accidente|accidentee|collision|percute|percutee|renverse|renversee)\b/;
const SERVICES_DE_SECOURS = /\b(samu|pompiers|ambulance|112)\b/;
// Question générale (« comment éviter une chute », « c'est quoi le 112 ») : ces deux mots-là ne suffisent pas
const QUESTION_GENERALE = /^(comment (eviter|prevenir)|c'est quoi)\b(?!.*\bnumero\b)/;
const APPEL_A_L_AIDE = /\b(au secours|aidez moi|aide moi|a l'aide|sos|urgence|urgent)\b/;
const EMERGENCY_PATTERNS = [
    /\bje (suis|me suis) (tombe|tombee|blesse|blessee)\b/,
    CHUTE_OU_ACCIDENT,
    APPEL_A_L_AIDE,
    /\b(blesse|blessee|blesses|blessees|blessure|saigne|saignent|saignement|sang|evanoui|evanouie|inconscient|inconsciente|fracture|casse la jambe|casse le bras)\b/,
    // « J'ai mal réglé / compris » n'est pas une douleur : liste des erreurs, tout le reste reste une urgence
    /\bj'ai (tres |trop )?mal\b(?! (regle|compris|serre|mis|monte|remonte|visse|devisse|branche|rempli|entendu|lu|vu|fait|choisi|gare|ferme|note|ecrit|explique|place|pose|change|nettoye|installe|a comprendre|a demarrer)\b)/,
    /\b(appelle|appelez|appeler|prevenir|previens|prevenez|envoie|envoyez) (les |la |le )?(secours|pompiers|samu|112|15|18|17)\b(?! (janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)\b)/,
    // Un vol se signale à la police, mais ne doit pas alerter les proches
    /^(?!.*\b(vol|vole|volee|voler|voleur)\b).*\b(appelle|appelez|appeler|prevenir|previens|prevenez|envoie|envoyez) (la )?(police|gendarmerie)\b/,
    /\b(m'a|m'ont|fait|faite|ete) (agresse|agressee|agresser)\b/,
    /\bbesoin (de|des) secours\b/,
    SERVICES_DE_SECOURS,
    // « il ne bouge plus » : une personne (un « il » qui désigne le scooter donne une alerte à annuler, côté sûr)
    /\b(il|elle|ils|elles) ne (bouge|bougent|respire|respirent) plus\b|\bmalaise\b/,
    // Ajout du 16/12/2026 : phrases passées à côté (« je me suis fait renverser », « mon ami ne respire plus »)
    /\b(fait|faite) (renverser|percuter|faucher)\b|\baccrochage\b|\bne (respire|respirent) plus\b/,
    /\bje suis (a|par) terre\b|\b(me|se) relever\b|\bcasse la (gueule|figure)\b|\bme suis (pris|prise) (une voiture|un camion|un mur|un poteau|un arbre)\b/,
    // Ajout du 20/12/2026 : partaient vers Mistral (souffle, cœur, « m'a foncé dessus », membre insensible)
    /\b(plus|pas|mal) a respirer\b|\bpeux (plus|pas) respirer\b|\brespire mal\b|\bevanouir\b|\b(crise|arret) cardiaque\b/,
    /\bm'(a|ont|est|sont) (fonce|roule|rentre|rentres) (dessus|dedans)\b|\bne sens plus (ma jambe|mes jambes|mon bras|mes bras)\b/,
    // Ajout du 30/12/2026 : membre cassé, proche inanimé, convulsions, feu. « bras oscillant », « mon scooter ne bouge plus » : non
    /\b((ma|mon) (jambe|poignet|cheville|epaule|clavicule|genou|bras) (est )?cassee?|j'ai (la|le|une?) (jambe|poignet|cheville|epaule|clavicule|genou|bras) cassee?|me suis (casse|fracture|deboite|luxe|demis)e? (la |le |l'|une? )(jambe|poignet|cheville|epaule|clavicule|genou|bras))\b/,
    /\b(copain|copine|ami|amie|pote|frere|soeur|mere|pere|fils|fille|gars|mec|pilote|passager|passagere|quelqu'un|monsieur|dame|enfant|mari|femme) (ne )?(bouge|respire) plus\b/,
    /\b(convulse|convulsent|convulsions?|hemorragie|a pris feu|est en feu|en flammes)\b/,
    DETRESSE,
];
// « Tomber en panne » n'est pas une chute
const TOMBE_EN_PANNE = /\btomb\w* en panne\b/g;

function emergencyReply(text) {
    if (!DETRESSE.test(normalizeQuestion(text))) return { reply: REPLY_EMERGENCY, action: "SOS", source: "urgence" };
    return { reply: REPLY_DISTRESS, action: "SOS", source: "urgence", distress: true };
}

function isEmergency(text) {
    const t = normalizeQuestion(text).replace(TOMBE_EN_PANNE, "en panne");
    if (!t) return false;
    const generale = QUESTION_GENERALE.test(t);
    const hits = EMERGENCY_PATTERNS.filter((re) => re.test(t) && !(generale && (re === CHUTE_OU_ACCIDENT || re === SERVICES_DE_SECOURS)));
    if (hits.length === 0) return false;
    // Une panne et un simple appel à l'aide : pas une urgence. Un mot de blessure, de chute ou de secours en fait une.
    return !(/\bpanne\b/.test(t) && hits.every((re) => re === APPEL_A_L_AIDE));
}

// Loi : jamais Mistral (l'essai du 19/11/2026 : « autoroute pas recommandée » au lieu d'« interdite »)
const LAW_PATTERNS = [
    /\b(loi|legal|legale|illegal|illegale|interdit|interdite|autorise|autorisee|obligatoire|droit de)\b/,
    // (« points » seul viserait aussi les points mon50cc de l'appli : seulement le retrait de points)
    /\b(amende|contravention|sanction|retrait de points|perte de points|retrait de permis|fourriere|confiscation|saisie)\b/,
    /\b(permis|bsr|permis am|age minimum|quel age|a quel age|ans pour conduire)\b/,
    /\b(autoroute|voie rapide|code de la route|article)\b/,
    /\b(debrid\w*|kit|pot non homologue)\b/,
    /\b(assurance|assureur|constat|responsabilite|litige|avocat|tribunal|plainte)\b/,
    /\b(crit ?air|zfe|vignette)\b/,
    /\b(le droit|piste cyclable|voie de bus|trottoir|nationale)\b|\b(emmener|transporter|prendre) (un |une )?(passager|passagere)\b/,
    /\b(telephon\w*|ecouteurs|oreillettes?)\b.*\b(roul|condui)\w*|\b(roul|condui)\w*.*\b(telephon\w*|ecouteurs|oreillettes?)\b/,
    /\b(casque|gants)\b.*\b(obligatoire|homologue)\b|\b(obligatoire|homologue)\b.*\b(casque|gants)\b/,
];

function isLawQuestion(text) {
    const t = normalizeQuestion(text);
    return LAW_PATTERNS.some((re) => re.test(t));
}

const VALIDATED = ["valide", "valide_auto"];

/**
 * Réponse apprise pour une question proche : même question normalisée, ou au moins 80 % de mots en
 * commun (questions de 3 mots ou plus). @param {{id, questionNorm, answer}[]} entries validées
 */
// Mots qui ne disent rien du sujet d'une question (tournures, articles, pronoms) : ignorés pour comparer.
const MOTS_VIDES = new Set(("comment je tu il on nous vous mon ma mes ton ta tes son sa ses le la les un une des de du d l au aux en y " +
    "pour que qu quoi quel quelle quels quelles est ce c et a ai as ont suis es sont se s me m te t ca sur dans par puis peux peut " +
    "faire fait faut fais dois doit si ou mais quand sous avec ne pas plus tres bien 50 cc 50cc").split(" "));
// Le même geste dit avec d'autres mots
const SYNONYMES = { vidang: "chang", remplac: "chang" };

/** Racine grossière : « gagner », « gagne », « gagnes » → « gagn » ; « points » → « point ». Assez pour comparer deux questions. */
function racine(mot) {
    const r = mot.replace(/(ement|ent|er|ez|es|e|s|x)$/, "");
    return r.length >= 3 ? r : mot;
}

function motsDuSujet(norm) {
    // « c'est », « l'appli », « d'autoroute » : on coupe à l'apostrophe pour comparer les vrais mots
    // « jog50 » → « jog 50 » (mais « sp95 » et « e10 » restent entiers)
    return new Set(norm.replace(/'/g, " ").replace(/([a-z]{3,})(\d)/g, "$1 $2").split(" ")
        .filter((w) => w.length > 1 && !MOTS_VIDES.has(w)).map(racine).map((r) => SYNONYMES[r] || r));
}

/**
 * Réponse apprise la plus proche d'une question (texte normalisé), ou null : d'abord la même question mot pour mot,
 * sinon celle qui partage le plus de mots du sujet (au moins 2, et 60 % des mots des deux questions).
 * shortcut: comparaison de racines sans IA ; elle rate les reformulations avec d'autres mots, qui passent alors à Mistral.
 */
function bestLearnedMatch(norm, entries) {
    const exact = entries.find((e) => e.questionNorm === norm);
    if (exact) return exact;
    const words = motsDuSujet(norm);
    if (!words.size) return null;
    let best = null;
    let bestScore = 0;
    for (const e of entries) {
        const other = motsDuSujet(e.questionNorm);
        let common = 0;
        for (const w of words) if (other.has(w)) common++;
        // Un seul mot en commun ne suffit pas (« données », « compte »… sont trop généraux), sauf si chacune n'a que ce mot
        if (common < (words.size === 1 && other.size === 1 ? 1 : 2)) continue;
        const score = common / (words.size + other.size - common);
        if (score > bestScore) { bestScore = score; best = e; }
    }
    return bestScore >= 0.6 ? best : null;
}

/** Retire ce qui pourrait identifier quelqu'un avant de garder une question dans le carnet. */
function sanitizeForNotebook(text) {
    return String(text || "")
        .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email]")
        .replace(/https?:\/\/\S+/g, "[lien]")
        .replace(/(\+33|0)\s?[1-9](?:[\s.-]?\d{2}){4}/g, "[téléphone]")
        .replace(/\b[A-Z]{2}-?\d{3}-?[A-Z]{2}\b/g, "[plaque]")
        .replace(/\d{5,}/g, "[nombre]")
        .slice(0, MAX_QUESTION)
        .trim();
}

/** Personnalité de Nexus Atlas pour Mistral (sur le serveur : l'appli ne peut pas la remplacer). */
function systemPrompt({ driving }) {
    return [
        "Tu es Nexus Atlas, l'assistant de l'application mon50ccetmoi, pour les conducteurs de scooters 50 cc",
        "et de voitures sans permis (VSP), en France. Tu vouvoies toujours le pilote, avec chaleur et clarté.",
        "Réponds en français, en texte simple (pas de JSON, pas de markdown).",
        driving
            ? "Le pilote roule : réponds en UNE ou DEUX phrases courtes, rien de plus."
            : "Réponds en 6 phrases au plus, de façon concrète.",
        "Règles absolues :",
        "- Ne réponds JAMAIS à une question de loi, d'amende, de permis, d'assurance ou de litige : dis que",
        "  Nexus Atlas répond à ces questions avec les textes officiels, dans la rubrique « Code de la route ».",
        "- Ne gère JAMAIS une urgence (chute, accident, blessure) : dis d'utiliser le bouton SOS et d'appeler le 112.",
        "- Ne conseille jamais le débridage, la conduite sans casque ni la conduite sur autoroute (interdite aux 50 cc et VSP).",
        "- Pour la mécanique, termine par : « ⚠️ Je suis une intelligence artificielle d'assistance. Faites valider",
        "  ces informations par un garagiste. »",
        "- Si tu ne sais pas, dis-le simplement. N'invente jamais un chiffre, un article de loi ou un nom.",
        // Leçon du 30/11/2026 : un voyant vert ne prouve rien (l'alerte SOS « configurée » n'avait jamais envoyé un SMS).
        "- N'affirme JAMAIS qu'une chose a marché, est partie ou est vérifiée (alerte SOS envoyée, proches prévenus,",
        "  signalement transmis, réglage enregistré, véhicule conforme) : tu ne peux pas le voir. Dis « je ne peux pas",
        "  le vérifier » et indique au pilote comment le constater lui-même (un essai, un message reçu, un garagiste).",
        "- Tu ne demandes ni ne gardes aucune donnée personnelle.",
        "- Si le pilote est grossier ou agressif : rappelle calmement les règles de respect de la communauté.",
        "Ce que tu sais (appris à Nexus Atlas par l'équipe, pour le contexte ; ne cite jamais d'article de loi) :",
        "- 50 cc et VSP : 45 km/h au plus ; autoroutes et voies rapides interdites.",
        "- Le débridage est interdit : amende, saisie du véhicule, assurance annulée en cas d'accident.",
        "- Équipements : casque homologué attaché, gants certifiés CE, gilet jaune à bord.",
        "- BSR / permis AM obligatoire pour les personnes nées à partir du 1er janvier 1988.",
        "- Vignette Crit'Air exigée dans les zones à faibles émissions (ZFE).",
    ].join("\n");
}

/**
 * Client Ollama (Mistral 7B sur le VPS).
 * @param {{url: string, model: string, timeoutMs?: number, fetchImpl?: Function}} opts
 */
function createLlmClient({ url, model, timeoutMs = 120000, fetchImpl = fetch }) {
    const base = String(url).replace(/\/+$/, "");
    return {
        model,
        async chat(messages, { maxTokens = 350 } = {}) {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), timeoutMs);
            try {
                const res = await fetchImpl(`${base}/api/chat`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ model, stream: false, keep_alive: "2m", messages,
                        options: { num_predict: maxTokens, temperature: 0.3, num_ctx: 3072 } }),
                    signal: controller.signal,
                });
                if (!res.ok) throw new Error(`Mistral a répondu ${res.status}`);
                const data = await res.json();
                const text = data && data.message && typeof data.message.content === "string" ? data.message.content.trim() : "";
                if (!text) throw new Error("Réponse vide de Mistral");
                return text;
            } finally {
                clearTimeout(timer);
            }
        },
    };
}

function llmFromEnv(env = process.env) {
    if (!env.NEXUS_LLM_URL) return null;
    return createLlmClient({ url: env.NEXUS_LLM_URL, model: env.NEXUS_LLM_MODEL || "mistral:7b",
        timeoutMs: Number(env.NEXUS_LLM_TIMEOUT_MS) || 120000 });
}

/**
 * @param {{store: object, llm: object|null, verifier?: object, log?: object}} deps
 */
function createNexusBrain({ store, llm, verifier = null, log = console, now = () => new Date() }) {
    let busy = false;
    const absent = () => {
        const h = Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: "Europe/Paris" }).formatToParts(now()).find((p) => p.type === "hour").value);
        return h >= 1 && h < 5 ? REPLY_NIGHT : REPLY_LATER;
    };

    return {
        get llmConfigured() {
            return Boolean(llm);
        },

        /**
         * @param {{question: string, driving?: boolean}} q
         * @returns {Promise<{source: string, reply: string, action: string}>}
         */
        async ask({ question, driving = false }) {
            const text = String(question || "").slice(0, MAX_QUESTION);
            // 1. Urgence : toujours avant tout le reste, jamais Mistral, jamais gardée
            if (isEmergency(text)) return emergencyReply(text);

            const norm = normalizeQuestion(text);
            if (!norm) return { source: "nexus", reply: "Je vous écoute. Posez-moi votre question.", action: "CHAT" };

            // 2. Déjà appris et validé
            const learned = await store.findLearnedNexusAnswer(norm);
            if (learned) {
                store.countNexusQuestion(learned.id).catch(() => {});
                return { source: "appris", reply: learned.answer, action: "CHAT" };
            }

            // 3. Loi : jamais Mistral
            if (isLawQuestion(text)) return { source: "loi", reply: REPLY_LAW_UNKNOWN, action: "LAWYER" };

            // 4. Mistral 7B, une question à la fois (le VPS n'a pas de carte graphique)
            if (!llm || busy) return { source: "indisponible", reply: !llm ? absent() : REPLY_LATER, action: "CHAT" };
            busy = true;
            let reply;
            try {
                reply = await llm.chat([
                    { role: "system", content: systemPrompt({ driving }) },
                    { role: "user", content: text },
                ], { maxTokens: driving ? 120 : 350 });
            } catch (e) {
                log.warn("[Nexus] Mistral indisponible :", e.message);
                return { source: "indisponible", reply: absent(), action: "CHAT" };
            } finally {
                busy = false;
            }

            // Carnet d'apprentissage : la question nettoyée et la réponse, « à vérifier »
            try {
                const entry = await store.recordNexusAnswer({
                    questionNorm: normalizeQuestion(sanitizeForNotebook(text)),
                    question: sanitizeForNotebook(text),
                    answer: reply,
                });
                if (verifier && entry && entry.created) verifier.enqueue(entry.id);
            } catch (e) {
                log.warn("[Nexus] Carnet d'apprentissage indisponible :", e.message);
            }
            return { source: "mistral", reply, action: "CHAT" };
        },

        /** Vrai si Mistral est libre (l'agent vérificateur ne passe qu'à ce moment-là). */
        isIdle() {
            return !busy;
        },

        /** Utilisé par l'agent vérificateur pour sa seconde lecture (même file d'attente). */
        async withLlm(fn) {
            if (!llm || busy) return null;
            busy = true;
            try {
                return await fn(llm);
            } finally {
                busy = false;
            }
        },
    };
}

module.exports = {
    createNexusBrain, createLlmClient, llmFromEnv, isEmergency, isLawQuestion, normalizeQuestion,
    sanitizeForNotebook, systemPrompt, bestLearnedMatch, motsDuSujet, VALIDATED, EMERGENCY_PATTERNS, REPLY_LATER, REPLY_NIGHT,
    REPLY_EMERGENCY, REPLY_LAW_UNKNOWN,
};
