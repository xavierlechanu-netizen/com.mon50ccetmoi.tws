import { db, auth, CONFIG, secureGetItem, secureSetItem } from './config.js';
import { registerAction } from './actionRegistry.js';

﻿/* --- TIM COOK PROTOCOLS (SAFETY & ECO) --- */

// La détection de chute est dans app-ui.js (un seul détecteur, qui n'annonce que ce qu'il envoie)

// 2. Eco Report
window.showEcoReport = function (distanceKm) {
  // A standard car emits ~120g CO2/km.
  // An electric scooter emits 0g. A 50cc 4T emits ~50g.
  const savedGrams = distanceKm * 70; // rough average

  const ecoScreen = document.getElementById("tim-cook-eco-screen");
  const ecoData = document.getElementById("eco-saved-data");
  if (ecoScreen && ecoData) {
    ecoData.innerText = Math.round(savedGrams) + "g CO2";
    ecoScreen.classList.remove("hidden");

    if (typeof speak === "function") {
      speak(
        "Trajet terminé. Félicitations, vous avez économisé " +
          Math.round(savedGrams) +
          " grammes de CO2.",
      );
    }

    setTimeout(() => {
      ecoScreen.classList.add("hidden");
    }, 6000);
  }
};

// Hook into navigation end
if (typeof window.stopNavigation === "function") {
  const origStop = window.stopNavigation;
  window.stopNavigation = function () {
    origStop();
    // Simulate a 5km ride for the eco report
    window.showEcoReport(5.4);
  };
}
