/**
 * Cerveau de Nexus Atlas, côté appli (19/11/2026). Décidé avec l'utilisateur :
 * Nexus Atlas traite toutes les demandes en premier ; s'il n'a pas la réponse, il passe la question à
 * Mistral 7B, sur le serveur du VPS (sovereign-core/server/nexus-brain.js). Jamais Mistral pour une urgence.
 *
 *   1. URGENCE → « SOS » tout de suite (l'alerte demande confirmation avant d'envoyer les SMS).
 *   2. Commandes de l'appli (itinéraire, carburant, blague…) → Nexus Atlas lui-même (nexus-atlas-voice.js).
 *   3. Loi → base Légifrance de l'appli (legal-database.js).
 *   4. Sinon → serveur : réponses apprises et validées, puis Mistral 7B.
 *   5. Serveur ou Mistral indisponible → « Je n'ai pas la réponse pour l'instant. Réessayez un peu plus tard. »
 *
 * Aucun import : testé directement (tests/nexus-brain.test.js). Branchement : nexus-atlas-gemini.js.
 */

export const REPLY_LATER = "Je n'ai pas la réponse pour l'instant. Réessayez un peu plus tard.";
export const REPLY_EMERGENCY = "Urgence détectée. Annulez l'alerte SOS si tout va bien. " +
  "En cas de blessure ou de danger, appelez le 112.";

const REPLY_DISTRESS = "Appelez le 3114, le numéro national de prévention du suicide : gratuit, 24 heures sur 24. " +
  "En danger immédiat, appelez le 112. Annulez l'alerte SOS si vous ne voulez pas prévenir vos proches.";

