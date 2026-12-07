import { onAuthChange } from './comptes.js';
import { initialsAvatar } from './avatar.js';
import { pointsSouverains } from './points.js';
import { sovereignProfile } from './sovereign.js';

/**
 * Gestion du Profil Utilisateur
 */

document.addEventListener("DOMContentLoaded", () => {
    // Éléments du DOM
    const nameEl = document.getElementById("profile-name");
    const avatarEl = document.getElementById("profile-avatar");
    const bvcEl = document.getElementById("profile-bvc");
    const brandSelect = document.getElementById("profile-brand");
    const modelInput = document.getElementById("profile-model");
    const vehicleLabel = document.getElementById("current-vehicle-label");
    const vehicleStatus = document.getElementById("profile-vehicle-status");

    function showVehicle(p) {
        brandSelect.value = p.brand || "";
        modelInput.value = p.model || "";
        vehicleLabel.textContent = [p.brand, p.model].filter(Boolean).join(" ") || "Non renseigné";
    }

    // Enregistré sur notre serveur ; « enregistré » seulement s'il l'a confirmé
    document.getElementById("profile-vehicle-save").addEventListener("click", async () => {
        vehicleStatus.textContent = "Enregistrement…";
        const saved = await sovereignProfile({ brand: brandSelect.value, model: modelInput.value.trim() });
        if (saved) showVehicle(saved);
        vehicleStatus.textContent = saved ? "✅ Véhicule enregistré." : "❌ Non enregistré. Vérifiez votre connexion, ou reconnectez-vous.";
    });

    // Attente de la session
    if (typeof firebase !== 'undefined' && firebase.auth) {
        onAuthChange((user) => {
            if (user) {
                // Remplir les infos de base
                nameEl.textContent = user.displayName || user.email.split('@')[0];
                if (user.photoURL) {
                    avatarEl.src = user.photoURL;
                } else {
                    avatarEl.src = initialsAvatar(nameEl.textContent, '#00f2ff'); // local, plus d'envoi à ui-avatars.com
                }

                loadUserProfile();
            } else {
                // Pas connecté, redirection
                window.location.href = "login.html";
            }
        });
    }

    function loadUserProfile() {
        sovereignProfile().then((p) => {
            if (!p) return;
            showVehicle(p);
            // Fondateur : seul le serveur le dit (compte créé avant le 26/11/2026)
            document.getElementById("badge-founder").classList.toggle("unlocked", p.founder === true);
        });
        // Points sur le serveur du VPS : le solde vient de lui (interrupteur CONFIG.BACKEND_MODE.points)
        if (pointsSouverains && pointsSouverains.possible() && bvcEl) {
            pointsSouverains.soldeEtHistorique(1)
                .then(({ balance }) => { bvcEl.textContent = `${balance} mon50cc`; })
                .catch((e) => console.warn("[Profil] Solde de points indisponible :", e && e.message));
        }
    }
});
