/**
 * Arrêtés préfectoraux des fêtes 2026-2027 : essence en bidon et pétards, par département.
 * Chaque ligne a été lue dans sa source (arrêté, page du préfet, mairie ou presse) le 27/12/2026.
 * Un département absent n'est PAS un département où c'est permis : Nexus le dit.
 *
 * Aucun import : testé directement (tests/nexus-arretes.test.js). Branchement : nexus-atlas-gemini.js.
 * shortcut: dates des fêtes 2026-2027 seulement, fichier à refaire ou à supprimer après le 04/01/2027.
 */
const FIN = new Date("2027-01-04T12:00:00+01:00");

export const DEPARTEMENTS = Object.fromEntries(
  ("01 Ain;02 Aisne;03 Allier;04 Alpes-de-Haute-Provence;05 Hautes-Alpes;06 Alpes-Maritimes;07 Ardèche;08 Ardennes;09 Ariège;10 Aube;" +
  "11 Aude;12 Aveyron;13 Bouches-du-Rhône;14 Calvados;15 Cantal;16 Charente;17 Charente-Maritime;18 Cher;19 Corrèze;2A Corse-du-Sud;" +
  "2B Haute-Corse;21 Côte-d'Or;22 Côtes-d'Armor;23 Creuse;24 Dordogne;25 Doubs;26 Drôme;27 Eure;28 Eure-et-Loir;29 Finistère;30 Gard;" +
  "31 Haute-Garonne;32 Gers;33 Gironde;34 Hérault;35 Ille-et-Vilaine;36 Indre;37 Indre-et-Loire;38 Isère;39 Jura;40 Landes;" +
  "41 Loir-et-Cher;42 Loire;43 Haute-Loire;44 Loire-Atlantique;45 Loiret;46 Lot;47 Lot-et-Garonne;48 Lozère;49 Maine-et-Loire;" +
  "50 Manche;51 Marne;52 Haute-Marne;53 Mayenne;54 Meurthe-et-Moselle;55 Meuse;56 Morbihan;57 Moselle;58 Nièvre;59 Nord;60 Oise;" +
  "61 Orne;62 Pas-de-Calais;63 Puy-de-Dôme;64 Pyrénées-Atlantiques;65 Hautes-Pyrénées;66 Pyrénées-Orientales;67 Bas-Rhin;68 Haut-Rhin;" +
  "69 Rhône;70 Haute-Saône;71 Saône-et-Loire;72 Sarthe;73 Savoie;74 Haute-Savoie;75 Paris;76 Seine-Maritime;77 Seine-et-Marne;" +
  "78 Yvelines;79 Deux-Sèvres;80 Somme;81 Tarn;82 Tarn-et-Garonne;83 Var;84 Vaucluse;85 Vendée;86 Vienne;87 Haute-Vienne;88 Vosges;" +
  "89 Yonne;90 Territoire de Belfort;91 Essonne;92 Hauts-de-Seine;93 Seine-Saint-Denis;94 Val-de-Marne;95 Val-d'Oise;971 Guadeloupe;" +
  "972 Martinique;973 Guyane;974 La Réunion;976 Mayotte").split(";").map((l) => [l.slice(0, l.indexOf(" ")), l.slice(l.indexOf(" ") + 1)]),
);

const PARIS = { petards: "leur usage est interdit du 24 décembre au 4 janvier inclus", source: "Orange et L'Express, 25/12/2026" };

