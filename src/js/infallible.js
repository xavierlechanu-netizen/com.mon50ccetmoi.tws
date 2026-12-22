import { db, auth, CONFIG, secureGetItem, secureSetItem } from './config.js';
import { registerAction } from './actionRegistry.js';

/* --- INFALLIBLE ARCHITECTURE: WATCHDOG --- */

// 1. WATCHDOG (Auto-Healing)
window.onerror = function (message, source, lineno, colno, error) {
  const msgStr = String(message || "");
  // Ignorer le bruit cross-origin ("Script error.") et le double chargement tiers Axeptio
  if (
    (msgStr === "Script error." && !source && !lineno) ||
    /Axeptio SDK is already loaded/i.test(msgStr)
  ) {
    return true;
  }

  console.warn(
    "[WATCHDOG] Erreur fatale interceptée : ",
    message,
    " | Source:",
    source,
    " | Ligne:",
    lineno,
    " | Col:",
    colno,
  );

  if (window.CrashReporter && typeof window.CrashReporter.logError === "function") {
    window.CrashReporter.logError({
      type: "TypeError/ReferenceError",
      message: msgStr,
      source: source,
      line: lineno,
      col: colno,
      stack: error ? error.stack : "N/A",
    });
  }

  // Au lieu de crasher, on tente un "Soft Reset" du module concerné
  const body = document.body;
  if (body && body.style.display === "none") {
    body.style.display = "block"; // Empêche l'écran blanc mortel
  }

  // L'erreur est interceptée, l'app ne s'arrête pas
  return true;
};

window.onunhandledrejection = function (event) {
  console.warn("[WATCHDOG] Promesse rejetée silencieusement : ", event.reason);
  event.preventDefault(); // Empêche l'application de s'effondrer
};
