import { db, auth, CONFIG, secureGetItem, secureSetItem } from './config.js';
import { registerAction } from './actionRegistry.js';
import Moderation from './moderation.js';
import { isEmergency } from './nexus-brain-local.js';
import './garage-appointment.js';

/**
 * Nexus Atlas Chat Interface
 * Gère la fenêtre de discussion (réponses : nexus-atlas-gemini.js, nom gardé, plus rien de Google).
 */

window.NexusAtlasChat = {
    modalId: "nexus-atlas-chat-modal",
    chatContainerId: "nexus-atlas-chat-messages",
    inputFieldId: "nexus-atlas-chat-input",

    open: function() {
        const modal = document.getElementById(this.modalId);
        if (modal) {
            modal.style.display = "flex";
            
            // On affiche un message de bienvenue seulement s'il n'y a pas déjà de message
            const container = document.getElementById(this.chatContainerId);
            if (container && container.children.length === 0) {
                this.addMessage("Nexus Atlas", "Bonjour ! Je suis Nexus Atlas 4.0, votre copilote IA. Comment puis-je vous aider aujourd'hui ? (Mécanique, Itinéraire, Législation...)", "ai");
            }
            
            // Focus on input
            setTimeout(() => {
                const input = document.getElementById(this.inputFieldId);
                if (input) input.focus();
            }, 300);
        }
    },

    close: function() {
        const modal = document.getElementById(this.modalId);
        if (modal) modal.style.display = "none";
    },

    sendMessage: async function() {
        const input = document.getElementById(this.inputFieldId);
        const text = input.value.trim();
        if (!text) return;

        // Afficher message utilisateur
        this.addMessage("Vous", text, "user");
        input.value = "";

        // Afficher indicateur de frappe
        const typingId = this.addTypingIndicator();

        // 🛡️ Première barrière invisible : Détection de toxicité locale via Dictionnaire
        // Jamais pour une urgence : « putain j'ai eu un accident » doit passer
        const isToxic = !isEmergency(text) && Moderation.isProfane(text);

        if (isToxic) {
            setTimeout(() => {
                this.removeElement(typingId);
                this.addMessage("Nexus Atlas (Modération)", "Je détecte une anomalie dans votre langage. Notre communauté repose sur le respect mutuel. Considérez ceci comme un avertissement subtil avant l'application stricte de nos CGU.", "ai");
            }, 1000);
            return; // Bloque l'envoi au serveur
        }

        try {
            if (!window.NexusAtlasGemini) throw new Error("Nexus Atlas n'est pas encore chargé. Réessayez dans un instant.");
            
            const response = await window.NexusAtlasGemini.ask(text);
            this.removeElement(typingId);

            // Afficher la réponse (rendez-vous : elle dépend des garages du réseau, voir plus bas)
            if (response.reply && response.action !== "GARAGE_APPOINTMENT") {
                this.addMessage(response.isAIGenerated ? "Nexus Atlas (réponse d'IA)" : "Nexus Atlas", response.reply, "ai");
            }

            // Commande exécutée : le résultat (carte, stations, menu) est derrière le chat
            if (response.executed) {
                this.close();
                window.ScreenManager?.close();
                return;
            }

            if (response.action === "GARAGE_APPOINTMENT") {
                const { text: answer, card } = await window.GarageAppointment.reply(text);
                this.addMessage("Nexus Atlas", answer, "ai");
                const container = document.getElementById(this.chatContainerId);
                if (card && container) {
                    container.appendChild(card);
                    container.scrollTop = container.scrollHeight;
                }
                return;
            }

            // Idée d'amélioration repérée : rien n'est envoyé, on dit où l'écrire
            if (response.detectedSuggestion) {
                this.addMessage("Nexus Atlas (Boîte à Idées)", `💡 Bonne idée ! Je ne peux pas la transmettre moi-même : écrivez-la à contact@mon50ccetmoi.com.`, "ai");
            }

            if (response.action === "SOS") {
                // Compte à rebours annulable, comme le bouton SOS (il s'affiche par-dessus le chat)
                if (typeof window.triggerFallAlert === "function") window.triggerFallAlert(true);
                else alert("⚠️ URGENCE : Appeler le 112");
                if (response.distress && typeof window.showDistressHelp === "function") window.showDistressHelp();
            }

        } catch (err) {
            console.error(err);
            this.removeElement(typingId);
            const userFriendlyMsg = err.message ? `Erreur : ${err.message}` : "Erreur de connexion au serveur IA. Veuillez vérifier votre réseau.";
            this.addMessage("Système", userFriendlyMsg, "error");
        }
    },

    handleEnter: function(event) {
        if (event.key === "Enter") {
            this.sendMessage();
        }
    },

    addMessage: function(sender, text, type) {
        const container = document.getElementById(this.chatContainerId);
        if (!container) return;

        const msgDiv = document.createElement("div");
        msgDiv.style.marginBottom = "15px";
        msgDiv.style.padding = "12px 15px";
        msgDiv.style.borderRadius = "12px";
        msgDiv.style.maxWidth = "85%";
        msgDiv.style.animation = "fadeInUp 0.3s ease-out";
        msgDiv.style.wordWrap = "break-word";
        msgDiv.style.lineHeight = "1.5";
        msgDiv.style.display = "inline-block";
        msgDiv.style.clear = "both";

        const escapeHTML = (str) => String(str).replace(/[&<>'"]/g, 
            tag => ({
                '&': '&amp;',
                '<': '&lt;',
                '>': '&gt;',
                "'": '&#39;',
                '"': '&quot;'
            }[tag] || tag)
        );

        const safeSender = escapeHTML(sender);
        const safeText = escapeHTML(text);

        if (type === "user") {
            msgDiv.style.background = "rgba(0, 242, 255, 0.15)";
            msgDiv.style.border = "1px solid rgba(0, 242, 255, 0.4)";
            msgDiv.style.float = "right";
            // eslint-disable-next-line no-restricted-syntax
msgDiv.innerHTML = `<strong style="color: #00f2ff;">${safeSender}</strong><br/>${safeText}`;
        } else if (type === "ai") {
            msgDiv.style.background = "rgba(255, 255, 255, 0.05)";
            msgDiv.style.border = "1px solid rgba(255, 255, 255, 0.1)";
            msgDiv.style.float = "left";
            
            // Formatage basique (gras) — appliqué APRÈS échappement pour éviter XSS
            const formattedText = safeText.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
            
            // eslint-disable-next-line no-restricted-syntax
msgDiv.innerHTML = `<strong style="color: #ffd700;"><i class="fa-solid fa-microchip"></i> ${safeSender}</strong><br/>${formattedText}`;
        } else {
            msgDiv.style.background = "rgba(255, 0, 0, 0.1)";
            msgDiv.style.border = "1px solid rgba(255, 0, 0, 0.4)";
            msgDiv.style.float = "left";
            // eslint-disable-next-line no-restricted-syntax
msgDiv.innerHTML = `<strong style="color: #ff4444;">${safeSender}</strong><br/>${safeText}`;
        }

        const wrapper = document.createElement("div");
        wrapper.style.width = "100%";
        wrapper.appendChild(msgDiv);

        container.appendChild(wrapper);
        container.scrollTop = container.scrollHeight;
    },

    addTypingIndicator: function() {
        const container = document.getElementById(this.chatContainerId);
        if (!container) return null;

        const id = "typing-" + Date.now();
        const typingDiv = document.createElement("div");
        typingDiv.id = id;
        typingDiv.style.marginBottom = "15px";
        typingDiv.style.color = "#888";
        typingDiv.style.fontStyle = "italic";
        typingDiv.style.fontSize = "0.9rem";
        typingDiv.style.width = "100%";
        typingDiv.style.float = "left";
        // eslint-disable-next-line no-restricted-syntax
typingDiv.innerHTML = `<i class="fa-solid fa-circle-notch fa-spin"></i> Nexus Atlas réfléchit...`;
        
        container.appendChild(typingDiv);
        container.scrollTop = container.scrollHeight;
        return id;
    },

    removeElement: function(id) {
        const el = document.getElementById(id);
        if (el) el.remove();
    }
};
