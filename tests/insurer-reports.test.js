/**
 * @jest-environment node
 *
 * Portail assureur (assureur.html) et rapports de sinistre : src/js/insurer-reports.js.
 * Le 8/11/2026, le portail était une simulation (faux dossier chiffré, « paiement » validé au bout
 * de 2 s, clé de démo dans le code) et ses boutons appelaient des fonctions inexistantes.
 * Ces tests empêchent le retour de ces défauts. Depuis le 11/12/2026, la vente des rapports étant fermée,
 * la page n'affiche plus ni offre ni prix ni bouton de paiement.
 */
const fs = require("fs");
const path = require("path");
const { isValidCaseId } = require("../functions/api/payments-catalog");

const SRC = path.resolve(__dirname, "../src");
const read = (f) => fs.readFileSync(path.join(SRC, f), "utf8");

// Module ESM (navigateur) : on retire les "export" pour l'évaluer ici
const R = new Function(
  `${read("js/insurer-reports.js").replace(/^export (const|function) /gm, "$1 ")}
   return { normalizeCaseCode };`,
)();

describe("Code de dossier", () => {
  test("forme canonique acceptée par le serveur", () => {
    const code = R.normalizeCaseCode("  litige-ab2c-d3ef-gh4j-k5lm ");
    expect(code).toBe("LITIGE-AB2C-D3EF-GH4J-K5LM");
    expect(isValidCaseId(code)).toBe(true);
  });

  test("espaces du code dicté retirés", () => {
    expect(R.normalizeCaseCode("LITIGE-AB2C - D3EF")).toBe("LITIGE-AB2C-D3EF");
  });

  test.each(["", "AB2C-D3EF", "LITIGE-", "LITIGE-AB", "LITIGE-AB2C/D3EF", "LITIGE-<script>", null, 42])(
    "refusé : %p",
    (input) => {
      expect(R.normalizeCaseCode(input)).toBeNull();
    },
  );
});

describe("Page assureur.html : aucun bouton mort, aucune simulation", () => {
  const html = read("assureur.html");
  const js = read("js/assureur.js");

  test("chaque action de la page est enregistrée par assureur.js", () => {
    const actions = [...html.matchAll(/data-(?:enter-)?action="([\w.]+)\(/g)].map((m) => m[1]);
    expect(actions.length).toBeGreaterThan(3);
    for (const name of actions) {
      if (name === "window.print") continue; // fonction du navigateur autorisée
      expect(js).toMatch(new RegExp(`registerAction\\("${name}"`));
    }
  });

  test("aucun déblocage simulé ni clé de démonstration", () => {
    const all = html + js;
    expect(all).not.toMatch(/MASTER-KEY|Accès Déverrouillé|ciphertext|Faux ciphertext/i);
    expect(all).not.toMatch(/Math\.random/);
  });

  test("le dossier n'est lu que par le serveur, plus par Firestore", () => {
    expect(js).toMatch(/authFetch\("getLitigationCase"/);
    expect(js).not.toMatch(/collection\(|httpsCallable/);
  });

  test("vente fermée : ni prix, ni bouton de paiement, ni module Revolut", () => {
    expect(html).not.toMatch(/\d+,\d{2}\s*€|Payer|revolut/i);
    expect(js).not.toMatch(/createRevolutOrder|RevolutCheckout/);
  });

  test("le dossier est affiché en texte brut (pas d'innerHTML)", () => {
    expect(js).not.toMatch(/innerHTML/);
  });
});
