import { db, auth, CONFIG, secureGetItem, secureSetItem } from './config.js';
import { registerAction } from './actionRegistry.js';

/**
 * MECA-WIZARD v2.0 - DeepTech AI Mechanic
 * Analyse Acoustique réelle via Web Audio API & Intégration Revolut Checkout
 */

window.MecaWizard = {
  audioCtx: null,
  analyser: null,
  microphone: null,
  animationId: null,

  // 1. Calculateur de mélange
  calculateMix: function (liters, percent) {
    if (!liters || !percent) return 0;
    const oilMl = liters * 1000 * (percent / 100);
    return Math.round(oilMl);
  },

  // 2. Analyse Acoustique (Microphone Réel)
  startAcousticAnalysis: async function () {
    if (!window.session) {
      alert("Veuillez vous connecter pour utiliser Meca Wizard.");
      return;
    }

    const modal = document.getElementById("meca-result-modal");
    if (modal) modal.classList.remove("hidden");

    const resultDiv = document.getElementById("meca-result");
    if (!resultDiv) return;

    // eslint-disable-next-line no-restricted-syntax
resultDiv.innerHTML = `
            <div class="glassmorphism biometric-scan" style="padding:20px; text-align:center;">
                <i class="fa-solid fa-microphone-lines fa-beat" style="font-size:2rem; color:var(--neon-blue);"></i>
                <p style="margin-top:15px; font-weight:bold;">INITIALISATION DU STÉTHOSCOPE IA...</p>
                <p style="font-size:0.8rem; color:#ccc;">Demande d'accès au microphone...</p>
            </div>
        `;

    try {
      // Accès au microphone
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: false,
      });

      // Initialisation Web Audio API
      if (!this.audioCtx) {
        this.audioCtx = new (
          window.AudioContext || window.webkitAudioContext
        )();
      }
      if (this.audioCtx.state === "suspended") {
        await this.audioCtx.resume();
      }

      this.microphone = this.audioCtx.createMediaStreamSource(stream);
      this.analyser = this.audioCtx.createAnalyser();
      this.analyser.fftSize = 256;
      this.microphone.connect(this.analyser);

      speak(
        "Accès au microphone autorisé. Démarrez le moteur et donnez un coup de gaz franc.",
      );

      // Affichage de l'oscilloscope
      // eslint-disable-next-line no-restricted-syntax
resultDiv.innerHTML = `
                <div class="glassmorphism" style="padding:20px; text-align:center;">
                    <h4 style="color:var(--accent);"><i class="fa-solid fa-wave-square"></i> ANALYSE EN COURS</h4>
                    <canvas id="audio-canvas" width="280" height="100" style="background:#0a0a0a; border-radius:8px; margin:15px 0; border: 1px solid var(--accent);"></canvas>
                    <p style="font-size:0.8rem; color:#888;">Analyse de la signature fréquentielle (FFT)...</p>
                </div>
            `;

      this.drawOscilloscope();

      // Mesures réelles pendant l'enregistrement : énergie par fréquence et niveau maximal
      const bins = new Uint8Array(this.analyser.frequencyBinCount);
      const energy = new Array(bins.length).fill(0);
      let peak = 0;
      const sampler = setInterval(() => {
        this.analyser.getByteFrequencyData(bins);
        bins.forEach((v, i) => {
          energy[i] += v;
          if (v > peak) peak = v;
        });
      }, 100);

      // Arrêt de l'analyse après 6 secondes
      setTimeout(() => {
        clearInterval(sampler);
        let best = 1; // on ignore la composante continue (case 0)
        for (let i = 2; i < energy.length; i++) if (energy[i] > energy[best]) best = i;
        this.lastMeasure = {
          dominantHz: Math.round((best * this.audioCtx.sampleRate) / this.analyser.fftSize),
          levelPct: Math.round((peak / 255) * 100),
        };
        this.stopAnalysis(stream);
        this.showDiagnosticReport(resultDiv);
      }, 6000);
    } catch (err) {
      console.error("Erreur Micro:", err);
      // eslint-disable-next-line no-restricted-syntax
resultDiv.innerHTML = `
                <div class="glassmorphism" style="padding:20px; border-left:4px solid #dc3545;">
                    <h4 style="color:#dc3545;">ERREUR MICROPHONE</h4>
                    <p style="font-size:0.9rem; margin-top:10px;">Impossible d'accéder au microphone. Veuillez vérifier vos autorisations.</p>
                </div>
            `;
      speak("Erreur. L'accès au microphone a été refusé.");
    }
  },

  drawOscilloscope: function () {
    const canvas = document.getElementById("audio-canvas");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const bufferLength = this.analyser.frequencyBinCount;
    const dataArray = new Uint8Array(bufferLength);

    const draw = () => {
      this.animationId = requestAnimationFrame(draw);
      this.analyser.getByteFrequencyData(dataArray);

      ctx.fillStyle = "#0a0a0a";
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      const barWidth = (canvas.width / bufferLength) * 2.5;
      let barHeight;
      let x = 0;

      for (let i = 0; i < bufferLength; i++) {
        barHeight = dataArray[i] / 2.5;
        ctx.fillStyle = "rgb(" + (barHeight + 100) + ", 255, 255)"; // Couleur cyan/bleue
        ctx.fillRect(x, canvas.height - barHeight, barWidth, barHeight);
        x += barWidth + 1;
      }
    };
    draw();
  },

  stopAnalysis: function (stream) {
    if (this.animationId) cancelAnimationFrame(this.animationId);
    if (stream) stream.getTracks().forEach((track) => track.stop());
    if (this.microphone) this.microphone.disconnect();
  },

  // Résultat honnête de l'analyse acoustique (corrigé le 7/11/2026).
  // Avant : le « diagnostic basique » annonçait toujours une anomalie, et le « rapport expert »
  // (payé 50 points) tirait une panne au hasard parmi 4, sans lien avec le son enregistré.
  // L'application ne sait pas encore identifier une panne au son : elle affiche ce qu'elle a
  // réellement mesuré et ne fait plus rien payer.
  showDiagnosticReport: function (container) {
    const m = this.lastMeasure;
    const measured = m && m.levelPct > 0;
    speak("Analyse terminée. Rapport basique disponible.");

    const wrap = document.createElement("div");
    wrap.className = "glassmorphism";
    wrap.style.cssText = "padding:20px; border-left:4px solid var(--accent);";
    const title = document.createElement("h4");
    title.style.color = "var(--accent)";
    title.textContent = "ANALYSE DU SON DU MOTEUR";
    const result = document.createElement("p");
    result.style.cssText = "font-size:0.9rem; margin-top:10px; color:#fff;";
    result.textContent = measured
      ? `Son enregistré : fréquence dominante ${m.dominantHz} Hz, niveau maximal ${m.levelPct} % de la capacité du micro.`
      : "Aucun son exploitable n'a été capté. Rapprochez le téléphone du moteur et recommencez.";
    const limit = document.createElement("p");
    limit.style.cssText = "font-size:0.8rem; color:#aaa; margin-top:10px;";
    limit.textContent =
      "Le diagnostic automatique des pannes à partir du son n'est pas encore disponible : " +
      "ces mesures ne permettent pas d'identifier une panne. En cas de bruit inhabituel, faites écouter votre moteur à un garage.";
    wrap.append(title, result, limit);
    container.replaceChildren(wrap);
  },

  // Anciens points d'entrée du « rapport expert » payant : redirigés vers le résultat honnête.
  payWithBVC: function () {
    const container = document.getElementById("meca-result");
    if (container) this.showDiagnosticReport(container);
  },

  showExpertReport: function () {
    const container = document.getElementById("meca-result");
    if (container) this.showDiagnosticReport(container);
  },
};
