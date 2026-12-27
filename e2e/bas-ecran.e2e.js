// Bas de l'écran dans l'appli Android (26/12/2026) : après un passage d'une page à l'autre, Chrome garde sur
// <html> et <body> une hauteur 100dvh périmée, 56 px de trop. Rien de ce qui est posé en bas ne doit en dépendre :
// « Tout refuser / Tout accepter » sortaient de l'écran et les bandeaux ne pouvaient plus être fermés.
import { test, expect } from "@playwright/test";
import { fakeIgnTiles } from "./helpers.js";

test.use({ viewport: { width: 375, height: 764 }, permissions: ["geolocation"], geolocation: { latitude: 50.6292, longitude: 3.0573 } });

// La nuit aussi (27/12/2026) : le filtre du thème de nuit, posé sur <body>, y rattachait tout ce qui est « fixed »
for (const [moment, heure] of [["le jour", "14:00"], ["la nuit", "22:00"]]) test(`page plus haute que l'écran, ${moment} : bandeaux et menu du bas restent visibles`, async ({ page, context }) => {
  await page.clock.setFixedTime(new Date(`2026-12-27T${heure}:00+01:00`));
  page.on("dialog", (d) => d.dismiss().catch(() => {}));
  await fakeIgnTiles(context);
  await page.addInitScript(() => localStorage.setItem("location_consent_accepted", "true"));
  await page.goto("/app.html", { waitUntil: "load" });
  await page.addStyleTag({ content: "html, body { height: calc(100dvh + 56px) !important; }" });
  expect(await page.evaluate(() => document.body.offsetHeight)).toBe(820);
  await expect(page.locator(".night-theme")).toHaveCount(moment === "la nuit" ? 1 : 0);

  const cookies = page.locator("#cookie-consent-banner");
  await expect(cookies.getByRole("button", { name: "Tout refuser" })).toBeInViewport({ ratio: 1 });
  await expect(cookies.getByRole("button", { name: "Tout accepter" })).toBeInViewport({ ratio: 1 });
  await cookies.getByRole("button", { name: "Tout refuser" }).click();

  const rgpd = page.locator("#rgpd-banner");
  await expect(rgpd.getByRole("link", { name: "Lire la Politique de Confidentialité" })).toBeInViewport({ ratio: 1 });

  // Le menu du bas (dont le SOS) garde ses 70 px de marge sous lui
  const dock = await page.locator("#apple-smart-dock").boundingBox();
  expect(Math.round(dock.y + dock.height)).toBe(764 - 70);
});
