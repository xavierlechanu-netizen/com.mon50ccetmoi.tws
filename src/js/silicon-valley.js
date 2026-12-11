import { db, auth, CONFIG, secureGetItem, secureSetItem } from './config.js';
import { registerAction } from './actionRegistry.js';

/* --- SILICON VALLEY BILLION DOLLAR FEATURES --- */

// 2. PROGRAMME FIDELITE ROULER & GAGNER
// 2. PROGRAMME FIDELITE ROULER & GAGNER (Géré par BVCManager)

window.showCryptoWallet = function () {
  const screen = document.getElementById("crypto-wallet-screen");
  const balance = document.getElementById("crypto-balance");
  if (screen) screen.classList.remove("hidden");
  if (balance) balance.innerText = Math.floor(window.BVCManager ? window.BVCManager.balance : 0) + " Pts mon50cc";

  if (typeof speak === "function") speak("Accès à votre espace fidélité.");
};

window.hideCryptoWallet = function () {
  const screen = document.getElementById("crypto-wallet-screen");
  if (screen) screen.classList.add("hidden");
};

// Hook into distance tracking to earn points
if (typeof window.stopNavigation === "function") {
  const originalStop = window.stopNavigation;
  window.stopNavigation = function () {
    originalStop();
    // Reward 12 Points BVC per ride
    if(window.BVCManager) window.BVCManager.add(12, "RIDE_COMPLETED");
    if (typeof speak === "function")
      setTimeout(
        () =>
          speak("Vous avez gagné 12 points mon50cc pour ce trajet sécurisé."),
        8000,
      );
  };
}

// 3. BIOMETRIC SYNC (Apple Watch Simulation)
window.currentBPM = 75;
window.initBiometrics = function () {
  // Aucun capteur cardiaque : plus de rythme inventé ni d'alerte « rythme cardiaque élevé »
  // déclenchée par un tirage au hasard (corrigé le 7/11/2026).
  const bpmDisplay = document.getElementById("biometric-bpm");
  if (bpmDisplay) bpmDisplay.textContent = "-- BPM";
};

document.addEventListener("DOMContentLoaded", () => {
  setTimeout(window.initBiometrics, 3000);
});
