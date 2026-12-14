import { db, auth, CONFIG, secureGetItem, secureSetItem } from './config.js';
import { registerAction } from './actionRegistry.js';

﻿/**
 * ⚖️ BASE JURIDIQUE — POCKET LAWYER : droit français seulement (Légifrance).
 * Les fiches des autres pays ont été retirées le 10/12/2026 : personne ne les avait vérifiées.
 * Dernière mise à jour : 14 juillet 2026
 *
 * Structure : window.LegalDatabase[pays][thème]
 * Chaque entrée contient : title, content, source, url
 *
 * Avertissement (AI Act UE 2024/1689) : Ces informations sont fournies
 * à titre indicatif et sont soumises à contrôle humain.
 */

window.LegalDatabase = {
  // ═══════════════════════════════════════════════════════════════
  // 🇫🇷 FRANCE — Source : Légifrance (legifrance.gouv.fr)
  // ═══════════════════════════════════════════════════════════════
  france: {
    _flag: "🇫🇷",
    _name: "France",
    _source: "Légifrance — legifrance.gouv.fr",
    _keywords: ["france", "français", "francais", "légifrance", "legifrance"],

    plaque: {
      keywords: ["immatricul"],
      words: ["plaque"], // mot entier : pas « plaquettes de frein »
      title: "🇫🇷 Plaque d'immatriculation — Art. R317-8 Code de la Route",
      content:
        "Un cyclomoteur peut ne porter qu'une plaque, <strong>fixée en évidence et de manière inamovible à l'arrière</strong>. Elle doit rester dans un état d'entretien permettant sa lecture.<br><strong>Sanction :</strong> ne pas respecter les règles d'entretien, de caractéristiques ou de pose est puni de l'amende prévue pour les contraventions de la <strong>quatrième classe</strong>, même si la plaque tient encore. L'immobilisation du véhicule peut être prescrite.<br>Refixez-la solidement avant de reprendre la route.",
      source: "Légifrance — Art. R317-8, version en vigueur depuis le 16/06/2025",
      url: "legifrance.gouv.fr/codes/article_lc/LEGIARTI000042266062",
    },

    casque: {
      keywords: ["casque","helmet"],
      title: "🇫🇷 Port du casque — Art. R431-1 Code de la route",
      content:
        "Conducteur et passager d'un cyclomoteur doivent porter un <strong>casque de type homologué, attaché</strong>.<br><strong>Sanction :</strong> amende de la <strong>quatrième classe</strong> ; pour le conducteur, <strong>3 points</strong> en moins sur le permis. Le scooter peut être immobilisé.",
      source: "Légifrance — Art. R431-1 du Code de la route",
      url: "legifrance.gouv.fr/codes/article_lc/LEGIARTI000006842331",
    },

    debridage: {
      keywords: ["débrid","debride","kité"], // pas « kit » seul : kit chaîne, kit embrayage
      title: "🇫🇷 Débridage par un professionnel — Art. L317-5 Code de la route",
      content:
        "Pour un <strong>professionnel</strong>, vendre ou proposer un dispositif qui fait dépasser la vitesse, la cylindrée ou la puissance maximale d'un cyclomoteur, ou faire sur le scooter une transformation qui les fait dépasser, est puni de <strong>2 ans de prison et 30 000 € d'amende</strong>. Le dispositif est saisi ; le scooter sur lequel il est posé peut l'être aussi.<br>Pour le pilote qui roule avec un scooter débridé, je n'ai pas encore le texte exact : cherchez-le sur Légifrance.",
      source: "Légifrance — Art. L317-5 du Code de la route",
      url: "legifrance.gouv.fr/codes/article_lc/LEGIARTI000039784399",
    },

    stupefiants: {
      keywords: ["stup","drogue","cannabis","thc"], // pas « positif » (fil positif) ni « fumé » (fumée du pot)
      words: ["fumé"],
      title: "🇫🇷 Conduite après usage de stupéfiants (délit) — Art. L235-1",
      content:
        "Conduire alors qu'une analyse de sang ou de salive montre l'usage de stupéfiants est puni de <strong>3 ans de prison et 9 000 € d'amende</strong>. Avec en plus un taux d'alcool interdit : <strong>5 ans et 15 000 €</strong>. Le permis peut être suspendu jusqu'à 5 ans.",
      source: "Légifrance — Art. L235-1 du Code de la route, en vigueur depuis le 20/08/2026",
      url: "legifrance.gouv.fr/codes/article_lc/LEGIARTI000054724851",
    },

    alcool: {
      keywords: ["alcool","boire","ivre","alcoolémie"],
      title: "🇫🇷 Alcool au guidon — Art. R234-1 et L234-1",
      content:
        "À partir de <strong>0,20 g/L</strong> de sang (0,10 mg/L d'air expiré) pour un permis probatoire ou en apprentissage, et de <strong>0,50 g/L</strong> (0,25 mg/L) pour les autres conducteurs : amende de la quatrième classe, immobilisation possible (R234-1).<br>À partir de <strong>0,80 g/L</strong> (0,40 mg/L) : délit, <strong>3 ans de prison et 9 000 € d'amende</strong>, et la moitié des points du permis en moins (L234-1).",
      source: "Légifrance — Art. R234-1 et L234-1 du Code de la route (L234-1 en vigueur depuis le 20/08/2026)",
      url: "legifrance.gouv.fr/codes/article_lc/LEGIARTI000054724895",
    },

    assurance: {
      keywords: ["assurance","assuré"],
      title: "🇫🇷 Défaut d'assurance (délit) — Art. L324-2",
      content:
        "Faire rouler un véhicule à moteur sans assurance de responsabilité civile, <strong>même par négligence</strong>, est puni de <strong>3 750 € d'amende</strong>, avec des peines complémentaires possibles.",
      source: "Légifrance — Art. L324-2 du Code de la route, en vigueur depuis le 20/08/2026",
      url: "legifrance.gouv.fr",
    },

    fuite: {
      keywords: ["délit de fuite","delit de fuite","obtempérer","obtemperer"], // pas « fuite » seule : fuite d'huile
      title: "🇫🇷 Refus d'obtempérer et délit de fuite — Art. L233-1 et L231-1",
      content:
        "Ne pas s'arrêter quand un agent en uniforme l'ordonne : <strong>2 ans de prison et 15 000 € d'amende</strong>, et le permis peut être suspendu jusqu'à 3 ans (L233-1).<br>Ne pas s'arrêter après avoir causé un accident (délit de fuite) : <strong>3 ans de prison et 75 000 € d'amende</strong> (article 434-10 du Code pénal, repris par L231-1).",
      source: "Légifrance — Art. L233-1 et L231-1 du Code de la route",
      url: "legifrance.gouv.fr/codes/article_lc/LEGIARTI000054724469",
    },

    stationnement: {
      keywords: ["stationn","garé","parking","trottoir","fourrière"],
      title: "🇫🇷 Stationnement d'un cyclomoteur — Art. R417-10 et R417-11",
      content:
        "<strong>Sur un trottoir</strong>, un cyclomoteur est en stationnement gênant : amende de la <strong>deuxième classe</strong> (R417-10).<br><strong>Sur un passage piéton, une piste ou bande cyclable</strong>, ou à moins de 5 m avant un passage piéton (hors emplacements marqués) : stationnement très gênant, amende de la <strong>quatrième classe</strong> (R417-11).<br>Dans les deux cas, la fourrière est possible si le conducteur est absent ou refuse de déplacer le véhicule.",
      source: "Légifrance — Art. R417-10 et R417-11 du Code de la route",
      url: "legifrance.gouv.fr/codes/article_lc/LEGIARTI000047794500",
    },

    vice_cache: {
      keywords: ["vice","arnaque","occasion"], // pas « cache » (cache de la bougie) ni « panne »
      title: "🇫🇷 Vices cachés — Art. 1641 et 1648 Code civil",
      content:
        "Le vendeur doit sa garantie pour les défauts cachés qui rendent la chose impropre à son usage, ou qui le diminuent au point que l'acheteur ne l'aurait pas achetée, ou l'aurait payée moins cher (art. 1641).<br>L'acheteur doit agir dans les <strong>2 ans</strong> après la découverte du vice (art. 1648).",
      source: "Légifrance — Art. 1641 et 1648 du Code civil",
      url: "legifrance.gouv.fr/codes/article_lc/LEGIARTI000020466328",
    },
  },
};

