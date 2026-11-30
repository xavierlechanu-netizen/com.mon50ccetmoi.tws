/**
 * Vérification des clés SMS d'OVHcloud (sovereign-core/scripts/verifier-cles-sms.js).
 *
 * Le 30/11/2026, OVHcloud refusait toutes nos requêtes (« Invalid signature ») alors que
 * check.sh annonçait « SMS d'urgence configurés » : l'alerte SOS ne prévenait personne.
 * Ces tests gardent le vrai contrôle en place.
 */
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const SCRIPT = path.join(ROOT, "sovereign-core/scripts/verifier-cles-sms.js");

function lancer(env) {
    try {
        const out = execFileSync(process.execPath, [SCRIPT], {
            env: { PATH: process.env.PATH, ...env },
            encoding: "utf8",
            timeout: 20000,
        });
        return { code: 0, out: out.trim() };
    } catch (e) {
        return { code: e.status, out: String(e.stdout || "").trim() };
    }
}

test("sans clés : dit « non configuré » (code 2), et ne contacte personne", () => {
    const r = lancer({});
    expect(r.out).toBe("NON_CONFIGURE");
    expect(r.code).toBe(2);
});

test("n'affiche jamais les clés", () => {
    const secret = "secret-a-ne-jamais-afficher";
    const r = lancer({
        OVH_SMS_APP_KEY: "cle",
        OVH_SMS_APP_SECRET: secret,
        OVH_SMS_CONSUMER_KEY: "conso",
        OVH_SMS_SERVICE: "sms-test-1",
    });
    expect(r.out).not.toContain(secret);
    expect(r.out).not.toContain("conso");
});

test("check.sh fait vraiment vérifier les clés et met un ❌ si OVHcloud les refuse", () => {
    const check = fs.readFileSync(path.join(ROOT, "sovereign-core/deploy/check.sh"), "utf8");
    expect(check).toMatch(/verifier-cles-sms\.js/);
    expect(check).toMatch(/CLES_REFUSEES\*\)\s*bad /);
    expect(check).toMatch(/CLES_BONNES\*\)\s*ok /);
    // L'ancien contrôle, qui disait « configurés » dès que la variable était remplie
    expect(check).not.toMatch(/ok "SMS d'urgence configurés/);
});
