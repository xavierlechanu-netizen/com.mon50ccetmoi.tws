import { db, auth, CONFIG, secureGetItem, secureSetItem } from './config.js';
import { registerAction } from './actionRegistry.js';
import { escapeHtml } from './html-escape.js';
import { distanceMeters } from './geo-math.js';

﻿/* --- COMMUNITY GAS RADAR (OpenData Gouv + Firebase) --- */

const GAS_RADIUS_KM = 30;

/** À voix haute, et à l'écran si le pilote est à l'arrêt : sinon un échec passerait inaperçu. */
function tell(message) {
  if (typeof speak === "function") speak(message);
  if (!window.isRiding) alert(message);
}

window.CommunityGas = {
  stations: [],

  compareAndShow: function () {
    if (typeof speak === "function")
      speak(
        "Connexion au flux Open Data du gouvernement et récupération des prix en temps réel.",
      );

    // Position déjà suivie par l'appli : une 2e demande au téléphone peut rester sans réponse
    const pos = window.currentPosition;
    if (pos && Number.isFinite(pos.lat) && Number.isFinite(pos.lng)) return this.fetchGovData(pos.lat, pos.lng);

    const withoutGps = () => tell("Position GPS indisponible : impossible de chercher les pompes autour de vous.");
    if (!navigator.geolocation) return withoutGps();
    navigator.geolocation.getCurrentPosition(
      (position) => this.fetchGovData(position.coords.latitude, position.coords.longitude),
      (error) => {
        console.warn("Erreur GPS:", error);
        withoutGps();
      },
      { timeout: 10000 },
    );
  },

  fetchGovData: async function (lat, lon) {
    try {
      // API du Gouvernement Français : les 20 stations les plus proches, jusqu'à 30 km
      // Position arrondie à environ 100 m : suffisant pour trier les stations proches
      const point = `geom'POINT(${lon.toFixed(3)} ${lat.toFixed(3)})'`;
      const url = `https://data.economie.gouv.fr/api/explore/v2.1/catalog/datasets/prix-des-carburants-en-france-flux-instantane-v2/records?where=within_distance(geom, ${point}, ${GAS_RADIUS_KM}km)&order_by=distance(geom, ${point})&limit=20`;
      const response = await fetch(url);
      if (!response.ok) throw new Error("Erreur API Gouvernementale");

      const data = await response.json();
      this.processGovData(data.results, lat, lon);
    } catch (e) {
      console.error(e);
      tell("Impossible de contacter le serveur gouvernemental. Veuillez réessayer plus tard.");
    }
  },

  // Distance en kilomètres
  calculateDistance: function (lat1, lon1, lat2, lon2) {
    return distanceMeters(lat1, lon1, lat2, lon2) / 1000;
  },

  processGovData: function (records, myLat, myLon) {
    this.stations = [];

    if (!records || records.length === 0) {
      tell(`Je ne trouve aucune station service répertoriée dans un rayon de ${GAS_RADIUS_KM} kilomètres.`);
      return;
    }

    records.forEach((record) => {
      if (!record.geom || !record.geom.lat || !record.geom.lon) return;

      const dist = this.calculateDistance(
        myLat,
        myLon,
        record.geom.lat,
        record.geom.lon,
      );

      // Le flux officiel liste les prix sous format JSON array ou chaîne XML parsée.
      // On extrait SP98 et E10 (s'ils existent)
      let sp98 = null;
      let e10 = null;

      // Parsing des prix (Le format dépend du flux, généralement record.prix est un array d'objets)
      try {
        let rawPrix = record.prix;
        if (typeof rawPrix === "string") rawPrix = JSON.parse(rawPrix);
        if (Array.isArray(rawPrix)) {
          rawPrix.forEach((p) => {
            if (p["@nom"] === "SP98") sp98 = parseFloat(p["@valeur"]);
            if (p["@nom"] === "E10") e10 = parseFloat(p["@valeur"]);
          });
        }
      } catch (e) {
        console.warn("Erreur parsing prix pour station", record.id);
      }

      // Si le flux v2 extrait directement les prix en colonnes
      if (record.sp98_prix) sp98 = parseFloat(record.sp98_prix);
      if (record.e10_prix) e10 = parseFloat(record.e10_prix);

      if (sp98 || e10) {
        this.stations.push({
          id: record.id,
          name: record.adresse
            ? record.adresse
            : record.ville || "Station Inconnue",
          distance: dist,
          brand: record.ville || "Local",
          prices: {
            SP98: sp98
              ? {
                  price: sp98,
                  updatedAt: record.maj || new Date().toISOString(),
                  updatedBy: "Data Gouv",
                }
              : null,
            E10: e10
              ? {
                  price: e10,
                  updatedAt: record.maj || new Date().toISOString(),
                  updatedBy: "Data Gouv",
                }
              : null,
          },
        });
      }
    });

    if (this.stations.length === 0) {
      tell(`Aucune station avec du SP98 ou de l'E10 dans un rayon de ${GAS_RADIUS_KM} kilomètres.`);
      return;
    }

    this.stations.sort((a, b) => a.distance - b.distance);

    let bestStation = null;
    let warningStation = null;
    let bestPrice = 999;

    this.stations.forEach((station) => {
      if (station.prices["SP98"]) {
        if (station.prices["SP98"].price < bestPrice) {
          bestPrice = station.prices["SP98"].price;
          bestStation = station;
        }
      } else if (station.prices["E10"] && !warningStation) {
        // Première station qui n'a que du E10
        warningStation = station;
      }
    });

    // Préparation du message vocal
    let voiceMessage = "";
    if (bestStation) {
      voiceMessage += `La station à ${bestStation.distance.toFixed(1)} kilomètres est la moins chère avec le Sans Plomb 98 à ${bestStation.prices["SP98"].price.toFixed(2)} euros. `;
    }

    if (warningStation) {
      voiceMessage += `La station à ${warningStation.distance.toFixed(1)} kilomètres affiche du E 10, pas de Sans Plomb 98 : vérifiez dans votre manuel que votre moteur accepte le E 10. `;
    }

    if (typeof speak === "function" && voiceMessage !== "") speak(voiceMessage);

    this.renderHUD(this.stations.slice(0, 3)); // Afficher le top 3
  },

  renderHUD: function (nearbyStations) {
    let hud = document.getElementById("community-gas-hud");
    if (!hud) return;

    const listContainer = document.getElementById("gas-stations-list");
    // eslint-disable-next-line no-restricted-syntax
listContainer.innerHTML = "";

    nearbyStations.forEach((station) => {
      const hasSP98 = !!station.prices["SP98"];
      const price = hasSP98
        ? station.prices["SP98"].price.toFixed(3)
        : station.prices["E10"]
          ? station.prices["E10"].price.toFixed(3)
          : "--";
      const fuelName = hasSP98 ? "SP98" : "E10";
      const statusClass = hasSP98 ? "gas-safe" : "gas-danger";
      const statusIcon = hasSP98 ? "fa-check-circle" : "fa-circle-info";
      const statusText = hasSP98 ? "SP98 affiché" : "Voir votre manuel";

      const card = document.createElement("div");
      card.className = `gas-station-card ${statusClass}`;
      // eslint-disable-next-line no-restricted-syntax
card.innerHTML = `
                <div class="gas-header">
                    <h4><i class="fa-solid fa-gas-pump"></i> ${escapeHtml(station.name)}</h4>
                    <span class="gas-distance">${station.distance.toFixed(1)} km</span>
                </div>
                <div class="gas-body">
                    <div class="gas-price-block">
                        <span class="gas-type">${fuelName}</span>
                        <span class="gas-price">${price} €</span>
                    </div>
                    <div class="gas-status">
                        <i class="fa-solid ${statusIcon}"></i> ${statusText}
                    </div>
                </div>
            `;
      listContainer.appendChild(card);
    });

    // Les prix viennent de l'État : un prix faux se signale chez lui. DOMPurify retire target, donc pas d'innerHTML
    const report = document.createElement("a");
    report.href = "https://www.prix-carburants.gouv.fr/contact/";
    report.target = "_blank";
    report.rel = "noopener";
    report.style.cssText = "display:block;padding:10px;text-align:center;color:#ffb703;";
    report.textContent = "Prix différent à la pompe ? Signale-le sur le site de l'État";
    listContainer.appendChild(report);

    hud.classList.remove("hidden");
  },
};
