const fs = require("fs");

const src = fs.readFileSync(require.resolve("../src/js/sos-alert.js"), "utf8");
const part = src.slice(src.indexOf("const FALL_G"), src.indexOf("/** Lien de carte")).replace(/^export /gm, "");
// eslint-disable-next-line no-new-func
const { impactVerdict } = new Function(`${part}\nreturn { impactVerdict };`)();

test("essai de choc : trop faible, accepté, ou ignoré à l'arrêt", () => {
  const now = Date.now();
  expect(impactVerdict(3, {})).toContain("Trop faible");
  expect(impactVerdict(6, {})).toContain("serait partie");
  expect(impactVerdict(6, { lastGpsFixAt: now, lastRidingAt: now - 60000 })).toContain("Ignoré");
});