/**
 * 🔍 Moteur de recherche dans la base juridique
 * Utilisé par PocketLawyer.processChatQuery()
 */
window.LegalDatabase.search = function (query) {
  const t = query.toLowerCase();
  const results = [];
  // Début de mot obligatoire : « ue » ne doit pas matcher « quelle », ni « route » une loi étrangère
  const hasTerm = (term) => new RegExp(
    "(^|[^\\p{L}\\p{N}])" + String(term).toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "u").test(t);
  const hasWord = (term) => new RegExp(
    "(^|[^\\p{L}\\p{N}])" + String(term).toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "($|[^\\p{L}\\p{N}])", "u").test(t);

  // 1. Pays nommés dans la question ; sinon le droit français
  let targetCountries = [];
  for (const [countryKey, country] of Object.entries(this)) {
    if (typeof country !== "object" || countryKey === "search") continue;
    if (country._keywords && country._keywords.some(hasWord)) targetCountries.push(countryKey);
  }
  if (targetCountries.length === 0) {
    targetCountries = ["france"];
  }

  // 2. Chercher par mots-clés dans les pays ciblés
  for (const countryKey of targetCountries) {
    const country = this[countryKey];
    if (!country || typeof country !== "object") continue;

    for (const [topicKey, topic] of Object.entries(country)) {
      if (
        topicKey.startsWith("_") ||
        typeof topic !== "object" ||
        !topic.keywords
      )
        continue;
      // keywords : début de mot (« débrid » → débridé, débridage) ; words : mot entier, pluriel en s accepté
      if (topic.keywords.some(hasTerm) || (topic.words || []).some((w) => hasWord(w) || hasWord(`${w}s`))) {
        results.push({
          country: country._name,
          flag: country._flag,
          ...topic,
        });
      }
    }
  }

  return results;
};
