// Outils partagés par les tests navigateur (*.e2e.js).

// Image PNG de 1 × 1 pixel
const TUILE = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");

/**
 * Tuiles du Plan IGN servies sur place : le vrai serveur peut mettre plusieurs secondes par tuile
 * (essai du 14/12/2026 : 2 à 9 s, une 503), et une tuile qui traîne empêche la page de finir de charger.
 * Route du contexte : elle attrape aussi les tuiles demandées par le service worker.
 */
export async function fakeIgnTiles(context) {
  await context.route("https://data.geopf.fr/wmts**", (r) =>
    r.fulfill({ status: 200, contentType: "image/png", headers: { "Access-Control-Allow-Origin": "*" }, body: TUILE }),
  );
}

/** Ouvre une page en relevant les erreurs JS et les fichiers du site manquants. */
export async function openAndWatch(page, url, { settleMs = 1500 } = {}) {
  await fakeIgnTiles(page.context());
  const pageErrors = [];
  const missing = [];
  page.on("pageerror", (err) => pageErrors.push(String(err.message || err).slice(0, 300)));
  page.on("response", (res) => {
    const u = new URL(res.url());
    if (u.hostname === "localhost" && res.status() >= 400 && !u.pathname.endsWith("favicon.ico")) {
      missing.push(`${res.status()} ${u.pathname}`);
    }
  });
  page.on("dialog", (d) => d.dismiss().catch(() => {})); // alert/confirm : jamais bloquants
  // Scripts bloqués par la CSP stricte (ex. un onclick= oublié) : relevés par la page elle-même
  await page.addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener("securitypolicyviolation", (e) => {
      if (/^script-src/.test(e.effectiveDirective)) {
        window.__cspViolations.push(`${e.effectiveDirective} ${e.blockedURI || "inline"} ${e.sourceFile || ""}:${e.lineNumber || ""}`);
      }
    });
  });
  await page.goto(url, { waitUntil: "load" });
  await page.waitForTimeout(settleMs);
  const cspViolations = await page.evaluate(() => window.__cspViolations || []).catch(() => []);
  return { pageErrors, missing, cspViolations };
}
