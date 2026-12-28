// Téléphone (28/12/2026) : « Espace Assureur » passait sur la carte météo, température et rafales illisibles.
import { test, expect } from "@playwright/test";
import { fakeIgnTiles } from "./helpers.js";

test.use({ permissions: ["geolocation"], geolocation: { latitude: 48.8471, longitude: 2.419 }, serviceWorkers: "block" });

for (const width of [320, 375]) test(`carte météo lisible à ${width} px, lien assureur de retour une fois fermée`, async ({ page, context }) => {
  await page.setViewportSize({ width, height: 764 });
  page.on("dialog", (d) => d.dismiss().catch(() => {}));
  await fakeIgnTiles(context);
  await context.route("**/api/v1/meteo/point**", (r) =>
    r.fulfill({ json: { temp: 7, rafales: 38, issues: [] }, headers: { "Access-Control-Allow-Origin": "*" } }),
  );
  await page.addInitScript(() => localStorage.setItem("location_consent_accepted", "true"));
  await page.goto("/app.html", { waitUntil: "load" });

  const carte = page.locator("#weather-assistant-card");
  const lien = page.locator(".insurer-quick-link");
  await expect(carte).toContainText("rafales 38 km/h");
  await expect(lien).toBeHidden();

  // Les bandeaux du bas recouvrent la carte sur un petit écran : on les ferme avant de la toucher
  await page.locator("#cookie-consent-banner").getByRole("button", { name: "Tout refuser" }).click();
  await page.addStyleTag({ content: "#rgpd-banner { display: none !important; }" });
  await carte.click();
  await expect(carte).toBeHidden();
  await expect(lien).toBeVisible();
});
