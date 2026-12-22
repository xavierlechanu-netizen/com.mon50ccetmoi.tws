import { db, auth, CONFIG, secureGetItem, secureSetItem } from './config.js';
import { registerAction } from './actionRegistry.js';
import { weatherIsStale, weatherSentence } from './weather-advice.js';

const FIN_DE_PHRASE = /(?:s['’]il (?:te|vous) pla[iî]t|stp|svp|merci|sans (?:les )?autoroutes?)$/iu;
const CHEZ_SOI = /^(?:(?:la |ma )?maison|(?:mon )?domicile|moi)$/iu;
// Un lieu sans nom ni ville : le chercher tel quel mènerait n'importe où
const LIEU_VAGUE = /^(?:le |la |l['’]|mon |ma |un |une )?(?:garage|garagiste|travail|boulot|bureau|[ée]cole|coll[èe]ge|lyc[ée]e|magasin|station|pompe|droite|gauche|pied)(?:$|\s+(?:demain|aujourd|maintenant|ce|pour|avec|et)(?!\p{L}))/iu;

// Rendez-vous au garage (garage-appointment.js), pas chez le médecin ni au point de départ d'un cortège
const RDV = /(?<!\p{L})(?:rendez[- ]?vous|rdv)(?!\p{L})/iu;
const PRENDRE_RDV = /(?<!\p{L})(?:pren\p{L}*|fix\p{L}*|demand\p{L}*|r[ée]serv\p{L}*|veux|voudrais|besoin|faut|avoir)(?:[- ](?:moi|nous))?\s+(?:d['’])?(?:(?:un|mon|le)\s+)?(?:rendez[- ]?vous|rdv)(?!\p{L})/iu;
const CHANGER_RDV = /(?<!\p{L})(?:annul|d[ée]cal|d[ée]plac|report|chang)\p{L}*\s+(?:(?:un|mon|le|ce)\s+)?(?:rendez[- ]?vous|rdv)/iu;
const RDV_AILLEURS = /(?<!\p{L})(?:j['’]ai (?:d[ée]j[àa] )?(?:pris )?(?:un )?(?:rendez|rdv)|en retard|point de rendez|cort[èe]ge|convoi|balade|m[ée]decin|docteur|dentiste|h[ôo]pital|pr[ée]fecture|mairie|auto[- ]?[ée]cole|(?<!sans )permis|assur|banque|avocat|contr[ôo]les? technique|quand(?! tu)|combien|pourquoi)/iu;

/** Destination dite par le pilote (« aller à Versailles ? » → « Versailles »), ou null. */
function destinationDe(phrase) {
  // « Est-ce que je peux aller à… » demande une permission, pas un itinéraire
  if (/^\s*(?:est-ce qu|puis-je|peut-on|on peut|je peux|ai-je|a-t-on)/iu.test(phrase)) return null;
  const m = phrase.match(/(?<!\p{L})(?:(?:emm[eè]ne[sz]?[- ]moi|m['’]emmener|guide[sz]?[- ]moi|aller)\s+(?:jusqu['’])?(?:vers|[àa]|aux?|chez)|(?:itin[eé]raire|guidage)\s+(?:vers|jusqu['’](?:[àa]|aux?)|pour(?!\s+\p{L}+[ei]r\s)))\s+(.+)/iu);
  if (!m) return null;
  let lieu = m[1];
  for (let i = 0; i < 3; i++) lieu = lieu.replace(/[?!.,\s]+$/u, "").replace(FIN_DE_PHRASE, "");
  return !lieu || /^\d+\s*(?:km|à l['’]heure|$)/iu.test(lieu) ? null : lieu;
}

/* --- Nexus Atlas 4.0 PROPRIETARY NEURAL ENGINE --- */

window.NexusAtlasEngine = {
  context: {
    lastIntent: null,
    userMood: "neutral",
  },

  // Réponses dynamiques pour éviter l'effet "robot"
  responses: {
    ack: [
      "Bien reçu.",
      "Je m'en occupe.",
      "Analyse en cours.",
      "Compris, pilote.",
    ],
    error: [
      "Je n'ai pas compris cette instruction.",
      "Veuillez reformuler, pilote.",
      "Instruction non reconnue par mes protocoles.",
    ],
    jokes: [
      "Que fait un motard quand il a froid ? Il se rapproche du pot d'échappement.",
      "Pourquoi les motards sont-ils toujours heureux ? Parce qu'on ne peut pas pleurer avec un casque intégral.",
      "Quel est le comble pour un mécanicien scooter ? C'est de perdre la boule !",
    ],
  },

  getRandomResponse: function (type) {
    const arr = this.responses[type] || this.responses.ack;
    return arr[Math.floor(Math.random() * arr.length)];
  },

  speak: function (text) {
    if (typeof window.speak === "function") {
      window.speak(text);
    } else if ("speechSynthesis" in window) {
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = "fr-FR";
      utterance.pitch = 0.9; // Voix légèrement plus grave
      utterance.rate = 1.05; // Rythme naturel mais réactif
      window.speechSynthesis.speak(utterance);
    } else {
    }
  },

  // Une vraie question (« quand vidanger… ? ») va aux réponses de Nexus, pas à une commande.
  // La météo, les prix, les stations, le guidage et « mes statistiques » restent des commandes.
  processQuery: function (transcript) {
    const result = this.detectIntent(transcript);
    const q = transcript.toLowerCase().trim();
    const commandeQuestion = /m[ée]t[ée]o|quel temps|pleut-il|pleuvoir|fait-il|prix|moins cher|coûte|station|quels? (est|sont) (mon|mes)/.test(q) &&
      !/^comment (?:connaître|savoir|voir) /.test(q);
    const question = !commandeQuestion &&
      (/^(?:comment|pourquoi|quand|combien|[àa] quoi|quel(?:le)?s?)(?!\p{L})|que faire/u.test(q) || /\p{L}-(?:t-)?(?:ils?|elles?|on|je)(?!\p{L})/u.test(q));
    if (question && !["EMERGENCY_CALL", "NAVIGATE_TO", "GO_HOME", "ASK_DESTINATION", "JOKE", "IDENTITY", "GARAGE_APPOINTMENT", "APPOINTMENT_INFO"].includes(result.action)) {
      return { action: "UNKNOWN", reply: this.getRandomResponse("error") };
    }
    return result;
  },

  detectIntent: function (transcript) {
    // « 2 temps » / « 4 temps » désigne un moteur, pas la météo.
    const t = transcript.toLowerCase().replace(/([24]|deux|quatre)[ -]?temps/g, "$1T");
    const destination = destinationDe(transcript);

    // 1. Détection d'intentions complexes (Intent Parsing)

    // Appel d'Urgence / SOS
    if (
      this.matchAny(t, [
        "urgence",
        "accident grave",
        "secours",
        "samu",
        "pompier",
        "pompiers",
        "aide-moi",
      ])
    ) {
      return {
        action: "EMERGENCY_CALL",
        reply: `Attention. Mode urgence activé. Je prépare l'appel aux services de secours.`,
      };
    }
    // Rendez-vous au garage : Nexus prépare la demande, le pilote l'envoie, le garage confirme
    else if (CHANGER_RDV.test(t)) {
      return { action: "APPOINTMENT_INFO", reply: `Je ne garde aucun rendez-vous. Pour l'annuler ou le changer, appelez le garage.` };
    } else if (RDV.test(t) && !RDV_AILLEURS.test(t) && (PRENDRE_RDV.test(t) || (!destination && /(?<!\p{L})garag/u.test(t)))) {
      if (window.isRiding) return { action: "APPOINTMENT_INFO", reply: `Arrêtez-vous d'abord, puis redemandez-moi votre rendez-vous.` };
      return { action: "GARAGE_APPOINTMENT", reply: `Je prépare la demande, vous l'envoyez, et c'est le garage qui confirme.` };
    }
    // Prix des stations. « Mon scooter sent l'essence » n'en est pas une demande.
    else if (
      this.matchAny(t, ["station", "panne sèche"]) ||
      /^(?:de )?(?:l['’]|d['’])?(?:essence|carburant)$/.test(t.trim()) ||
      (this.matchAny(t, ["essence", "carburant", "plein", "sp95", "sp98"]) &&
        this.matchAny(t, ["moins cher", "prix", "coûte", "compare", "(?<!d['’])où"]))
    ) {
      return {
        action: "COMPARE_GAS_PRICES",
        reply: `Je cherche les prix des stations autour de vous.`,
      };
    }
    // Retour chez soi : l'appli ne garde pas l'adresse du pilote (avant : elle cherchait un lieu nommé « Domicile »)
    else if (
      CHEZ_SOI.test(destination || t.trim()) ||
      /(?<!\p{L})(?:rentr|retour|ram[eè]ne)\p{L}*.*(?:maison|domicile|chez moi)/u.test(t)
    ) {
      return {
        action: "GO_HOME",
        reply: `Je ne connais pas votre adresse. Dites ou écrivez « aller à », suivi de l'adresse et de la ville.`,
      };
    }
    // Navigation
    else if (destination && !LIEU_VAGUE.test(destination)) {
      return {
        action: "NAVIGATE_TO",
        payload: destination,
        reply: `Je cherche un itinéraire sans autoroute vers ${destination}.`,
      };
    } else if (destination || /(?<!\p{L})emm[eè]ne[sz]?[- ]moi/u.test(t)) {
      return {
        action: "ASK_DESTINATION",
        reply: `Où voulez-vous aller ? Dites ou écrivez « aller à », suivi de l'adresse et de la ville.`,
      };
    }
    // Avant les signalements : « radar social » n'est pas un radar
    else if (this.matchAny(t, ["radar social"])) {
      return { action: "SOCIAL_RADAR", reply: `Le Radar Social n'est pas encore disponible.` };
    }
    // Signalements (Dangers / Animaux / Police)
    else if (this.matchAny(t, ["accident", "danger", "obstacle", "travaux"])) {
      return {
        action: "REPORT_HAZARD",
        reply: `Rien n'est encore envoyé : touchez le type de danger dans le menu pour le signaler.`,
      };
    } else if (
      this.matchAny(t, ["animal", "animaux", "biche", "sanglier", "(?<!mon |mes )chien"])
    ) {
      return {
        action: "REPORT_ANIMAL",
        reply: `Soyez prudent. Rien n'est encore envoyé : touchez l'animal dans le menu pour le signaler.`,
      };
    // « contrôle technique » : un rendez-vous au garage ; « police d'assurance » : un contrat
    } else if (
      this.matchAny(t, ["radar", "flics", "contrôle(?!s? technique)", "police(?!s? d['’]assurance)"]) &&
      !/(?<!\p{L})(?:vol|volée?s?|voleurs?|plainte|appel\p{L}*|prévenir)(?!\p{L})/u.test(t)
    ) {
      return {
        action: "REPORT_POLICE",
        reply: `Rien n'est encore envoyé : choisissez dans le menu des signalements.`,
      };
    }
    // Diagnostic : à l'arrêt depuis le 14/11/2026 (CGU, article 4). « Mon moteur cale » va aux réponses de Nexus.
    else if (this.matchAny(t, ["diagnostic"])) {
      return {
        action: "AI_DIAGNOSTIC",
        reply: `Le diagnostic automatique est à l'arrêt pour l'instant. Décrivez-moi la panne avec vos mots, puis faites confirmer par un garagiste.`,
      };
    }
    // Météo : celle de Météo-France déjà reçue par l'appli (fetchWeather), jamais une météo inventée
    else if (
      this.matchAny(t, ["m[ée]t[ée]o", "quel temps(?! pour)", "temps qu'il fait", "pleut-il", "qu'il pleut", "pleuvoir", "de la pluie", "fait-il froid", "fait-il chaud"])
    ) {
      let reply;
      if (!weatherIsStale(window.currentWeather)) reply = `En ce moment, autour de vous : ${weatherSentence(window.currentWeather, new Date().getHours())}`;
      else if (window.currentPosition) reply = `La météo n'est pas disponible pour l'instant. Réessayez un peu plus tard.`;
      else reply = `Il me faut votre position GPS pour connaître la météo. Activez-la, puis redemandez-moi.`;
      return { action: "WEATHER_CHECK", reply };
    }
    // Profil
    else if (
      this.matchAny(t, [
        "mon score",
        "mon profil",
        "mes points",
        "mes statistiques",
      ])
    ) {
      return {
        action: "OPEN_PROFILE",
        reply: `Affichage de vos statistiques et de votre profil de pilote.`,
      };
    }
    // Identité / Blague
    else if (this.matchAny(t, ["blague", "humour", "fais-moi rire"])) {
      return { action: "JOKE", reply: this.getRandomResponse("jokes") };
    } else if (
      this.matchAny(t, [
        "qui es-tu",
        "ton nom",
        "t'appelles",
        "que sais-tu faire",
      ])
    ) {
      return {
        action: "IDENTITY",
        reply: `Je suis Nexus Atlas, l'assistant de mon50ccetmoi, une intelligence artificielle. Je cherche un itinéraire sans autoroute, les prix des stations ou la météo, et je réponds à vos questions sur les 50 cc et les voitures sans permis. En cas d'urgence : bouton SOS ou 112.`,
      };
    // Drogue au volant : plus de réponse écrite ici (peine fausse, et « joint de culasse » ou « test de la
    // batterie » la déclenchaient). La fiche Légifrance de legal-database.js répond (audit du 12/12/2026).
    } else {
      return { action: "UNKNOWN", reply: this.getRandomResponse("error") };
    }
  },

  // Mot entier (« danger » ne doit pas se lire dans « vidanger »), pluriel en s accepté
  matchAny: function (text, keywords) {
    return keywords.some((kw) => new RegExp(`(?<![\\p{L}\\p{N}])${kw}s?(?![\\p{L}\\p{N}])`, "u").test(text));
  },

  executeAction: function (result) {
    if (result.reply && typeof window.showToast === "function") window.showToast(result.reply, "info");

    if (result.reply) {
      this.speak(result.reply);
    }

    switch (result.action) {
      case "EMERGENCY_CALL":
        // Compte à rebours annulable, comme le bouton SOS
        if (typeof window.triggerFallAlert === "function") window.triggerFallAlert(true);
        else alert("⚠️ URGENCE : Appeler le 112");
        break;
      case "COMPARE_GAS_PRICES":
        if (typeof window.CommunityGas === "object") {
          window.CommunityGas.compareAndShow();
        }
        break;
      case "NAVIGATE_TO":
        if (document.getElementById("route-search"))
          document.getElementById("route-search").value = result.payload;
        if (typeof window.searchDestination === "function")
          window.searchDestination();
        break;
      case "REPORT_HAZARD":
      case "REPORT_ANIMAL":
      case "REPORT_POLICE":
        // Le pilote choisit et envoie lui-même : un mot entendu de travers ne doit rien publier
        if (document.getElementById("hazard-options")?.classList.contains("hidden")) window.toggleHazardMenu?.();
        break;
      case "OPEN_PROFILE":
        window.location.href = "profile.html";
        break;
    }
  },
};
