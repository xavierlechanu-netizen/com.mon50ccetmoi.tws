// L'application principale dans un vrai navigateur : carte, barre d'outils, écrans.
// GPS simulé (Lille) et accord de localisation donné, comme pour un pilote réel.
import { test, expect } from "@playwright/test";

const LILLE = { latitude: 50.6292, longitude: 3.0573 };

test.use({ geolocation: LILLE, permissions: ["geolocation"] });

async function openApp(page, url = "/app.html") {
  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err.message || err).slice(0, 300)));
  // Toute fenêtre de confirmation est refusée : aucun SOS, achat ou partage n'est réellement lancé
  page.on("dialog", (d) => d.dismiss().catch(() => {}));
  await page.addInitScript(() => {
    localStorage.setItem("location_consent_accepted", "true");
  });
  await page.goto(url, { waitUntil: "load" });
  await page.waitForTimeout(4000);
  return pageErrors;
}

test("la carte s'affiche et la barre contient ses boutons", async ({ page }) => {
  const pageErrors = await openApp(page);
  await expect(page.locator(".leaflet-container").first()).toBeVisible();
  expect(await page.locator("#apple-smart-dock button").count()).toBeGreaterThanOrEqual(23); // 23 sans Meca Wizard, Radar Social ni Crew (22/12/2026) ; 26 depuis le retrait du « Score de Pilotage » et du « Décibelmètre », deux chiffres inventés (15/12/2026)
  expect(pageErrors).toEqual([]);
});

test("le Petit Stop (Garage du Petit Fontenay) est posé sur la carte", async ({ page }) => {
  const pageErrors = await openApp(page);
  await expect(page.locator('.petit-stop-marker[title*="Petit Fontenay"]')).toHaveCount(1, { timeout: 15_000 });
  expect(pageErrors).toEqual([]);
});

test("l'app reste sur la carte (pas de renvoi vers l'accueil)", async ({ page }) => {
  await openApp(page);
  expect(new URL(page.url()).pathname).toBe("/app.html");
});

test("la position GPS simulée (Lille) arrive jusqu'à l'app", async ({ page }) => {
  await openApp(page);
  await page.waitForFunction(() => window.currentPosition && window.currentPosition.lat, null, { timeout: 20_000 });
  const pos = await page.evaluate(() => window.currentPosition);
  expect(pos.lat).toBeCloseTo(LILLE.latitude, 3);
  expect(pos.lng).toBeCloseTo(LILLE.longitude, 3);
});

// Borne une action dans le temps : pendant un changement de page, certaines commandes
// attendent un contexte qui disparaît et ne rendraient jamais la main.
const withTimeout = (promise, ms) =>
  Promise.race([promise.catch(() => {}), new Promise((resolve) => setTimeout(resolve, ms))]);

test("chaque bouton de la barre se clique sans erreur", async ({ page }) => {
  test.setTimeout(240_000); // 37 boutons, certains ouvrent une autre page
  const pageErrors = await openApp(page);
  const labels = await page.$$eval("#apple-smart-dock button", (els) =>
    els.map((el, i) => el.getAttribute("aria-label") || el.title || el.textContent.trim() || `bouton ${i}`));
  const broken = [];

  for (let i = 0; i < labels.length; i++) {
    if (new URL(page.url()).pathname !== "/app.html") {
      // Le bouton précédent menait vers une autre page : on revient à l'app. On n'attend pas
      // les ressources externes (polices, cartes…), qui peuvent être lentes en CI.
      await withTimeout(page.goto("/app.html", { waitUntil: "domcontentloaded" }), 20_000);
      await withTimeout(page.locator("#apple-smart-dock button").first().waitFor(), 15_000);
    }
    const before = pageErrors.length;
    // Clic direct sur l'élément (un écran ouvert juste avant peut le recouvrir)
    await withTimeout(page.evaluate((n) => document.querySelectorAll("#apple-smart-dock button")[n]?.click(), i), 5_000);
    await page.waitForTimeout(700);
    await withTimeout(page.waitForLoadState("domcontentloaded"), 10_000);
    if (pageErrors.length > before) broken.push(`${labels[i]} : ${pageErrors.slice(before).join(" | ")}`);
    // Ferme l'écran éventuellement ouvert
    await withTimeout(page.evaluate(() => window.ScreenManager?.close?.()), 3_000);
  }

  expect(labels.length).toBeGreaterThanOrEqual(23);
  expect(broken).toEqual([]);
});

