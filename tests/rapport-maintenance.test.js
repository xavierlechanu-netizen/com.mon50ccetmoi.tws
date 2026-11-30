/**
 * @jest-environment node
 */
const { lireCommits, analyser } = require("../scripts/rapport-maintenance");

const LOG = [
  "@@a1|2026-11-29|fix(sos): clé SMS|vraiment\nsrc/js/sos.js\ncheck.sh\n",
  "@@a5|2026-11-29|fix(gps): x\nsrc/public/sw.js\ndist/app.html\n",
  "@@a6|2026-11-29|fix(gps): y\nsrc/public/sw.js\ndist/app.html\n",
  "@@a7|2026-11-29|fix(gps): z\nsrc/public/sw.js\ndist/app.html\n",
  "@@a2|2026-11-10|fix(SOS): encore\nsrc/js/sos.js\n",
  "@@a3|2026-10-01|fix: sans domaine\nsrc/js/sos.js\n",
  "@@a4|2026-11-28|feat(sos): nouveau\nsrc/js/sos.js\n",
].join("\n");

test("lit les commits, y compris un « | » dans le message", () => {
  const c = lireCommits(LOG);
  expect(c).toHaveLength(7);
  expect(c[0]).toMatchObject({ hash: "a1", message: "fix(sos): clé SMS|vraiment", fix: true, domaine: "sos" });
  expect(c[0].fichiers).toEqual(["src/js/sos.js", "check.sh"]);
  expect(c[6].fix).toBe(false);
});

test("repère points chauds et domaines fragiles, sans feat ni fichiers de bruit (sw.js, dist/)", () => {
  const r = analyser(lireCommits(LOG), "2026-11-23");
  expect(r.pointsChauds).toEqual([["src/js/sos.js", 3]]);
  expect(r.domaines).toEqual([["gps", 3], ["sos", 2]]);
  expect(r.semaine.map((c) => c.hash)).toEqual(["a1", "a5", "a6", "a7", "a4"]);
});
