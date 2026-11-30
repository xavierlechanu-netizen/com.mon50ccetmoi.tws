/**
 * Rapport de maintenance hebdomadaire (protocole : docs/nexus-atlas-maintenance/PROTOCOLE.md).
 * Calculé depuis l'historique git, sans IA et sans réseau.
 *   node scripts/rapport-maintenance.js            -> écrit docs/rapports-maintenance/AAAA-MM-JJ.md
 *   node scripts/rapport-maintenance.js --stdout   -> affiche sans écrire
 */
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const SEUIL_POINT_CHAUD = 3; // corrections d'un même fichier en 90 jours
const SEUIL_DOMAINE = 2; // corrections d'un même domaine en 90 jours
const MAX_POINTS_CHAUDS = 10;
// Fichiers touchés par toute correction sans en être la cause : sw.js (CACHE_NAME, règle de CLAUDE.md),
// compilé, tests, docs, dépendances.
const BRUIT = /(^dist\/|^tests\/|^e2e\/|^docs\/|\.md$|(^|\/)sw\.js$|package(-lock)?\.json$)/;

// Sortie de : git log --pretty=format:@@%h|%ad|%s --date=short --name-only
function lireCommits(texte) {
  return texte.split("@@").filter((b) => b.trim()).map((bloc) => {
    const [tete, ...fichiers] = bloc.split("\n");
    const [hash, date, ...sujet] = tete.split("|");
    const message = sujet.join("|");
    const m = /^fix(?:\(([^)]+)\))?!?:/i.exec(message);
    return { hash, date, message, fix: !!m, domaine: m && m[1] ? m[1].toLowerCase() : null,
      fichiers: fichiers.map((f) => f.trim()).filter(Boolean) };
  });
}

function compter(liste) {
  const n = new Map();
  for (const x of liste) n.set(x, (n.get(x) || 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

function analyser(commits90, depuis7) {
  const fixes = commits90.filter((c) => c.fix);
  return {
    semaine: commits90.filter((c) => c.date >= depuis7),
    pointsChauds: compter(fixes.flatMap((c) => c.fichiers).filter((f) => !BRUIT.test(f)))
      .filter(([, n]) => n >= SEUIL_POINT_CHAUD).slice(0, MAX_POINTS_CHAUDS),
    domaines: compter(fixes.map((c) => c.domaine).filter(Boolean)).filter(([, n]) => n >= SEUIL_DOMAINE),
  };
}

function enMarkdown(r, jour) {
  const fixes = r.semaine.filter((c) => c.fix);
  const l = [`# Rapport de maintenance du ${jour}`, "",
    `Calculé depuis git (7 et 90 derniers jours). Protocole : docs/nexus-atlas-maintenance/PROTOCOLE.md`, "",
    `## La semaine : ${r.semaine.length} changement(s), dont ${fixes.length} correction(s)`, ""];
  l.push(...(fixes.length ? fixes.map((c) => `- ${c.date} \`${c.hash}\` ${c.message}`) : ["- Aucune correction."]), "");
  l.push(`## Points chauds (fichier corrigé ${SEUIL_POINT_CHAUD} fois ou plus en 90 jours)`, "");
  l.push(...(r.pointsChauds.length ? r.pointsChauds.map(([f, n]) => `- \`${f}\` : ${n} corrections`) : ["- Aucun."]), "");
  l.push(`## Domaines fragiles (${SEUIL_DOMAINE} corrections ou plus en 90 jours)`, "");
  l.push(...(r.domaines.length ? r.domaines.map(([d, n]) => `- ${d} : ${n} corrections`) : ["- Aucun."]), "");
  l.push("## Analyse (à remplir par Nexus Atlas, voir protocole §3)", "",
    "- Cause probable de chaque point chaud :", "- Résultat de `npm test` (copié tel quel) :",
    "- Résultat de `npm run lint` (copié tel quel) :", "- Non vérifié :", "");
  return l.join("\n");
}

if (require.main === module) {
  const racine = path.join(__dirname, "..");
  const git = (args) => execFileSync("git", args, { cwd: racine, encoding: "utf8" });
  const jour = new Date().toISOString().slice(0, 10);
  const depuis7 = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);
  const commits = lireCommits(git(["log", "--since=90.days", "--no-merges",
    "--pretty=format:@@%h|%ad|%s", "--date=short", "--name-only"]));
  const md = enMarkdown(analyser(commits, depuis7), jour);
  if (process.argv.includes("--stdout")) { process.stdout.write(md); } else {
    const dossier = path.join(racine, "docs/rapports-maintenance");
    fs.mkdirSync(dossier, { recursive: true });
    fs.writeFileSync(path.join(dossier, `${jour}.md`), md);
    console.log(`Rapport écrit : docs/rapports-maintenance/${jour}.md`);
  }
}

module.exports = { lireCommits, analyser, enMarkdown };
