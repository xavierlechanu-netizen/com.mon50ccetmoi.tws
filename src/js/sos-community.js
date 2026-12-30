import { db, auth, CONFIG, secureGetItem, secureSetItem } from './config.js';
import { registerAction } from './actionRegistry.js';
import { escapeHtml, safeId } from './html-escape.js';
import { sovereignRequest } from './sovereign.js';

// Alertes sur le serveur souverain (sovereign-core/server/live.js), relues toutes les 20 s
const SOS_POLL_MS = 20000;

// --- S.O.S COMMUNAUTAIRE ---
window.SosSystem = {
  sosMarkers: {},
  alertDistance: 10000, // 10 km
  lastAlertTime: 0, // Anti-spam

  init: function () {
    if (!window.session || !window.session.uid) return;

    // Prepare audio context for Siren
    try {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      this.audioCtx = new AudioContext();
    } catch (e) {}

    // Attendre que la carte et la position soient prêtes
    const checkDependencies = setInterval(() => {
      if (typeof map !== "undefined" && map && window.currentPosition) {
        clearInterval(checkDependencies);
        this.listenToAlerts();
      }
    }, 500);
  },

  playSiren: async function () {
    if (!this.audioCtx) return;
    try {
      if (this.audioCtx.state === "suspended") await this.audioCtx.resume();
      const osc = this.audioCtx.createOscillator();
      const gainNode = this.audioCtx.createGain();
      osc.type = "square";
      osc.frequency.setValueAtTime(400, this.audioCtx.currentTime);
      osc.frequency.linearRampToValueAtTime(
        800,
        this.audioCtx.currentTime + 0.3,
      );
      osc.frequency.linearRampToValueAtTime(
        400,
        this.audioCtx.currentTime + 0.6,
      );
      osc.connect(gainNode);
      gainNode.connect(this.audioCtx.destination);
      gainNode.gain.setValueAtTime(0.5, this.audioCtx.currentTime);
      gainNode.gain.exponentialRampToValueAtTime(
        0.01,
        this.audioCtx.currentTime + 1,
      );
      osc.start(this.audioCtx.currentTime);
      osc.stop(this.audioCtx.currentTime + 1);
    } catch (e) {
      console.warn("Audio Siren prevented:", e);
    }
  },

  listenToAlerts: function () {
    const refresh = async () => {
      const pos = window.currentPosition;
      if (!pos) return;
      let alerts;
      try {
        ({ alerts } = await sovereignRequest(`/sos-communaute?lat=${Number(pos.lat)}&lng=${Number(pos.lng)}`, { method: "GET" }));
      } catch (e) {
        return; // serveur muet ou pas de session : on garde les alertes affichées
      }
      const ids = new Set(alerts.map((a) => a.id));
      Object.keys(this.sosMarkers).filter((id) => !ids.has(id)).forEach((id) => this.removeAlert(id));
      alerts.forEach((a) => {
        this.handleAlert(a.id, a);
        if (a.mine) this.announceHelpers(a.id, a.helpers || []);
      });
    };
    this.refresh = refresh;
    refresh();
    setInterval(refresh, SOS_POLL_MS);
  },

  handleAlert: function (alertId, data) {
    if (!window.currentPosition || typeof google === "undefined") return;

    // Check distance
    const myPos = new google.maps.LatLng(
      window.currentPosition.lat,
      window.currentPosition.lng,
    );
    const sosPos = new google.maps.LatLng(data.lat, data.lng);
    const dist = google.maps.geometry.spherical.computeDistanceBetween(
      myPos,
      sosPos,
    );

    // approx à false : notre alerte, ou celle qu'on va aider ; elle reste à jour même au-delà de 10 km
    if (dist <= this.alertDistance || data.approx === false) {
      this.drawAlert(alertId, data);

      if (!this.sosMarkers[alertId]) return; // Par sécurité si drawAlert échoue

      // Si c'est nouveau et que ce n'est pas nous, on prévient vocalement
      if (!data.mine && !this.sosMarkers[alertId].warned) {
        this.sosMarkers[alertId].warned = true;
        const distKm = (dist / 1000).toFixed(1);
        this.playSiren();
        if (typeof speak === "function") {
          setTimeout(
            () =>
              speak(
                `Alerte SOS : Pilote en détresse à ${distKm} kilomètres.`,
              ),
            1000,
          );
        }
        alert(
          `🚨 SOS DÉTECTÉ 🚨\n\nUn pilote (${data.author}) a signalé une urgence : ${data.type}\nDistance : ${distKm} km.\nRegardez la carte !`,
        );
      }
    }
  },

  drawAlert: function (alertId, data) {
    if (!map) return;

    if (this.sosMarkers[alertId]) {
      this.sosMarkers[alertId].marker.setPosition({
        lat: data.lat,
        lng: data.lng,
      });
      this.sosMarkers[alertId].info.setContent(this.infoHtml(alertId, data));
      return;
    }

    // Define GyrophareOverlay if not defined yet
    if (!this.GyrophareOverlay) {
      this.GyrophareOverlay = class extends google.maps.OverlayView {
        constructor(position, alertId, sosSystemInstance) {
          super();
          this.position = position;
          this.alertId = alertId;
          this.sosSystemInstance = sosSystemInstance;
          this.div = document.createElement("div");
          this.div.className = "gyrophare-marker";
          // eslint-disable-next-line no-restricted-syntax
this.div.innerHTML = `
                        <div class="gyrophare-siren red"></div>
                        <div class="gyrophare-siren blue"></div>
                        <i class="fa-solid fa-triangle-exclamation"></i>
                    `;
        }
        onAdd() {
          this.getPanes().overlayMouseTarget.appendChild(this.div);
          google.maps.event.addDomListener(this.div, "click", () => {
            google.maps.event.trigger(this, "click");
          });
        }
        draw() {
          const projection = this.getProjection();
          if (!projection) return;
          const pos = projection.fromLatLngToDivPixel(this.position);
          if (pos) {
            this.div.style.left = pos.x + "px";
            this.div.style.top = pos.y + "px";
          }
        }
        onRemove() {
          if (this.div.parentNode) this.div.parentNode.removeChild(this.div);
        }
        setPosition(pos) {
          this.position = pos;
          this.draw();
        }
        getPosition() {
          return this.position;
        }
      };
    }

    const pos = new google.maps.LatLng(data.lat, data.lng);
    const m = new this.GyrophareOverlay(pos, alertId, this);
    m.setMap(map);

    const info = new google.maps.InfoWindow({ content: this.infoHtml(alertId, data) });

    m.addListener = function (eventName, handler) {
      google.maps.event.addListener(this, eventName, handler);
    };
    m.addListener("click", () => info.open(map, m));

    this.sosMarkers[alertId] = { marker: m, info, warned: false };
  },

  /** Bulle de l'alerte ; la position n'est exacte qu'après « J'arrive » (live.js). approx absent : API pas encore reconstruite. */
  infoHtml: function (alertId, data) {
    const action = data.mine
      ? `<button data-action="window.SosSystem.resolveAlert('${safeId(alertId)}')" style="background:green; color:white; border:none; padding:8px 15px; border-radius:20px; cursor:pointer; font-weight:bold; margin-top:10px;">Problème Résolu</button>`
      : data.approx === false
        ? `<p style="margin:5px 0; color:#000;">Position exacte. Le pilote sait que vous arrivez.</p>`
        : `${data.approx ? `<p style="margin:5px 0; color:#000;">Position à 1 km près. Elle devient exacte si vous venez aider ; le pilote verra votre pseudo.</p>` : ""}
           <button data-action="window.SosSystem.volunteerToHelp('${safeId(alertId)}')" style="background:#00d2ff; color:black; border:none; padding:8px 15px; border-radius:20px; cursor:pointer; font-weight:bold; margin-top:10px;">J'arrive pour aider !</button>`;
    return `<div style="color:red; font-family:'Outfit', sans-serif; text-align:center; padding:10px;">
                        <h3 style="margin:0; font-size:1.2rem;">🚨 S.O.S</h3>
                        <p style="margin:5px 0;"><b>Pilote :</b> ${escapeHtml(data.author)}</p>
                        <p style="margin:5px 0; color:#000;"><b>Problème :</b> ${escapeHtml(data.type)}</p>
                        ${action}
                      </div>`;
  },

  removeAlert: function (alertId) {
    if (this.sosMarkers[alertId]) {
      this.sosMarkers[alertId].marker.setMap(null);
      delete this.sosMarkers[alertId];
    }
  },

  showModal: function () {
    let modal = document.getElementById("sos-modal");
    if (!modal) {
      modal = document.createElement("div");
      modal.id = "sos-modal";
      modal.style.cssText =
        "position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(255,0,0,0.8);z-index:9999;display:flex;align-items:center;justify-content:center;backdrop-filter:blur(5px);";
      document.body.appendChild(modal);
    }

    // eslint-disable-next-line no-restricted-syntax
modal.innerHTML = `
            <div style="background:#111; border:2px solid #ff0000; border-radius:15px; padding:30px; width:90%; max-width:400px; text-align:center; color:white;">
                <h2 style="color:#ff0000; margin-bottom:20px; font-family:'Outfit', sans-serif;"><i class="fa-solid fa-triangle-exclamation"></i> LANCER UN S.O.S</h2>
                <p style="margin-bottom:20px;">Prévenez les pilotes autour de vous pour obtenir de l'aide.</p>
                <select id="sos-type" style="width:100%; padding:15px; margin-bottom:20px; background:#222; color:white; border:1px solid #ff0000; border-radius:10px; font-size:1.1rem;">
                    <option value="Panne d'essence">⛽ Panne d'essence</option>
                    <option value="Crevaison">🛞 Crevaison</option>
                    <option value="Casse Mécanique">🔧 Casse Mécanique (Courroie, Serrage...)</option>
                    <option value="Accident léger">🚑 Accident léger</option>
                </select>
                <button data-action="window.SosSystem.triggerAlert()" style="width:100%; background:#ff0000; color:white; border:none; padding:15px; border-radius:10px; font-weight:bold; font-size:1.2rem; cursor:pointer; margin-bottom:10px;">LANCER L'ALERTE</button>
                <button data-action="document.getElementById('sos-modal').style.display='none'" style="width:100%; background:transparent; color:#aaa; border:1px solid #aaa; padding:10px; border-radius:10px; cursor:pointer;">Annuler</button>
            </div>
        `;
    modal.style.display = "flex";
  },

  triggerAlert: async function () {
    if (!window.session || !window.currentPosition)
      return alert("Position GPS requise.");

    // Cooldown de 5 minutes
    const now = Date.now();
    if (now - this.lastAlertTime < 5 * 60 * 1000) {
      return alert("Veuillez patienter 5 minutes entre chaque alerte SOS.");
    }

    const type = document.getElementById("sos-type").value;

    try {
      const { lat, lng } = window.currentPosition;
      const { id } = await sovereignRequest("/sos-communaute", { method: "POST", body: { type, lat, lng } });
      this.lastAlertTime = Date.now();
      this.handleAlert(id, { id, type, lat, lng, author: window.session.username, mine: true });
      alert(
        "Alerte SOS envoyée ! Restez près de votre scooter, l'aide arrive.",
      );
      document.getElementById("sos-modal").style.display = "none";
      if (typeof speak === "function")
        speak("Alerte de détresse envoyée à la communauté.");
    } catch (e) {
      console.error(e);
      if (e.status === 403) {
        if (confirm(e.message + " En cas d'urgence, appelez le 112." + "\n\nOuvrir la page maintenant ?")) location.href = "age.html";
        return;
      }
      alert(e.status === 401 || e.status === 429 ? e.message : "Alerte non envoyée : réseau ou serveur injoignable. En cas d'urgence, appelez le 112.");
    }
  },

  resolveAlert: async function (alertId) {
    try {
      await sovereignRequest(`/sos-communaute/${encodeURIComponent(alertId)}/fin`, { method: "POST" });
      this.removeAlert(alertId);
      alert("S.O.S clôturé. Bon retour sur la route !");
    } catch (e) {
      console.error(e);
      alert(e.message || "Clôture impossible pour le moment.");
    }
  },

  volunteerToHelp: async function (alertId) {
    if (!window.session) return;
    try {
      await sovereignRequest(`/sos-communaute/${encodeURIComponent(alertId)}/aide`, { method: "POST" });
      if (this.refresh) await this.refresh();
      alert(
        "Merci ! Le pilote en détresse a été prévenu que vous êtes en route. Sa position exacte s'affiche sur la carte.",
      );
    } catch (e) {
      console.error(e);
      alert(e.message || "Erreur réseau.");
    }
  },

  /** Notre alerte : annonce chaque pilote qui vient d'annoncer son aide (une seule fois). */
  announceHelpers: function (alertId, helpers) {
    const entry = this.sosMarkers[alertId];
    if (!entry) return;
    entry.helpersSeen = entry.helpersSeen || new Set();
    helpers.filter((name) => !entry.helpersSeen.has(name)).forEach((name) => {
      entry.helpersSeen.add(name);
      if (typeof speak === "function") {
        speak(`Bonne nouvelle. ${name} est en route pour vous aider.`);
      }

      const toast = document.createElement("div");
      toast.style.cssText =
        "position:fixed;top:80px;left:50%;transform:translateX(-50%);background:rgba(0,210,255,0.9);color:#000;padding:15px 25px;border-radius:25px;z-index:99999;font-weight:bold;font-family:'Outfit', sans-serif;box-shadow:0 0 20px rgba(0,210,255,0.5);font-size:1.1rem;opacity:0;transition:opacity 0.3s;display:flex;align-items:center;gap:10px;";
      // eslint-disable-next-line no-restricted-syntax
      toast.innerHTML = `<span style="font-size:1.5rem;">🦸‍♂️ </span> <span><b>${escapeHtml(name)}</b> arrive pour vous aider !</span>`;
      document.body.appendChild(toast);

      setTimeout(() => {
        toast.style.opacity = "1";
      }, 100);
      setTimeout(() => {
        toast.style.opacity = "0";
        setTimeout(() => toast.remove(), 500);
      }, 8000);
    });
  },
};

document.addEventListener("DOMContentLoaded", () => {
  setTimeout(() => {
    window.SosSystem.init();
  }, 4000);
});