test("les fonctions rares se chargent au premier clic, pas au démarrage", async ({ page }) => {
  const pageErrors = await openApp(page);
  const lazyAtStart = await page.evaluate(() =>
    ["PocketLawyer"].filter((n) => window[n]?.__lazy));
  expect(lazyAtStart).toEqual(["PocketLawyer"]);

  // Bouton « Nexus Atlas Juridique » de la barre, réservé à GOLD depuis le freemium (gold-gate.js)
  const clickLawyer = () => page.evaluate(() => {
    const btn = [...document.querySelectorAll("#apple-smart-dock button")]
      .find((b) => /Juridique/.test(b.getAttribute("aria-label") || b.title || b.textContent));
    btn.click();
  });

  // Compte gratuit : le message GOLD s'affiche et rien n'est chargé
  const goldDialog = page.waitForEvent("dialog", { timeout: 5_000 });
  await page.evaluate(() => { window.session = { ...window.session, isGold: false }; });
  await clickLawyer();
  expect((await goldDialog).message()).toContain("GOLD");
  expect(await page.evaluate(() => window.PocketLawyer?.__lazy)).toBe(true);

  // Compte GOLD : la fonction se charge au clic
  await page.evaluate(() => { window.session = { ...window.session, isGold: true }; });
  await clickLawyer();
  await page.waitForFunction(() => window.PocketLawyer && !window.PocketLawyer.__lazy, null, { timeout: 15_000 });
  expect(pageErrors).toEqual([]);
});

// Itinéraire IGN simulé (Lille → Roubaix, deux rues) : pas d'appel réseau réel en test
const IGN_ROUTE = {
  distance: 12345,
  duration: 1000,
  geometry: { coordinates: [[3.0573, 50.6292], [3.1, 50.65], [3.1746, 50.6942]] },
  portions: [{ steps: [
    { attributes: { nom_1_droite: "R NATIONALE" }, geometry: { coordinates: [[3.0573, 50.6292], [3.1, 50.65]] }, distance: 4000, duration: 300 },
    { attributes: { nom_1_droite: "BD DE LA LIBERTE" }, geometry: { coordinates: [[3.1, 50.65], [3.1746, 50.6942]] }, distance: 8345, duration: 700 },
  ] }],
};

test("itinéraire sans autoroute : tracé, bandeau de guidage, puis arrêt", async ({ page }) => {
  // GPS sécurité (BRouter) demandé d'abord ; ici il est en panne, l'appli doit passer sur l'IGN
  const brouterRequests = [];
  await page.route("https://api.mon50ccetmoi.com/brouter**", (route) => {
    brouterRequests.push(route.request().url());
    route.fulfill({ status: 503, body: "" });
  });
  const ignRequests = [];
  await page.route("https://data.geopf.fr/navigation/itineraire**", (route) => {
    ignRequests.push(new URL(route.request().url()));
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(IGN_ROUTE) });
  });
  // Météo fixée (temps calme) : avec la vraie météo de Lille, une pluie affichait « 28 min (Météo) »
  await page.route("**/api/v1/meteo/point**", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ isDangerous: false, issues: [], temp: 15, rafales: 5 }) }));
  const pageErrors = await openApp(page);
  const paths = () => page.locator(".leaflet-overlay-pane path").count();
  const before = await paths();

  await page.evaluate(() => window.calculateRouteSansAutoroute({ lat: 50.6292, lng: 3.0573 }, { lat: 50.6942, lng: 3.1746 }));

  expect(brouterRequests).toHaveLength(1);
  expect(brouterRequests[0]).toContain("profile=mon50cc-securite");
  // Autoroutes interdites dans la requête envoyée à l'IGN (Code de la route R421-2)
  expect(ignRequests).toHaveLength(1);
  expect(ignRequests[0].searchParams.get("constraints")).toContain("type_autoroutier");
  expect(JSON.parse(ignRequests[0].searchParams.get("constraints").split("|")[0])).toMatchObject({ key: "waytype", value: "autoroute", constraintType: "banned" });
  await expect(page.locator("#nav-info-bar")).toBeVisible();
  await expect(page.locator("#nav-dist")).toHaveText("12,3 km");
  await expect(page.locator("#nav-time")).toHaveText("23 min"); // 32 km/h de moyenne
  await expect(page.locator("#next-step-name")).toHaveText("Partez par Rue Nationale");
  expect(await paths()).toBe(before + 1);

  // Clic direct : la bannière de cookies peut recouvrir le bas de l'écran
  await page.evaluate(() => document.getElementById("btn-stop-nav").click());
  await expect(page.locator("#nav-info-bar")).toBeHidden();
  await expect(page.locator("#nav-instruction")).toBeHidden();
  expect(await paths()).toBe(before);
  expect(pageErrors).toEqual([]);
});

