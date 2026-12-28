// « Espace Assureur » : sur ordinateur seulement (Xavier, 28/12/2026). Sur téléphone il passait sur la carte météo.
import { test, expect, devices } from "@playwright/test";
import { fakeIgnTiles } from "./helpers.js";

const { defaultBrowserType: _, ...tablette } = devices["Galaxy Tab S4 landscape"];
const { defaultBrowserType: __, ...telephone } = devices["Pixel 5"];

for (const [nom, options, visible] of [
  ["téléphone 320 px", { ...telephone, viewport: { width: 320, height: 640 } }, false],
  ["téléphone 375 px", { ...telephone, viewport: { width: 375, height: 764 } }, false],
  ["tablette", tablette, false],
  ["ordinateur", { viewport: { width: 1280, height: 800 } }, true],
]) test(`lien assureur, ${nom} : ${visible ? "affiché" : "masqué"}`, async ({ browser, baseURL }) => {
  const context = await browser.newContext({ ...options, baseURL, serviceWorkers: "block" });
  await fakeIgnTiles(context);
  const page = await context.newPage();
  page.on("dialog", (d) => d.dismiss().catch(() => {}));
  await page.goto("/app.html", { waitUntil: "load" });
  await expect(page.locator(".insurer-quick-link")).toBeVisible({ visible });
  await context.close();
});
