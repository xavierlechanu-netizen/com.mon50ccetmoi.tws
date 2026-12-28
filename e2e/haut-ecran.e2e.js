// Téléphone (28/12/2026) : la case de vitesse recouvrait le bouton Roadbook, et le radar (bord rouge)
// dépassait sous la barre de recherche.
import { test, expect } from "@playwright/test";
import { fakeIgnTiles } from "./helpers.js";

test.use({ permissions: ["geolocation"], geolocation: { latitude: 48.8471, longitude: 2.419 }, serviceWorkers: "block" });

for (const width of [320, 375]) test(`haut de l'écran à ${width} px : la vitesse ne recouvre pas le bouton Roadbook`, async ({ page, context }) => {
  await page.setViewportSize({ width, height: 764 });
  page.on("dialog", (d) => d.dismiss().catch(() => {}));
  await fakeIgnTiles(context);
  await page.addInitScript(() => localStorage.setItem("location_consent_accepted", "true"));
  await page.goto("/app.html", { waitUntil: "load" });

  const vitesse = await page.locator("#speed-hud-modern").boundingBox();
  const bouton = await page.locator("#btn-roadbook-record").boundingBox();
  expect(bouton.y).toBeGreaterThanOrEqual(vitesse.y + vitesse.height);
  await expect(page.locator("#radar-hud")).toBeHidden();

  // Carte météo ouverte (même classe que weather-assistant.js) : le bouton ne dépasse pas derrière
  await page.evaluate(() => document.body.classList.add("carte-meteo"));
  await expect(page.locator("#btn-roadbook-record")).toBeHidden();
});