test("mode vélo sur téléphone : bouton visible, profil vélo demandé, trajet refait en scooter, choix gardé", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  const profils = [];
  await page.route("https://api.mon50ccetmoi.com/brouter**", (route) => {
    profils.push(new URL(route.request().url()).searchParams.get("profile"));
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ features: [{
      geometry: { coordinates: IGN_ROUTE.geometry.coordinates },
      properties: { "track-length": "13300", "total-time": "2400", voicehints: [[1, 2, 0, 100, -87]] },
    }] }) });
  });
  const pageErrors = await openApp(page);
  const bike = page.locator("#btn-bike-toggle");
  await page.evaluate(() => document.getElementById("cookie-consent-banner")?.remove());
  await bike.click();
  await expect(bike).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#btn-crew-toggle")).toBeHidden();
  await page.reload({ waitUntil: "load" });
  await expect(bike).toHaveAttribute("aria-pressed", "true"); // gardé à la réouverture

  await page.waitForFunction(() => window.currentPosition && window.map && window.google?.maps?.DirectionsService);
  await page.evaluate(() => window.calculateRouteSansAutoroute({ lat: 50.6292, lng: 3.0573 }, { lat: 50.6942, lng: 3.1746 }));
  expect(profils).toEqual(["mon50cc-velo"]);
  await expect(page.locator("#nav-time")).toHaveText("48 min"); // 40 min de BRouter + 20 % en ville
  await expect(bike).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: test.info().outputPath("velo-guidage.png") });

  await bike.click(); // en plein guidage : trajet refait pour le scooter
  await expect.poll(() => profils).toEqual(["mon50cc-velo", "mon50cc-securite"]);
  expect(pageErrors).toEqual([]);
});

test("Bourse et Marketplace : aucun point retiré, aucun faux achat", async ({ page }) => {
  const dialogs = [];
  page.on("dialog", (d) => { dialogs.push(d.message()); d.dismiss().catch(() => {}); });
  await page.goto("/marketplace.html", { waitUntil: "load" });
  await page.waitForFunction(() => window.ExchangeMarket);
  const retraits = await page.evaluate(async () => {
    let n = 0;
    window.session = { uid: "acheteur", username: "acheteur" };
    window.BVCManager = { deduct: async () => { n++; return true; } };
    window.ExchangeMarket.userBvc = 100;
    window.ExchangeMarket.listings = [{ id: "l1", title: "Galets", seller: "vendeur", status: "active" }];
    await window.ExchangeMarket.reserveListing("l1", 10, "bvc");
    return n;
  });
  expect(retraits).toBe(0);
  expect(dialogs.join(" ")).toContain("Aucun point n'a été retiré");
  await expect(page.locator("button:disabled", { hasText: "Bientôt disponible" })).toHaveCount(2);
  expect(await page.locator('[data-action*="Achat validé"], [data-action*="buyVoiceMode"]').count()).toBe(0);
});

