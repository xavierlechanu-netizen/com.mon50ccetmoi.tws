import { db, auth, CONFIG, secureGetItem, secureSetItem } from './config.js';
import { registerAction } from './actionRegistry.js';

/* --- Nexus Atlas 4.0 PROPRIETARY NEURAL ENGINE --- */

window.NexusAtlasEngine = {
  context: {
    lastIntent: null,
    userMood: "neutral",
  },

  // Réponses dynamiques pour éviter l'effet "robot"
  responses: {
    ack: [
      "Bien reçu.",
      "Je m'en occupe.",
      "Analyse en cours.",
      "Compris, pilote.",
    ],
    search: [
      "Je lance la recherche.",
      "Recherche dans la base de données locale.",
      "Cartographie en cours.",
    ],
    error: [
      "Je n'ai pas compris cette instruction.",
      "Veuillez reformuler, pilote.",
      "Instruction non reconnue par mes protocoles.",
    ],
    jokes: [
      "Que fait un motard quand il a froid ? Il se rapproche du pot d'échappement.",
      "Pourquoi les motards sont-ils toujours heureux ? Parce qu'on ne peut pas pleurer avec un casque intégral.",
      "Quel est le comble pour un mécanicien scooter ? C'est de perdre la boule !",
    ],
  },

  getRandomResponse: function (type) {
    const arr = this.responses[type] || this.responses.ack;
    return arr[Math.floor(Math.random() * arr.length)];
  },

  speak: function (text) {
    if (typeof window.speak === "function") {
      window.speak(text);
    } else if ("speechSynthesis" in window) {
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = "fr-FR";
      utterance.pitch = 0.9; // Voix légèrement plus grave
      utterance.rate = 1.05; // Rythme naturel mais réactif
      window.speechSynthesis.speak(utterance);
    } else {
    }
  },

  // Une vraie question (« quand vidanger… ? ») va aux réponses de Nexus, pas à une commande.
  // La météo, les prix, les stations, le guidage et « mes statistiques » restent des commandes.
  processQuery: function (transcript) {
    const result = this.detectIntent(transcript);
    const q = transcript.toLowerCase().trim();
    const question = /^(comment|pourquoi|quand|[àa] quoi|que faire|quel(le)?s?)(?!\p{L})/u.test(q) &&
      !/météo|quel temps|prix|moins cher|station|quels? (est|sont) (mon|mes)/.test(q);
    if (question && !["EMERGENCY_CALL", "NAVIGATE_TO", "GO_HOME", "JOKE", "IDENTITY", "DRUGS_WARNING"].includes(result.action)) {
      return { action: "UNKNOWN", reply: this.getRandomResponse("error") };
    }
    return result;
  },

  detectIntent: function (transcript) {
    // « 2 temps » / « 4 temps » désigne un moteur, pas la météo.
    const t = transcript.toLowerCase().replace(/([24]|deux|quatre)[ -]?temps/g, "$1T");

    // 1. Détection d'intentions complexes (Intent Parsing)

    // Appel d'Urgence / SOS
    if (
      this.matchAny(t, [
        "urgence",
        "accident grave",
        "secours",
        "police",
        "samu",
        "pompier",
        "pompiers",
        "aide-moi",
      ])
    ) {
      return {
        action: "EMERGENCY_CALL",
        reply: `Attention. Mode urgence activé. Je prépare l'appel aux services de secours.`,
      };
    }
    // Comparaison Carburant
    else if (
      this.matchAny(t, ["essence", "carburant", "plein", "station", "sec"]) &&
      this.matchAny(t, ["moins cher", "prix", "compare", "où"])
    ) {
      return {
        action: "COMPARE_GAS_PRICES",
        reply: `Analyse des prix du carburant dans un rayon de 3 kilomètres en cours.`,
      };
    } else if (this.matchAny(t, ["essence", "station", "carburant", "sec"])) {
      return {
        action: "COMPARE_GAS_PRICES",
        reply: `${this.getRandomResponse("search")} J'affiche le radar communautaire des prix du carburant.`,
      };
    }
    // Navigation Spécifique
    else if (
      this.matchAny(t, [
        "emmène-moi",
        "itinéraire vers",
        "aller à",
        "guidage vers",
      ])
    ) {
      // Extraction basique de la destination
      let destination = "votre destination";
      const navKeywords = ["vers", "à "];
      for (const kw of navKeywords) {
        if (t.includes(kw)) {
          destination = t.split(kw)[1].trim();
          break;
        }
      }
      return {
        action: "NAVIGATE_TO",
        payload: destination,
        reply: `Calcul de l'itinéraire optimal vers ${destination}.`,
      };
    }
    // Maison
    else if (this.matchAny(t, ["maison", "domicile", "rentrer", "retour"])) {
      return {
        action: "GO_HOME",
        reply: `Calcul du trajet vers votre domicile. ${this.getRandomResponse("ack")}`,
      };
    }
    // Signalements (Dangers / Animaux / Police)
    else if (this.matchAny(t, ["accident", "danger", "obstacle", "travaux"])) {
      return {
        action: "REPORT_HAZARD",
        reply: `Rien n'est encore envoyé : touchez le type de danger dans le menu pour le signaler.`,
      };
    } else if (
      this.matchAny(t, ["animal", "animaux", "biche", "sanglier", "chien"])
    ) {
      return {
        action: "REPORT_ANIMAL",
        reply: `Soyez prudent. Rien n'est encore envoyé : touchez l'animal dans le menu pour le signaler.`,
      };
    } else if (this.matchAny(t, ["radar", "flics", "contrôle", "police"])) {
      return {
        action: "REPORT_POLICE",
        reply: `Rien n'est encore envoyé : choisissez dans le menu des signalements.`,
      };
    }
    // Social
    else if (
      this.matchAny(t, [
        "meute",
        "amis",
        "social",
        "radar social",
        "pilotes",
        "motards",
      ])
    ) {
      return {
        action: "SOCIAL_RADAR",
        reply: `Activation du balayage social. Recherche de pilotes alliés dans le secteur.`,
      };
    }
    // Diagnostic Moto
    else if (
      this.matchAny(t, [
        "diagnostic",
        "état",
        "santé",
        "mécanique",
        "panne",
        "moteur",
      ])
    ) {
      return {
        action: "AI_DIAGNOSTIC",
        reply: `J'ouvre le panneau de télémétrie prédictive de votre engin.`,
      };
    }
    // Météo
    else if (
      this.matchAny(t, [
        "météo",
        "temps",
        "pluie",
        "pleuvoir",
        "froid",
        "chaud",
      ])
    ) {
      return {
        action: "WEATHER_CHECK",
        reply: `Je vérifie les conditions météorologiques sur votre parcours actuel.`,
      };
    }
    // Profil
    else if (
      this.matchAny(t, [
        "mon score",
        "mon profil",
        "mes points",
        "mes statistiques",
      ])
    ) {
      return {
        action: "OPEN_PROFILE",
        reply: `Affichage de vos statistiques et de votre profil de pilote.`,
      };
    }
    // Statistiques de l'application
    else if (
      this.matchAny(t, [
        "combien d'utilisateurs",
        "statistiques",
        "téléchargements",
        "audience",
        "pays",
      ])
    ) {
      return {
        action: "APP_STATS",
        reply: `D'après mes dernières analyses en date du 4 juillet 2026, l'application compte 4 installations uniques. 3 pilotes sont en France, et nous avons 1 pilote en Indonésie.`,
      };
    }
    // Publication Facebook (Admin uniquement)
    else if (this.matchAny(t, ["publie sur facebook", "poster sur facebook", "facebook", "réseaux sociaux", "post facebook"])) {
      let content = t;
      ["publie sur facebook", "poster sur facebook", "poste sur facebook"].forEach(kw => {
        if (t.includes(kw)) content = t.split(kw)[1]?.trim() || t;
      });
      return {
        action: "FACEBOOK_POST",
        payload: content,
        reply: `Je prépare la publication sur la Page Facebook mon50ccetmoi.`
      };
    }
    // Identité / Blague
    else if (this.matchAny(t, ["blague", "humour", "fais-moi rire"])) {
      return { action: "JOKE", reply: this.getRandomResponse("jokes") };
    } else if (
      this.matchAny(t, [
        "qui es-tu",
        "ton nom",
        "t'appelles",
        "que sais-tu faire",
      ])
    ) {
      return {
        action: "IDENTITY",
        reply: `Je suis Nexus Atlas, l'intelligence artificielle de Mon 50cc et Moi. Je suis connecté à votre télémétrie, au réseau communautaire et prêt à vous assister sur la route.`,
      };
    } else if (
      this.matchAny(t, [
        "drogue",
        "stupéfiant",
        "stupéfiants",
        "positif",
        "fumé",
        "joint",
        "cannabis",
        "thc",
        "dépistage",
        "test",
      ])
    ) {
      return {
        action: "DRUGS_WARNING",
        reply: `Conduire sous l'emprise de stupéfiants avec un BSR ou Permis AM est un délit grave. Pour une première infraction, vous risquez jusqu'à 4500 euros d'amende, 2 ans de prison, l'immobilisation ou la confiscation de votre scooter, et la suspension de votre permis AM. Bien qu'il n'y ait pas de perte de points sur le BSR, les sanctions pénales sont très lourdes.`,
      };
    } else {
      return { action: "UNKNOWN", reply: this.getRandomResponse("error") };
    }
  },

  // Mot entier (« danger » ne doit pas se lire dans « vidanger »), pluriel en s accepté
  matchAny: function (text, keywords) {
    return keywords.some((kw) => new RegExp(`(?<![\\p{L}\\p{N}])${kw}s?(?![\\p{L}\\p{N}])`, "u").test(text));
  },

  executeAction: function (result) {
    // Retour visuel (si disponible dans le DOM)
    const nexusAtlasFeedback = document.getElementById("nexus-atlas-feedback-text");
    if (nexusAtlasFeedback) {
      nexusAtlasFeedback.innerText = result.reply;
      nexusAtlasFeedback.classList.add("visible");
      setTimeout(() => nexusAtlasFeedback.classList.remove("visible"), 5000);
    }

    if (result.reply) {
      this.speak(result.reply);
    }

    switch (result.action) {
      case "EMERGENCY_CALL":
        // Compte à rebours annulable, comme le bouton SOS
        if (typeof window.triggerFallAlert === "function") window.triggerFallAlert(true);
        else alert("⚠️ URGENCE : Appeler le 112");
        break;
      case "COMPARE_GAS_PRICES":
        if (typeof window.CommunityGas === "object") {
          window.CommunityGas.compareAndShow();
        }
        break;
      case "NAVIGATE_TO":
        if (document.getElementById("route-search"))
          document.getElementById("route-search").value = result.payload;
        if (typeof window.searchDestination === "function")
          window.searchDestination();
        break;
      case "GO_HOME":
        if (document.getElementById("route-search"))
          document.getElementById("route-search").value = "Domicile";
        if (typeof window.searchDestination === "function")
          window.searchDestination();
        break;
      case "REPORT_HAZARD":
      case "REPORT_ANIMAL":
      case "REPORT_POLICE":
        // Le pilote choisit et envoie lui-même : un mot entendu de travers ne doit rien publier
        if (document.getElementById("hazard-options")?.classList.contains("hidden")) window.toggleHazardMenu?.();
        break;
      case "SOCIAL_RADAR":
        if (typeof window.toggleSocialRadar === "function")
          window.toggleSocialRadar();
        break;
      case "AI_DIAGNOSTIC":
        const modal = document.getElementById("ai-diagnostic-modal");
        if (modal) {
          modal.classList.remove("hidden");
          if (window.PredictiveMeca) window.PredictiveMeca.updateDashboardUI();
        }
        break;
      case "WEATHER_CHECK":
        if (typeof window.showWeatherWidget === "function")
          window.showWeatherWidget();
        break;
      case "OPEN_PROFILE":
        if (typeof window.openProfile === "function") window.openProfile();
        else window.location.href = "profile.html";
        break;
      case "FACEBOOK_POST":
        if (window.NexusAtlasFacebook) {
          window.NexusAtlasFacebook.publishToFacebook(result.payload)
            .then(() => this.speak("Publication Facebook réussie."))
            .catch(e => this.speak("Échec de la publication : " + e.message));
        }
        break;
      case "DRUGS_WARNING":
        console.warn(
          "[Nexus Atlas 4.0] Prévention stupéfiants déclenchée.",
        );
        break;
    }
  },
};