export const ARRETES = {
  "05": { petards: "vente, cession et transport de certains pétards et artifices interdits jusqu'au 2 janvier inclus", source: "Alpes 1, 26/12/2026" },
  "06": { essence: "détention et transport interdits du 29 décembre au 2 janvier inclus, sauf exceptions pour des professionnels",
    petards: "interdits sur la voie publique du 29 décembre au 2 janvier inclus", source: "Nice Mag, 24/12/2026" },
  "08": { essence: "achat, vente à emporter et transport interdits jusqu'au 4 janvier à 8 h",
    petards: "achat et vente des catégories F2 et F3 interdits jusqu'au 4 janvier à 8 h, usage interdit sur la voie publique", source: "Ardennes Actus, 14/12/2026" },
  "09": { zone: "à Foix, Pamiers, Saint-Girons, Lavelanet et Tarascon-sur-Ariège", essence: "l'usage est encadré jusqu'au 2 janvier, je n'ai pas le détail",
    petards: "catégories F2 et F3 interdites jusqu'au 2 janvier à 8 h, sauf motif professionnel", source: "presse, 24/12/2026" },
  10: { essence: "vente interdite jusqu'au 2 janvier à 8 h, sauf nécessité justifiée",
    petards: "usage interdit sur l'espace public jusqu'au 2 janvier à 8 h", source: "page Facebook du préfet de l'Aube" },
  15: { zone: "à Aurillac, Arpajon-sur-Cère, Saint-Flour et Mauriac", essence: "vente, détention et transport sans motif légitime interdits du 30 décembre au 1er janvier inclus",
    petards: "vente, transport et usage interdits jusqu'au 2 janvier inclus", source: "page Facebook du préfet du Cantal, 22/12/2026" },
  17: { zone: "à La Rochelle, Rochefort et Saintes", essence: "détention et transport sur la voie publique interdits jusqu'au 1er janvier à 12 h",
    petards: "interdits sur la voie publique jusqu'au 1er janvier à 12 h", source: "page Facebook du préfet de la Charente-Maritime" },
  22: { petards: "vente et usage interdits jusqu'au 2 janvier à 8 h, détention interdite dans les transports en commun", source: "Ouest-France, 18/12/2026" },
  26: { essence: "transport interdit jusqu'au 4 janvier", petards: "achat, vente, transport et usage de certains artifices interdits jusqu'au 4 janvier",
    source: "page Facebook de la préfète de la Drôme, 24/12/2026" },
  27: { essence: "vente et transport réglementés du 31 décembre au 3 janvier inclus", petards: "vente, transport et usage réglementés du 31 décembre au 3 janvier inclus",
    source: "commune de Caumont" },
  30: { essence: "vente au détail réglementée du 31 décembre à 10 h au 1er janvier à 18 h",
    petards: "détention et usage interdits du 31 décembre à 10 h au 1er janvier à 18 h, même sur le domaine privé", source: "page Facebook de la préfète du Gard, 24/12/2026" },
  31: { essence: "achat, vente et transport interdits du 29 décembre à 6 h au 2 janvier à 6 h", petards: "interdits jusqu'au 3 janvier à 6 h",
    source: "page Facebook du préfet de la Haute-Garonne, 24/12/2026" },
  32: { essence: "vente, détention et transport interdits du 31 décembre à 8 h au 4 janvier à 8 h, sauf usage privé légitime justifié",
    petards: "catégories F2 et F3 interdites du 31 décembre à 8 h au 4 janvier à 8 h", source: "Le Journal du Gers, 25/12/2026" },
  35: { petards: "achat, vente et cession interdits aux particuliers jusqu'au 4 janvier inclus. À Rennes, l'usage est interdit aussi", source: "Unidivers, 24/12/2026" },
  39: { essence: "achat et vente à emporter interdits du 31 décembre à 8 h au 2 janvier à 8 h",
    petards: "vente, usage et transport réglementés jusqu'au 4 janvier à 8 h", source: "page Facebook du préfet du Jura, arrêtés des 17 et 23/12/2026" },
  40: { essence: "transport interdit du 31 décembre à 12 h au 2 janvier à 6 h", petards: "transport et usage interdits du 31 décembre à 6 h au 4 janvier à 6 h",
    source: "commune d'Arengosse" },
  43: { essence: "vente à emporter interdite jusqu'au 2 janvier inclus, sauf professionnels habilités",
    petards: "catégories F2 et F3 interdites sur la voie publique jusqu'au 2 janvier inclus", source: "arrêté préfectoral n° 2026-389" },
  44: { zone: "dans Nantes Métropole et Saint-Nazaire Agglomération", essence: "achat, vente et transport sans motif légitime interdits jusqu'au 2 janvier à 9 h",
    petards: "interdits jusqu'au 2 janvier à 9 h", source: "Infos Média Nantes, 24/12/2026" },
  47: { essence: "achat, vente et transport interdits du 31 décembre à 19 h au 2 janvier à 6 h",
    petards: "interdits sur la voie publique du 31 décembre à 19 h au 2 janvier à 6 h", source: "presse, 22/12/2026" },
  49: { essence: "achat, vente et transport sans motif légitime interdits du 31 décembre à 8 h au 3 janvier à 8 h",
    petards: "transport et usage interdits du 31 décembre à 8 h au 3 janvier à 8 h", source: "Le Kiosque, 24/12/2026" },
  53: { essence: "achat et vente interdits jusqu'au 2 janvier à 8 h, sauf nécessité justifiée",
    petards: "catégories F2 et F3 interdites sur la voie publique jusqu'au 2 janvier à minuit à Laval, Saint-Berthevin, Changé, Bonchamp-lès-Laval, L'Huisserie, Mayenne, Château-Gontier-sur-Mayenne et Évron",
    source: "arrêtés préfectoraux n° 2026-496 et 2026-497" },
  57: { essence: "transport interdit du 31 décembre à 22 h au 1er janvier à 2 h, sauf exceptions prévues par l'arrêté",
    petards: "achat et vente des catégories F2 et F3 interdits jusqu'au 3 janvier à minuit, usage interdit sur la voie publique", source: "villes de Boulay-Moselle et de Woustviller" },
  59: { essence: "achat et transport par des particuliers interdits du 30 décembre à 12 h au 2 janvier à 8 h, sauf nécessité justifiée",
    petards: "usage interdit sur l'espace public du 30 décembre à 12 h au 2 janvier à 8 h", source: "arrêté préfectoral du 23/12/2026" },
  61: { essence: "achat, vente et transport interdits du 30 décembre à 6 h au 1er janvier à 6 h",
    petards: "usage et transport interdits sur la voie publique, date de fin à vérifier auprès de la préfecture", source: "page Facebook du préfet de l'Orne" },
  62: { essence: "achat et transport par des particuliers interdits du 30 décembre à 12 h au 4 janvier à 8 h, sauf nécessité justifiée",
    petards: "vente des catégories F2 et F3 et usage sur l'espace public interdits du 30 décembre à 12 h au 4 janvier à 8 h", source: "France 3, 21/12/2026" },
  66: { essence: "achat, vente et transport interdits du 31 décembre à 8 h au 2 janvier à 8 h",
    petards: "catégories F2 et F3 interdites du 31 décembre à 8 h au 2 janvier à 8 h", source: "Ouillade, 23/12/2026" },
  67: { essence: "achat, vente à emporter et transport interdits jusqu'au 4 janvier",
    petards: "achat et vente des catégories F2 et F3 interdits jusqu'au 4 janvier à 8 h, usage interdit sur la voie publique", source: "Rue89 Strasbourg, 26/12/2026" },
  68: { essence: "achat et vente interdits du 30 décembre à 8 h au 4 janvier à 8 h, sauf nécessité justifiée",
    petards: "interdits jusqu'au 4 janvier à 8 h", source: "arrêté préfectoral n° BSI-2026-352-02 et ville de Guebwiller" },
  72: { essence: "achat et transport restreints du 28 décembre à 18 h au 3 janvier à 18 h, dans plusieurs communes",
    petards: "restreints du 28 décembre à 18 h au 3 janvier à 18 h, dans les agglomérations du Mans et de Sablé-sur-Sarthe", source: "Ouest-France et Orange, 25/12/2026" },
  75: PARIS, 92: PARIS, 93: PARIS, 94: PARIS,
  76: { essence: "achat interdit aux particuliers jusqu'au 4 janvier inclus, sauf besoin impérieux justifié",
    petards: "achat, vente, transport et usage sur la voie publique interdits jusqu'au 4 janvier inclus, sauf catégorie F1", source: "Infonormandie, 24/12/2026" },
  80: { essence: "vente, achat et distribution interdits jusqu'au 4 janvier", petards: "vente, transport et usage interdits jusqu'au 4 janvier",
    source: "ICI Picardie, 22/12/2026, et presse, 23/12/2026" },
  85: { essence: "transport interdit jusqu'au 2 janvier", petards: "catégories F2 et F3 interdites jusqu'au 2 janvier", source: "page Facebook du préfet de la Vendée" },
  90: { petards: "vente, transport et usage réglementés jusqu'au 4 janvier à 12 h", source: "Politique Matin, 14/12/2026" },
  971: { petards: "vente et usage interdits jusqu'au 4 janvier", source: "Guadeloupe La 1ère, 16/12/2026" },
  973: { petards: "vente interdite, usage et transport interdits sur la voie publique, jusqu'au 14 février 2027 inclus", source: "Guyane La 1ère, 14/12/2026" },
};

