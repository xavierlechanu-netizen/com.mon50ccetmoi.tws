/**
 * @jest-environment node
 *
 * L'import du carnet n'ajoute que les questions absentes : une réponse validée dans admin-nexus ne repasse
 * jamais en brouillon, une réponse corrigée garde son texte (vu le 15/12/2026 : l'ancien import aurait
 * dévalidé les 12 réponses d'entretien).
 */
const { importFaq } = require("../sovereign-core/scripts/import-nexus-faq");
const { createMemoryStore } = require("../sovereign-core/server/store-memory");
const { normalizeQuestion } = require("../sovereign-core/server/nexus-brain");

const faq = [
  { q: "Quand faire la vidange ?", a: "Texte du fichier.", statut: "a_verifier", note: "garage partenaire" },
  { q: "Combien coûte la vignette Crit'Air ?", a: "3,11 € plus les frais d'envoi.", statut: "valide" },
];

test("garde la réponse validée et corrigée, ajoute seulement la nouvelle", async () => {
  const store = createMemoryStore();
  const { id } = await store.recordNexusAnswer({ questionNorm: normalizeQuestion(faq[0].q), question: faq[0].q, answer: "x" });
  await store.updateNexusEntry(id, { status: "valide", answer: "Texte corrigé par Xavier.", reviewedBy: "xavier" });

  const simu = await importFaq(store, faq);
  expect(simu).toEqual({ nouvelles: ["Combien coûte la vignette Crit'Air ?"], dejaEnBase: 1 });
  expect(await store.listNexusNotebook()).toHaveLength(1); // la simulation n'écrit rien

  await importFaq(store, faq, { apply: true, reviewer: "essai" });
  const carnet = await store.listNexusNotebook();
  const vidange = carnet.find((e) => e.id === id);
  expect(vidange).toMatchObject({ status: "valide", answer: "Texte corrigé par Xavier.", timesAsked: 1 });
  expect(carnet.find((e) => e.id !== id)).toMatchObject({ status: "valide", answer: "3,11 € plus les frais d'envoi.", reviewedBy: "essai" });

  expect((await importFaq(store, faq, { apply: true })).nouvelles).toEqual([]); // relancer n'ajoute rien
});