window.initVoiceAI = function () {
  const SpeechRecognition =
    window.SpeechRecognition || window.webkitSpeechRecognition;

  if (!SpeechRecognition) {
    console.warn("Reconnaissance vocale non supportée sur ce navigateur.");
    return;
  }

  window.voiceAI = new SpeechRecognition();
  window.voiceAI.continuous = true;
  window.voiceAI.interimResults = false;
  window.voiceAI.lang = "fr-FR";

  window.voiceAI.onstart = function () {
    const micIcon = document.getElementById("nexus-atlas-mic-icon");
    if (micIcon) {
      micIcon.style.color = "#00d2ff"; // Couleur UI Gemini/IA
      micIcon.classList.add("fa-fade");
      micIcon.style.transform = "scale(1.2)";
    }
  };

  window.voiceAI.onresult = function (event) {
    const current = event.resultIndex;
    const transcript = event.results[current][0].transcript.toLowerCase();

    // Feedback utilisateur
    const nexusAtlasFeedback = document.getElementById("nexus-atlas-feedback-text");
    if (
      nexusAtlasFeedback &&
      !transcript.includes("oracle") &&
      !transcript.includes("système") &&
      !transcript.includes("nexus-atlas")
    ) {
      nexusAtlasFeedback.innerText = "Vous : " + transcript;
      nexusAtlasFeedback.classList.add("visible");
    }

    // Si le mot clé de réveil est utilisé
    if (
      transcript.includes("oracle") ||
      transcript.includes("système") ||
      transcript.includes("nexus-atlas")
    ) {
      // Extraction de la commande après le mot clé pour plus de précision
      let command = transcript;
      ["oracle", "système", "nexus-atlas"].forEach((kw) => {
        if (transcript.includes(kw)) {
          command = transcript.split(kw)[1].trim() || transcript;
        }
      });

      // Si la commande est vide après "nexus-atlas"
      if (command.length < 2) {
        window.NexusAtlasEngine.speak("À vos ordres, {pseudo}.");
        return;
      }

      const result = window.NexusAtlasEngine.processQuery(command);
      window.NexusAtlasEngine.executeAction(result);
    }
  };

  window.voiceAI.onerror = function (event) {
    if (event.error === 'not-allowed' || event.error === 'service-not-allowed' || event.error === 'audio-capture') {
      window.voiceAI.permissionDenied = true;
      const nexusAtlasFeedback = document.getElementById("nexus-atlas-feedback-text");
      if (nexusAtlasFeedback) {
        nexusAtlasFeedback.innerText = "Accès au microphone refusé. Fonction vocale désactivée.";
        nexusAtlasFeedback.classList.add("visible");
        setTimeout(() => nexusAtlasFeedback.classList.remove("visible"), 5000);
      }
    } else {
      console.warn("[Nexus Atlas 4.0] Erreur micro : ", event.error);
    }
    const micIcon = document.getElementById("nexus-atlas-mic-icon");
    if (micIcon) {
      micIcon.style.color = "#ff0055";
      micIcon.classList.remove("fa-fade");
      micIcon.style.transform = "scale(1)";
    }
  };

  window.voiceAI.onend = function () {
    const micIcon = document.getElementById("nexus-atlas-mic-icon");
    if (micIcon) {
      micIcon.style.transform = "scale(1)";
      micIcon.classList.remove("fa-fade");
      micIcon.style.color = "";
    }

    if (window.voiceAI.permissionDenied) {
      return; // Ne pas réessayer si la permission est refusée
    }

    setTimeout(() => {
      try {
        window.voiceAI.start();
      } catch (e) {}
    }, 2000);
  };

  try {
    window.voiceAI.start();
  } catch (e) {
    console.error("Impossible de démarrer l'IA vocale : ", e);
  }
};

document.addEventListener("DOMContentLoaded", () => {
  setTimeout(() => {
    if (
      localStorage.getItem("cnil_consent") === "true" &&
      localStorage.getItem("cnil_mic") !== "false"
    ) {
      window.initVoiceAI();
    }
  }, 5000);
});
