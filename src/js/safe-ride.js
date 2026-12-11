import { db, auth, CONFIG, secureGetItem, secureSetItem } from './config.js';
import { registerAction } from './actionRegistry.js';

// --- SAFE RIDE (Météo Prédictive) ---
window.SafeRide = {
  checkWeatherForRoute: async function (lat, lng) {
    try {
      // Météo-France AROME PI (prévision immédiate), par notre serveur qui garde la clé :
      // sovereign-core/server/meteo-arome-pi.js. Prévision au prochain quart d'heure, pas une mesure.
      // Position arrondie à ~1 km : la météo n'a pas besoin de plus (RGPD, minimisation)
      const api = CONFIG.SOVEREIGN?.ACTIF && CONFIG.SOVEREIGN.API_URL;
      if (!api) return { isDangerous: false, issues: [] };
      const url = `${String(api).replace(/\/+$/, '')}/meteo/point?lat=${Number(lat).toFixed(2)}&lng=${Number(lng).toFixed(2)}`;
      const data = await (await fetch(url)).json();
      // Repli du serveur (Météo-France muet) : pas d'alerte inventée
      return { isDangerous: data?.isDangerous === true, issues: Array.isArray(data?.issues) ? data.issues : [] };
    } catch (e) {
      console.warn("[SafeRide] Meteo API fail", e);
      return { isDangerous: false, issues: [] };
    }
  },
};
