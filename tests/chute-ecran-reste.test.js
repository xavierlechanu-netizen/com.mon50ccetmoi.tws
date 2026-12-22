/**
 * @jest-environment jsdom
 *
 * Écran de résultat resté ouvert (audit du 14/12/2026) : une nouvelle chute doit relancer le décompte.
 */
const fs = require("fs");
const path = require("path");

const src = fs.readFileSync(path.join(__dirname, "..", "src/js/app-ui.js"), "utf8").replace(/\r\n/g, "\n");
const code = src.slice(src.indexOf("function triggerFallAlert("), src.indexOf("window.saveGuardianContacts"));

test("chute ignorée pendant le décompte, relancée après le résultat de la précédente", async () => {
  jest.useFakeTimers();
  // eslint-disable-next-line no-new-func
  const trigger = new Function(
    "t", "speak", "vibrate", "getSosPosition", "sendSosAuto", "partialSend", "hasBelgianContact", "smsHref", "sosText",
    code + "; return triggerFallAlert;",
  )((k) => k, () => {}, () => {}, async () => null, async () => ({ sent: 0, reason: "Hors réseau." }), () => false, () => false, () => "", () => "");
  const countdown = () => document.getElementById("sos-countdown");

  trigger();
  jest.advanceTimersByTime(5000);
  trigger(); // second choc pendant le décompte : le décompte continue
  expect(countdown().textContent).toBe("10s");

  await jest.advanceTimersByTimeAsync(10000); // alerte envoyée, écran de résultat laissé ouvert
  expect(countdown()).toBeNull();
  trigger();
  expect(countdown()).not.toBeNull();
  expect(document.querySelectorAll("#fall-screen")).toHaveLength(1);
  jest.useRealTimers();
});

test("sans réseau : nouvel essai jusqu'à ce que l'alerte parte, arrêt si l'écran est fermé", async () => {
  jest.useFakeTimers();
  document.body.innerHTML = "";
  const envois = [];
  let reseau = false;
  // eslint-disable-next-line no-new-func
  const trigger = new Function(
    "t", "speak", "vibrate", "getSosPosition", "sendSosAuto", "partialSend", "hasBelgianContact", "smsHref", "sosText",
    code + "; return triggerFallAlert;",
  )((k) => k, () => {}, () => {}, async () => null, async (a) => { envois.push(a.id); return reseau ? { sent: 1 } : { sent: 0, reason: "Pas de réseau.", retry: true }; },
    () => false, () => false, () => "", () => "");
  const ecran = () => document.getElementById("fall-screen");

  trigger();
  await jest.advanceTimersByTimeAsync(15000);
  expect(ecran().textContent).toMatch(/PAS prévenus|Nouvel essai|Pas de réseau/);
  await jest.advanceTimersByTimeAsync(20000);
  expect(envois).toHaveLength(2);
  reseau = true;
  window.dispatchEvent(new Event("online")); // retour du réseau : tout de suite, sans attendre 20 s
  await jest.advanceTimersByTimeAsync(0);
  expect(ecran().textContent).toMatch(/prévenu\(s\) par SMS, SANS votre position/);
  await jest.advanceTimersByTimeAsync(120000);
  expect(envois).toHaveLength(3);
  expect(new Set(envois).size).toBe(1); // même numéro d'alerte à chaque essai

  reseau = false;
  trigger();
  await jest.advanceTimersByTimeAsync(15000);
  expect(envois).toHaveLength(4);
  window.cancelFallAlert();
  await jest.advanceTimersByTimeAsync(120000);
  expect(envois).toHaveLength(4);
  jest.useRealTimers();
});