// Un téléphone qui roule fournit un cap (heading). Avant le 23/11/2026, ce cap faisait planter le
// traitement de chaque position : ni guidage, ni alerte de danger, ni ZFE, ni compteur.
test("en roulant avec un cap GPS : guidage, danger, ZFE et compteur fonctionnent", async ({ page, context }) => {
  test.setTimeout(90_000);
  const route = {
    distance: 880, duration: 80,
    geometry: { coordinates: [[4.8357, 45.764], [4.8357, 45.768], [4.8417, 45.768]] },
    portions: [{ steps: [
      { attributes: { nom_1_droite: "RUE A" }, geometry: { coordinates: [[4.8357, 45.764], [4.8357, 45.768]] }, distance: 445, duration: 40 },
      { attributes: { nom_1_droite: "RUE B" }, geometry: { coordinates: [[4.8357, 45.768], [4.8417, 45.768]] }, distance: 435, duration: 40 },
    ] }],
  };
  await page.route("https://api.mon50ccetmoi.com/brouter**", (r) => r.fulfill({ status: 503, body: "" })); // trajet simulé par l'IGN
  await page.route("https://data.geopf.fr/navigation/itineraire**", (r) =>
    r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(route) }));
  await page.route("**/api/v1/meteo/point**", (r) =>
    r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ isDangerous: false, issues: [], temp: 15, rafales: 5 }) }));
  await page.route("**/voix/**/manifest.json", (r) => r.fulfill({ status: 404, body: "" })); // tout passe par la voix simulée
  await page.addInitScript(() => {
    localStorage.setItem("session", JSON.stringify({ uid: "e2e", username: "e2e", totalDistance: 0 }));
    localStorage.setItem("hazards", JSON.stringify([{ lat: 45.765, lon: 4.8357, type: "Nid-de-poule", date: new Date().toISOString() }]));
    window.__voix = [];
    Object.defineProperty(window, "speechSynthesis", { configurable: true, value: {
      speaking: false, pending: false, paused: false, getVoices: () => [], cancel() {}, resume() {}, pause() {},
      addEventListener() {}, removeEventListener() {},
      speak(u) { window.__voix.push(u.text); setTimeout(() => u.onend && u.onend({}), 5); },
    } });
  });
  const pageErrors = await openApp(page);
  await page.evaluate(() => window.calculateRouteSansAutoroute({ lat: 45.764, lng: 4.8357 }, { lat: 45.768, lng: 4.8417 }));
  await page.waitForTimeout(9500); // le guidage se tait 9 s pendant les annonces de départ

  const cdp = await context.newCDPSession(page);
  const points = [];
  for (let i = 0; i <= 16; i++) points.push([45.764 + i * 0.00025, 4.8357, 0]);
  for (let i = 1; i <= 24; i++) points.push([45.768, 4.8357 + i * 0.00025, 90]);
  let midDist = "";
  for (const [i, [latitude, longitude, heading]] of points.entries()) {
    await cdp.send("Emulation.setGeolocationOverride", { latitude, longitude, accuracy: 5, speed: 9, heading });
    await page.waitForTimeout(250);
    if (i === 8) midDist = await page.locator("#next-step-dist").textContent();
  }
  expect(midDist).not.toBe("445 m"); // le bandeau suit le trajet

  expect(pageErrors).toEqual([]);
  const state = await page.evaluate(() => ({ distance: window.session.totalDistance, voix: window.__voix.join(" | ") }));
  expect(state.distance).toBeGreaterThan(0.5);
  expect(state.voix).toMatch(/signalé à proximité : Nid-de-poule/);
  expect(state.voix).toMatch(/faibles émissions|ZFE/);
  expect(state.voix).toMatch(/Dans \d+ m|Tournez/);
});