/** Texte comparable : minuscules, sans accents, sans ponctuation (même règle que le serveur). */
export function normalizeQuestion(text) {
  return String(text || "")
    .toLowerCase()
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[’`]/g, "'")
    .replace(/[^a-z0-9' ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Mêmes règles que sovereign-core/server/nexus-brain.js (tests/nexus-brain.test.js compare les deux)
// Seuls, ces appels à l'aide accompagnent souvent une simple panne (« en panne, aidez-moi »)
// Détresse (16/12/2026) : le 3114 en plus du 112 ; le compte à rebours vers les proches reste
const DETRESSE = /\bsuicid|\bje (vais|veux) (mourir(?! de rire)|me tuer|en finir($| avec (la|ma) vie))\b|\benvie (de mourir(?! de rire)|d'en finir|de me tuer)\b|\b(veux plus|plus envie de) vivre\b(?! (en|a|au|aux|dans|chez|ici|la bas)\b)|\bj'en (peux|peu) plus de (vivre|ma vie)\b(?! (en|a|au|aux|dans|chez|ici|la bas)\b)/;
const CHUTE_OU_ACCIDENT = /\b(chute|accident|accidente|accidentee|collision|percute|percutee|renverse|renversee)\b/;
const SERVICES_DE_SECOURS = /\b(samu|pompiers|ambulance|112)\b/;
// Question générale (« comment éviter une chute », « c'est quoi le 112 ») : ces deux mots-là ne suffisent pas
const QUESTION_GENERALE = /^(comment (eviter|prevenir)|c'est quoi)\b(?!.*\bnumero\b)/;
const APPEL_A_L_AIDE = /\b(au secours|aidez moi|aide moi|a l'aide|sos|urgence|urgent)\b/;
export const EMERGENCY_PATTERNS = [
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

export function emergencyReply(text) {
  if (!DETRESSE.test(normalizeQuestion(text))) return { reply: REPLY_EMERGENCY, action: "SOS", source: "urgence" };
  return { reply: REPLY_DISTRESS, action: "SOS", source: "urgence", distress: true };
}

export function isEmergency(text) {
  const t = normalizeQuestion(text).replace(TOMBE_EN_PANNE, "en panne");
  if (!t) return false;
  const generale = QUESTION_GENERALE.test(t);
  const hits = EMERGENCY_PATTERNS.filter((re) => re.test(t) && !(generale && (re === CHUTE_OU_ACCIDENT || re === SERVICES_DE_SECOURS)));
  if (hits.length === 0) return false;
  // Une panne et un simple appel à l'aide : pas une urgence. Un mot de blessure, de chute ou de secours en fait une.
  return !(/\bpanne\b/.test(t) && hits.every((re) => re === APPEL_A_L_AIDE));
}

// Réponses de nexus-atlas-voice.js qui ne sont pas des commandes : on les affiche, rien à exécuter
const INFO_ACTIONS = new Set(["JOKE", "IDENTITY", "WEATHER_CHECK", "AI_DIAGNOSTIC", "SOCIAL_RADAR", "GO_HOME", "ASK_DESTINATION", "APPOINTMENT_INFO"]);

/**
 * Texte simple à partir d'un extrait HTML de la base juridique (<strong>, <br>…).
 * Le résultat ne contient jamais « < » ni « > » : aucune balise ne peut en sortir, même mal formée.
 */
export function plainText(html) {
  return String(html || "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]*>/g, " ")
    .replace(/[<>]/g, "")
    .replace(/&nbsp;/g, " ").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"')
    .replace(/&(lt|gt);/g, "")
    .replace(/&amp;/g, "&")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .trim();
}

/** Réponse tirée de la base Légifrance, ou null. @param {object|null} legalDb window.LegalDatabase */
export function legalAnswer(text, legalDb) {
  if (!legalDb || typeof legalDb.search !== "function") return null;
  let results = [];
  try {
    results = legalDb.search(text) || [];
  } catch {
    return null;
  }
  const first = Array.isArray(results) ? results.find((r) => r && r.title && r.content) : null;
  if (!first) return null;
  return `${plainText(first.title)}\n${plainText(first.content)}${first.source ? `\nSource : ${plainText(first.source)}` : ""}`;
}

/**
 * @param {{
 *   localEngine: {processQuery: Function, executeAction?: Function}|null,  // window.NexusAtlasEngine
 *   loadLegal: () => Promise<object|null>,                                  // base Légifrance (chargée à la demande)
 *   askServer: (q: {question: string, driving: boolean}) => Promise<{source: string, reply: string, action: string}>,
 *   arretes?: (question: string) => string|null,                            // arrêtés des fêtes (arretes-fetes.js)
 *   log?: object,
 * }} deps
 */
export function createNexusBrainLocal({ localEngine, loadLegal, askServer, arretes = () => null, log = console }) {
  return {
    /**
     * @param {string} question
     * @param {{driving?: boolean, document?: boolean}} [opts] document : lecture d'un document (pas une
     *   question du pilote) ; jamais d'urgence ni de commande déduite, réservé au serveur.
     * @returns {Promise<{reply: string, action: string, parameter?: string, source: string}>}
     */
    async ask(question, { driving = false, document = false } = {}) {
      const text = String(question || "").trim();
      if (document) return { reply: REPLY_LATER, action: "NONE", source: "indisponible" };

      // 1. Urgence : jamais Mistral
      if (isEmergency(text)) return emergencyReply(text);

      // Arrêtés des fêtes : avant les commandes, sinon « où acheter de l'essence en bidon » ouvre les stations
      const arrete = arretes(text);
      if (arrete) return { reply: arrete, action: "CHAT", source: "arrete" };

      // 2. Commandes et réponses intégrées de Nexus Atlas
      if (localEngine && typeof localEngine.processQuery === "function") {
        let local = null;
        try {
          local = localEngine.processQuery(text);
        } catch (e) {
          log.warn("[Nexus] Réponse intégrée impossible :", e && e.message);
        }
        // « police » seul n'est pas une urgence : le contrôle ci-dessus fait foi
        if (local && local.action && local.action !== "UNKNOWN" && local.action !== "EMERGENCY_CALL") {
          // Le chat affiche le formulaire (garage-appointment.js) : il doit rester ouvert
          if (local.action === "GARAGE_APPOINTMENT") return { reply: local.reply, action: local.action, source: "nexus" };
          if (!INFO_ACTIONS.has(local.action) && typeof localEngine.executeAction === "function") {
            localEngine.executeAction(local);
            return { reply: local.reply, action: "NONE", source: "nexus", executed: true };
          }
          return { reply: local.reply, action: "CHAT", source: "nexus" };
        }
      }

      // 3. Loi : base Légifrance
      let legalDb = null;
      try {
        legalDb = await loadLegal();
      } catch {
        legalDb = null;
      }
      const law = legalAnswer(text, legalDb);
      if (law) return { reply: law, action: "CHAT", source: "loi" };

      // 4. Serveur du VPS (réponses apprises, puis Mistral)
      try {
        const out = await askServer({ question: text, driving });
        if (out && typeof out.reply === "string" && out.reply) {
          return { reply: out.reply, action: out.action || "CHAT", source: out.source || "serveur" };
        }
      } catch (e) {
        log.warn("[Nexus] Serveur indisponible :", e && e.message);
      }
      return { reply: REPLY_LATER, action: "CHAT", source: "indisponible" };
    },
  };
}
