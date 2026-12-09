/** @jest-environment node */
const fs = require("fs");
const path = require("path");

// Module ES sans dépendance, chargé sans transpileur
const src = fs.readFileSync(path.join(__dirname, "../src/js/prospection-store.js"), "utf8");
const m = new Function(
  `${src.replace(/export /g, "")}; return { liste, ajouter, changerStatut, noter, supprimer, aRelancer, versCsv, RELANCE_JOURS };`
)();

const faux = () => {
  const d = {};
  return { getItem: (k) => (k in d ? d[k] : null), setItem: (k, v) => { d[k] = v; } };
};
const jour0 = new Date("2026-12-10T10:00:00Z");

test("ajoute un garage, refuse un nom vide, borne les textes", () => {
  const s = faux();
  expect(() => m.ajouter(s, { garage: "   " })).toThrow(/obligatoire/);
  const l = m.ajouter(s, { garage: "Garage Test", commune: "Firminy", canal: "inconnu", notes: "x".repeat(5000) }, jour0);
  expect(l).toHaveLength(1);
  expect(l[0]).toMatchObject({ garage: "Garage Test", statut: "a_contacter", canal: "e-mail", creeLe: "2026-12-10" });
  expect(l[0].notes).toHaveLength(1000);
});

test("« envoyé » date l'envoi et programme la relance ; refus et « ne plus écrire » l'annulent", () => {
  const s = faux();
  const id = m.ajouter(s, { garage: "A" }, jour0)[0].id;
  let p = m.changerStatut(s, id, "envoye", jour0)[0];
  expect(p.envoyeLe).toBe("2026-12-10");
  expect(p.relanceLe).toBe("2026-12-17");
  expect(m.aRelancer(m.liste(s), new Date("2026-12-16T10:00:00Z"))).toHaveLength(0);
  expect(m.aRelancer(m.liste(s), new Date("2026-12-17T10:00:00Z"))).toHaveLength(1);
  p = m.changerStatut(s, id, "stop", jour0)[0];
  expect(p.relanceLe).toBe("");
  expect(m.aRelancer(m.liste(s), new Date("2027-01-30T10:00:00Z"))).toHaveLength(0);
  expect(() => m.changerStatut(s, id, "n'importe quoi")).toThrow(/inconnu/);
});

test("notes, suppression, et stockage corrompu ignoré", () => {
  const s = faux();
  const id = m.ajouter(s, { garage: "B" }, jour0)[0].id;
  expect(m.noter(s, id, "  rappeler lundi ")[0].notes).toBe("rappeler lundi");
  expect(m.supprimer(s, id)).toHaveLength(0);
  s.setItem("mon50cc-prospection-v1", "{pas du json");
  expect(m.liste(s)).toEqual([]);
});

test("CSV : guillemets doublés et formules neutralisées", () => {
  const s = faux();
  m.ajouter(s, { garage: '=HYPERLINK("http://x")', commune: 'Saint "Étienne"' }, jour0);
  const csv = m.versCsv(m.liste(s));
  expect(csv).toContain(`"'=HYPERLINK(""http://x"")"`);
  expect(csv).toContain('"Saint ""Étienne"""');
  expect(csv.split("\r\n")).toHaveLength(2);
});

test("page admin : noindex, réservée aux administrateurs, aucun envoi au serveur", () => {
  const html = fs.readFileSync(path.join(__dirname, "../src/admin-prospection.html"), "utf8");
  const js = fs.readFileSync(path.join(__dirname, "../src/js/admin-prospection.js"), "utf8");
  expect(html).toMatch(/name="robots" content="noindex, nofollow"/);
  expect(js).toMatch(/checkAuth\(true\)/);
  expect(js).not.toMatch(/fetch\(|XMLHttpRequest|sendBeacon|sovereignRequest|\.innerHTML/);
});