test("SOS refusé par le serveur : l'écran le dit et propose le 112 et le SMS", async ({ page }) => {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const token = `${b64({ alg: "ES256" })}.${b64({ uid: "e2e", purpose: "sos", iat: now, exp: now + 86400 })}.x`;
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
  // Aucun appel réel au serveur : aucun SMS ne peut partir
  await page.route("https://api.mon50ccetmoi.com/**", (r) => {
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 204, headers: cors });
    if (!r.request().url().endsWith("/sos")) return r.abort();
    return r.fulfill({ status: 429, headers: cors, contentType: "application/json",
      body: JSON.stringify({ error: "Trop de numéros différents alertés aujourd'hui. Appelez le 112.", sent: 0 }) });
  });
  await page.addInitScript((t) => {
    localStorage.setItem("sovereign_sos_token", t);
    localStorage.setItem("guardian_contact_1", "0612345678");
  }, token);
  await openApp(page);
  await page.waitForFunction(() => window.currentPosition);
  await page.evaluate(async () => {
    window.triggerFallAlert(true);
    clearInterval(window.fallAlertInterval); // pas d'attente des 15 s
    await window.executeAngeGardienProtocol();
  });
  const screen = page.locator("#fall-screen");
  await expect(screen).toContainText("Trop de numéros différents");
  await expect(screen).toContainText("PAS prévenus");
  await expect(screen.locator('a[href="tel:112"]')).toBeVisible();
  await expect(screen.locator('a[href^="sms:"]')).toBeVisible();
});

test("après l'installation d'une version, l'appli et le raccourci SOS s'ouvrent sans réseau", async ({ page, context }) => {
  await page.goto("/offline.html");
  // Jamais ouverte sur ce téléphone : seule l'installation du service worker a pu garder app.html
  await page.evaluate(async () => {
    await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
  });
  await context.setOffline(true);
  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err.message || err).slice(0, 300)));
  await page.goto("/app.html?action=navigate", { waitUntil: "load" });
  await expect(page.locator(".leaflet-container").first()).toBeVisible();
  expect(await page.evaluate(() => typeof window.executeAngeGardienProtocol)).toBe("function");
  expect(pageErrors).toEqual([]);
});

test("sans réseau, une page jamais ouverte : la page hors ligne marche, puis la page demandée revient toute seule", async ({ page, context }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/index.html");
  // Page hors ligne jamais ouverte sur ce téléphone : seule l'installation a pu garder son script
  await page.evaluate(async () => {
    await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
  });
  await context.setOffline(true);
  await page.goto("/terms.html", { waitUntil: "load" });
  await expect(page.locator("h1")).toHaveText("Pas d'Internet");
  // Le bandeau cookies cachait le bouton 112, et calme.css le repeignait en cyan
  await expect(page.locator("#cookie-consent-banner")).toHaveCount(0);
  const urgence = page.locator('a[href="tel:112"]');
  await expect(urgence).toBeVisible();
  await expect(urgence).toHaveCSS("background-color", "rgb(200, 16, 46)");
  await page.locator("button", { hasText: "Réessayer" }).click();
  await expect(page.locator("#ping-text")).toHaveText("Pas de réponse, nouvel essai...");
  await context.setOffline(false);
  await expect(page).toHaveTitle("Conditions Générales d'Utilisation - mon50ccetmoi", { timeout: 15_000 });
});

for (const [url, champ] of [["/app.html", "#route-search"], ["/radar-danger.html", "#nav-destination-input"]]) test(`en roulant, on ne peut pas écrire ; à l'arrêt, si (${url})`, async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  // Le GPS simulé de Playwright ne donne pas de vitesse : on l'ajoute à chaque relevé
  await page.addInitScript(({ latitude, longitude }) => {
    window.testSpeed = 30 / 3.6; // 30 km/h
    const fix = () => ({ coords: { latitude, longitude, accuracy: 5, speed: window.testSpeed, heading: 0, altitude: null }, timestamp: Date.now() });
    navigator.geolocation.getCurrentPosition = (ok) => setTimeout(() => ok(fix()), 50);
    navigator.geolocation.watchPosition = (ok) => setInterval(() => ok(fix()), 1000);
    navigator.geolocation.clearWatch = (id) => clearInterval(id);
  }, LILLE);
  const pageErrors = await openApp(page, url);
  await page.locator("#cookie-consent-banner button").first().click({ timeout: 5000 });
  const search = page.locator(champ);
  const alert = page.getByText("arrêtez-vous dans un endroit sûr avant d'écrire");

  await page.waitForFunction(() => window.lastMovingFixAt, null, { timeout: 20_000 });
  await search.click({ timeout: 10_000 });
  await expect(alert).toBeInViewport({ ratio: 1 }); // en entier, même sur un téléphone de 375 px
  await expect(search).not.toBeFocused();
  await page.screenshot({ path: test.info().outputPath("alerte.png") });

  await page.evaluate(() => { window.testSpeed = 0; });
  await page.waitForTimeout(6500);
  await search.click({ timeout: 10_000 });
  await expect(search).toBeFocused();
  await expect(alert).not.toBeInViewport();
  expect(pageErrors).toEqual([]);
});

