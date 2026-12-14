// Itinéraire sans réseau, pour de vrai : calcul en ligne, puis réseau coupé (le navigateur entier,
// service worker compris), appli rechargée. La carte et le guidage doivent rester là.
import { test, expect } from "@playwright/test";
import { fakeIgnTiles } from "./helpers.js";

const LILLE = { latitude: 50.6292, longitude: 3.0573 };
const ROUBAIX = { lat: 50.6942, lng: 3.1746 };

test.use({ geolocation: LILLE, permissions: ["geolocation"] });
test.setTimeout(150_000);

/** Nombre de tuiles IGN gardées dans le cache de l'itinéraire. */
const tileCount = (page) => page.evaluate(async () => (await (await caches.open("mon50cc-tuiles")).keys()).length);

/** Tuiles de la carte affichées à l'écran : chargées (image réelle) ou cassées. */
const shownTiles = (page) =>
  page.evaluate(() => {
    const imgs = [...document.querySelectorAll("img.leaflet-tile")].filter((i) => i.complete);
    return { loaded: imgs.filter((i) => i.naturalWidth > 0).length, broken: imgs.filter((i) => i.naturalWidth === 0).length };
  });

test("sans réseau : l'appli rouvre, la carte du trajet s'affiche et le guidage reprend", async ({ page, context }) => {
  page.on("dialog", (d) => d.dismiss().catch(() => {}));
  // Fichier de l'appli introuvable sans réseau : c'est la panne à attraper
  const missing = [];
  page.on("requestfailed", (r) => {
    if (r.url().startsWith("http://localhost") && !r.url().includes("/voix/")) missing.push(r.url());
  });
  await page.addInitScript(() => {
    localStorage.setItem("location_consent_accepted", "true");
  });
  await fakeIgnTiles(context);

  // 1. En ligne : l'appli s'installe (service worker) et calcule Lille → Roubaix
  await page.goto("/app.html", { waitUntil: "load" });
  await page.waitForFunction(() => !!navigator.serviceWorker?.controller, null, { timeout: 30_000 });
  // Volontairement sans deuxième ouverture : le pire cas, le tout premier lancement de l'appli
  await page.waitForFunction(() => typeof window.calculateRouteSansAutoroute === "function" && !!window.map);
  const dist = await page.evaluate(
    async (dest) => (await window.calculateRouteSansAutoroute({ lat: 50.6292, lng: 3.0573 }, dest))?.leg?.distanceMeters,
    ROUBAIX,
  );
  expect(dist).toBeGreaterThan(5000);

  // Téléchargement des tuiles terminé : le nombre ne bouge plus pendant 5 s
  let before = -1;
  let now = await tileCount(page);
  for (let i = 0; i < 20 && (now === 0 || now !== before); i++) {
    await page.waitForTimeout(5000);
    before = now;
    now = await tileCount(page);
  }
  const mo = await page.evaluate(async () => {
    const c = await caches.open("mon50cc-tuiles");
    let size = 0;
    for (const r of await c.keys()) size += (await (await c.match(r)).blob()).size;
    return (size / 1e6).toFixed(1);
  });
  console.log(`Tuiles gardées : ${now} (${mo} Mo de données mobiles)`);

  // Recalcul en route avec réseau : aucune tuile retéléchargée (forfait data)
  const fetched = [];
  page.on("request", (r) => r.url().includes("REQUEST=GetTile") && fetched.push(r.url()));
  await page.evaluate(async (dest) => {
    await window.calculateRouteSansAutoroute({ lat: 50.6292, lng: 3.0573 }, dest);
    await new Promise((r) => setTimeout(r, 9000));
  }, ROUBAIX);
  const notVisible = fetched.length; // tuiles demandées : celles de l'écran seulement, pas tout le trajet
  console.log(`Recalcul : ${notVisible} tuiles demandées`);
  expect(notVisible).toBeLessThan(60);
  expect(await tileCount(page)).toBe(now);
  expect(now).toBeGreaterThan(50);

  // 2. Réseau coupé, appli fermée puis rouverte. Fausses tuiles retirées : la carte ne peut venir que du cache
  await context.unrouteAll();
  await context.setOffline(true);
  missing.length = 0;
  await page.reload({ waitUntil: "load" });
  expect(await page.evaluate(() => navigator.onLine)).toBe(false);

  // L'appli s'ouvre (pas la page « hors ligne ») et reprend l'itinéraire
  await page.waitForFunction(() => !!window.map, null, { timeout: 20_000 });
  await expect(page.locator("#nav-info-bar")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("#nav-instruction")).toBeVisible();
  expect(await page.locator("path.leaflet-interactive").count()).toBeGreaterThan(0); // le tracé

  // La carte du trajet s'affiche, au zoom de conduite, sans réseau
  await page.evaluate(() => {
    window.map.setView({ lat: 50.6292, lng: 3.0573 }, 15);
  });
  await page.waitForTimeout(4000);
  const tiles = await shownTiles(page);
  console.log(`Sans réseau, zoom 15 au départ : ${tiles.loaded} tuiles affichées, ${tiles.broken} manquantes`);
  expect(tiles.loaded).toBeGreaterThan(3);
  expect(missing).toEqual([]); // voix enregistrées (/voix/) exclues : téléchargées à la demande

  // 3. Même destination demandée sans réseau : l'itinéraire gardé est utilisé
  const again = await page.evaluate(
    async (dest) => (await window.calculateRouteSansAutoroute({ lat: 50.6292, lng: 3.0573 }, dest))?.leg?.distanceMeters,
    ROUBAIX,
  );
  expect(again).toBe(dist);

  // 4. Arrêt : plus rien de gardé
  await page.evaluate(() => window.cancelRoute());
  expect(await page.evaluate(() => localStorage.getItem("mon50cc_offline_route"))).toBeNull();
  await expect.poll(() => tileCount(page)).toBe(0); // tuiles effacées aussi
});
