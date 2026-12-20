/**
 * weather-advice.js — Conseil météo de l'Assistant Trajet, à partir de la VRAIE météo.
 *
 * Avant (corrigé le 7/11/2026) : l'Assistant Trajet tirait un message au hasard
 * (« Risque de pluie dans 15 min », « Route sèche et dégagée »…) et la bulle météo
 * affichait une température et un vent inventés. Pour une app de sécurité routière,
 * annoncer une route sèche sous la pluie est dangereux.
 *
 * Données : Météo-France AROME PI par notre serveur (/api/v1/meteo/point, depuis le 11/12/2026,
 * avant : Open-Meteo), récupérées par fetchWeather : { temp, rafales, issues }. Les « issues » sont
 * les libellés du serveur (sovereign-core/server/meteo-arome-pi.js) pour le quart d'heure en cours.
 */

const STORM = /^Orage$/;
// Neige, grêle, pluie ou bruine verglaçante, glace, et sol gelé (« Risque de verglas (sol gelé) »)
const ICY = /neige|grêle|verglaçante|glace|verglas/i;
const RAIN = /^(Pluie|Bruine)$/;
const LOW_VISIBILITY = /^Visibilité réduite/;
const GUSTS = /^Rafales/;

export const WEATHER_MAX_AGE_MS = 15 * 60 * 1000;
export const COLD_TEMP_C = 3;

/**
 * @param {{temp:number|null, rafales:number|null, issues:string[]}} weather  météo actuelle
 * @param {number} hour  heure locale (0-23)
 * @returns {{type:string, icon:string, color:string, message:string}}
 */
export function describeWeather(weather, hour) {
  const temp = weather?.temp == null ? NaN : Number(weather.temp);
  const issues = Array.isArray(weather?.issues) ? weather.issues : [];
  const has = (re) => issues.some((i) => re.test(i));
  const isNight = hour >= 20 || hour < 6;

  if (has(STORM)) {
    return { type: "storm", icon: "fa-cloud-bolt", color: "#f1c40f",
      message: "Orage en cours sur votre secteur. Évitez de rouler si possible." };
  }
  if (has(ICY)) {
    return { type: "ice", icon: "fa-snowflake", color: "#b3e5fc",
      message: "Neige, grêle ou verglas sur votre secteur. Route glissante : roulez très doucement." };
  }
  if (has(RAIN)) {
    return { type: "rain", icon: "fa-cloud-showers-heavy", color: "#00f2ff",
      message: "Pluie en cours. Chaussée glissante : augmentez vos distances de sécurité." };
  }
  if (has(LOW_VISIBILITY)) {
    return { type: "fog", icon: "fa-smog", color: "#cfd8dc",
      message: "Visibilité réduite (moins de 1 km). Allumez vos feux et réduisez votre vitesse." };
  }
  if (has(GUSTS)) {
    return { type: "wind", icon: "fa-wind", color: "#ffb703",
      message: `Rafales à ${Math.round(weather.rafales)} km/h. Prudence sur deux-roues.` };
  }
  if (Number.isFinite(temp) && temp <= COLD_TEMP_C) {
    return { type: "cold", icon: "fa-temperature-low", color: "#b3e5fc",
      message: `Il fait ${Math.round(temp)} °C : risque de verglas par endroits. Gants recommandés.` };
  }
  if (isNight) {
    return { type: "night", icon: "fa-moon", color: "#e099ff",
      message: "Trajet de nuit : vérifiez vos feux et portez un équipement visible." };
  }
  // Pas de soleil affiché : AROME PI ne donne pas la couverture nuageuse totale
  return { type: "clear", icon: "fa-circle-check", color: "#00e676",
    message: "Pas de pluie actuellement sur votre secteur. Bonne route !" };
}

/** Le conseil et les vrais chiffres : « Pluie en cours. … (12 °C, rafales 20 km/h) ». */
export function weatherSentence(weather, hour) {
  // Rafales : AROME PI (Météo-France) ne donne pas le vent moyen
  const chiffres = [weather.temp != null && `${weather.temp} °C`, weather.rafales != null && `rafales ${weather.rafales} km/h`].filter(Boolean);
  const { message } = describeWeather(weather, hour);
  return chiffres.length ? `${message} (${chiffres.join(", ")})` : message;
}

/** Faut-il (re)demander la météo ? Jamais récupérée, ou plus vieille que 15 minutes. */
export function weatherIsStale(weather, now = Date.now()) {
  return !weather || !Number.isFinite(weather.at) || now - weather.at > WEATHER_MAX_AGE_MS;
}