// Serveur simulé pour un pilote connecté : aucun point réel ne bouge, aucun danger n'est vraiment signalé.
// Renvoie la liste des gains demandés : [motif, preuve].
async function fakePointsServer(page, balance = 100) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const token = `${b64({ alg: "ES256" })}.${b64({ uid: "e2e", iat: now, exp: now + 86400 })}.x`;
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
  const gains = [];
  await page.route("https://api.mon50ccetmoi.com/**", (r) => {
    const request = r.request();
    const { pathname } = new URL(request.url());
    const json = (body) => r.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify(body) });
    if (request.method() === "OPTIONS") return r.fulfill({ status: 204, headers: cors });
    if (pathname.endsWith("/points/transact")) {
      const { reason, metadata } = request.postDataJSON();
      gains.push([reason, metadata]);
      return json({ success: true, balance: 125, delta: 25 });
    }
    if (pathname.endsWith("/points")) return json({ balance, history: [] });
    if (pathname.endsWith("/hazards")) return json({ hazards: [] });
    return r.abort();
  });
  await page.addInitScript((jeton) => {
    localStorage.setItem("sovereign_session", JSON.stringify({ token: jeton, refreshToken: jeton, user: { uid: "e2e", username: "e2e" } }));
    localStorage.setItem("session", JSON.stringify({ uid: "e2e", sovereignUid: "e2e", username: "e2e", totalDistance: 60 }));
  }, token);
  return gains;
}

test("Marketplace : elle lit les vrais points et dit qu'il n'y a pas encore d'annonce", async ({ page }) => {
  await fakePointsServer(page);
  await openApp(page);
  await page.evaluate(() => window.openMarketplaceCheck());
  await expect(page).toHaveURL(/marketplace/);
  await expect(page.locator("#user-bvc-balance")).toHaveText("100 Pts mon50cc");
  await expect(page.locator("#exchange-listings-container")).toContainText("Pas encore d'annonce");
  await expect(page.locator("button:disabled", { hasText: "Publier" })).toBeVisible();
});

test("Marketplace : refusée sous 5 points, avec le vrai solde", async ({ page }) => {
  await fakePointsServer(page, 3);
  await openApp(page);
  const message = page.waitForEvent("dialog", (d) => /Marketplace/.test(d.message()));
  await page.evaluate(() => { window.openMarketplaceCheck(); });
  expect((await message).message()).toContain("Vous avez actuellement : 3 point(s)");
});

test("points : le palier de 50 km et le plein sont demandés au serveur", async ({ page }) => {
  const gains = await fakePointsServer(page);
  await openApp(page);
  await expect.poll(() => gains, { timeout: 15_000 }).toContainEqual(["SAFE_RIDER_MILESTONE", { milestoneKm: 50 }]);
  await page.evaluate(() => {
    window.PitStopSystem.showModal();
    document.getElementById("pitstop-range").value = "100";
    return window.PitStopSystem.declareFill();
  });
  expect(gains.map(([reason]) => reason)).toContain("FUEL_DECLARED");
});