const simple = (texte) => String(texte || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

// Le nom le plus long d'abord : « Haute-Loire » avant « Loire », « Eure-et-Loir » avant « Eure »
const NOMS = Object.entries(DEPARTEMENTS).map(([code, nom]) => [code, simple(nom).replace(/^la /, "")]).sort((a, b) => b[1].length - a[1].length);

function departementDe(q) {
  for (const [code, nom] of NOMS) {
    // « cher », « lot » et « nord » sont aussi des mots courants : il faut « le Cher », « du Lot »
    const article = /^(cher|lot|nord)$/.test(nom) ? "(?:le|du) " : "";
    // Aurec-sur-Loire, Pays de la Loire, Val de Loire, « à Vienne » (Isère) : pas le département, on le demande
    const m = q.match(new RegExp(`\\b(sur |val de |pays de la |a (?=vienne))?${article}${nom}\\b`));
    if (m) return m[1] ? null : code;
  }
  // « dans le 43 », « département 43 » ; jamais « le 31 décembre »
  const numero = q.match(/\b(?:dans le|departement(?: du)?) (\d{2,3}|2[ab])\b(?! (?:decembre|janvier))/);
  return numero && DEPARTEMENTS[numero[1].toUpperCase()] ? numero[1].toUpperCase() : null;
}

/** Réponse sur les arrêtés des fêtes, ou null si la question n'en parle pas. */
export function reponseArretes(question, maintenant = new Date()) {
  if (maintenant >= FIN) return null;
  const q = simple(question);
  const essence = /\b(essence|carburants?|gazole|sans plomb|sp ?9[58])\b/.test(q) && /\b(bidons?|jerr[iy]cane?s?|recipients?|bouteilles?|a emporter)\b/.test(q) &&
    !/\b(melange|huile|dosage)\b/.test(q);
  const petards = /\b(petards?|artifices?|mortiers?)\b/.test(q);
  if (!essence && !petards) return null;

  const code = departementDe(q);
  if (!code) return "Les règles changent d'un département à l'autre pendant les fêtes. Reposez la question avec votre département, par exemple : essence en bidon en Haute-Loire.";
  const nom = `${DEPARTEMENTS[code]} (${code})`;
  const a = ARRETES[code] || {};
  const trouve = [essence && a.essence && `Essence en bidon : ${a.essence}.`, petards && a.petards && `Pétards et feux d'artifice : ${a.petards}.`].filter(Boolean);
  if (trouve.length === 0) {
    return `${nom} : je n'ai pas d'arrêté vérifié sur ce sujet. Cela ne veut pas dire que c'est autorisé. Vérifiez sur le site de la préfecture.`;
  }
  return `${nom}${a.zone ? `, ${a.zone}` : ""}. ${trouve.join(" ")} Source : ${a.source}. Un arrêté peut changer : vérifiez sur le site de la préfecture.`;
}