test("Pit Stop : les km roulés depuis le plein sont comptés", async ({ page }) => {
  await fakePointsServer(page);
  await page.clock.install();
  await openApp(page);
  await page.clock.runFor(5000);
  await page.evaluate(() => {
    window.PitStopSystem.showModal();
    document.getElementById("pitstop-range").value = "100";
    return window.PitStopSystem.declareFill();
  });
  // environ 330 m vers le nord toutes les 30 s (40 km/h)
  for (let i = 0; i < 5; i++) {
    await page.evaluate((i) => { window.isRiding = true; window.currentPosition = { lat: 45.36 + i * 0.003, lng: 4.19 }; }, i);
    await page.clock.runFor(30_000);
  }
  expect(await page.evaluate(() => window.PitStopSystem.fuelStatusText())).toMatch(/^1 km depuis/);
});

test("Pit Stop : ouvert sans compte GOLD, aucun bouton de la carte ne recouvre sa fenêtre", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.addInitScript(() => localStorage.setItem("rgpd_gps_consent", "true"));
  await openApp(page);
  await page.locator("#cookie-consent-banner button").first().click({ timeout: 5000 });
  await page.locator("#pitstop-hud-btn").click();
  expect(await page.evaluate(() => {
    const { left, top, width, height } = document.querySelector("#apple-smart-dock").getBoundingClientRect();
    return Boolean(document.elementFromPoint(left + width / 2, top + height / 2)?.closest("#pitstop-modal"));
  })).toBe(true);
});

test("page Radar : la case « Où vas-tu ? » et le panneau Signaler sont devant la carte", async ({ page }) => {
  await page.addInitScript(() => delete Navigator.prototype.vibrate); // comme un iPhone
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/radar-danger.html", { waitUntil: "load" });
  await page.locator("#cookie-consent-banner button").first().click({ timeout: 5000 });
  await expect(page.locator("#radar-map .leaflet-tile").first()).toBeAttached();
  // Les tuiles laissent passer le doigt : sans ce style, une case cachée dessous semblerait devant
  await page.addStyleTag({ content: "#radar-map * { pointer-events: auto !important }" });
  const devant = (id) => expect.poll(() => page.evaluate((id) => {
    const el = document.getElementById(id);
    const { left, top, width, height } = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(left + width / 2, top + height / 2));
  }, id)).toBe(true);
  await devant("nav-destination-input");
  await page.locator(".btn-signal-header").click({ timeout: 5000 });
  await devant("btn-confirm-signal");
  await expect(page.locator('[data-nav-mode]')).toHaveCount(2); // pas de « Tactile Pur » sans vibreur
});

test("points : un trajet coupé en route puis repris rapporte ses points à l'arrivée", async ({ page, context }) => {
  const gains = await fakePointsServer(page);
  const path = [[4.8357, 45.764], [4.8357, 45.768], [4.8417, 45.768]];
  await page.route("https://data.geopf.fr/navigation/itineraire**", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
    distance: 880, duration: 80, geometry: { coordinates: path },
    portions: [{ steps: [
      { attributes: { nom_1_droite: "RUE A" }, geometry: { coordinates: path.slice(0, 2) }, distance: 445, duration: 40 },
      { attributes: { nom_1_droite: "RUE B" }, geometry: { coordinates: path.slice(1) }, distance: 435, duration: 40 },
    ] }],
  }) }));
  await context.setGeolocation({ latitude: 45.764, longitude: 4.8357 });
  await openApp(page);
  await page.evaluate(() => window.calculateRouteSansAutoroute({ lat: 45.764, lng: 4.8357 }, { lat: 45.768, lng: 4.8417 }));
  await expect.poll(() => page.evaluate(() => document.body.classList.contains("guidage"))).toBe(true);

  await page.reload({ waitUntil: "load" }); // écran éteint : le téléphone a fermé l'appli
  await context.setGeolocation({ latitude: 45.766, longitude: 4.8357 });
  await page.locator("#resume-route button", { hasText: "REPRENDRE" }).click({ timeout: 10_000, force: true });
  await expect.poll(() => page.evaluate(() => document.body.classList.contains("guidage"))).toBe(true);
  expect(gains.map(([reason]) => reason)).not.toContain("RIDE_COMPLETED");
  await context.setGeolocation({ latitude: 45.768, longitude: 4.8417 });
  await expect.poll(() => gains, { timeout: 10_000 }).toContainEqual(["RIDE_COMPLETED", {}]);
});
