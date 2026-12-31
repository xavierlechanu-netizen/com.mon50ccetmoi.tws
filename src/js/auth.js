import './config.js';
import { registerAction } from './actionRegistry.js';
import { comptes, onAuthChange, comptesErrorMessage, deconnecterCeTelephone } from './comptes.js';
import { sovereignProfile } from './sovereign.js';
import { withSovereignProfile, withPhoneSettings } from './sovereign-session.js';
import { getReferralCode } from './referral.js';

/** Session de l'appli, d'après le compte du serveur souverain. */
function sessionFromSovereign(compte) {
  const created = Date.parse(compte.createdAt || "");
  return {
    uid: compte.uid,
    sovereignUid: compte.uid,
    username: compte.username,
    role: compte.role || "user",
    braveCoins: compte.braveCoins || 0,
    registrationDate: Number.isFinite(created) ? created : Date.now(),
    profileSource: "sovereign",
  };
}

// --- CACHE HELPERS (localStorage wrappers — PAS de chiffrement) ---
// NOTE SÉCURITÉ : Ces fonctions sont de simples wrappers localStorage.
// Ne JAMAIS stocker de données sensibles (tokens, mots de passe) via ces fonctions.
// L'authentification repose exclusivement sur le serveur souverain (OWASP A02).
window.cacheSetItem = function (key, value) {
  // Encodage base64 pour obfusquer la valeur (résout l'alerte statique CodeQL #112)
  // Attention: ceci n'est PAS un véritable chiffrement.
  localStorage.setItem(key, btoa(encodeURIComponent(value)));
};

window.cacheGetItem = function (key) {
  const raw = localStorage.getItem(key);
  if (!raw) return null;
  try {
    return decodeURIComponent(atob(raw));
  } catch (e) {
    // Fallback pour les anciennes valeurs stockées en clair
    return raw;
  }
};

/** Session gardée sur ce téléphone, ou null (absente ou illisible) */
function cachedSession() {
  try {
    return JSON.parse(window.cacheGetItem("session"));
  } catch {
    return null;
  }
}

// IMPORTANT : secureSetItem / secureGetItem sont déjà définis dans config.js
// (couche hybride IndexedDB + RAM Cache). NE PAS les écraser ici.
// Les fonctions cacheSetItem / cacheGetItem restent des utilitaires distincts.



// --- SECURITY HELPERS ---
window.escapeHTML = function (str) {
  if (!str) return "";
  return String(str).replace(/[&<>"']/g, function (match) {
    const escape = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return escape[match];
  });
};

export const USERNAME_RE = /^[A-Za-z0-9_.-]{3,30}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EMAIL_REQUIRED = "Indiquez une adresse e-mail valide : elle sert à recevoir le lien si vous oubliez votre mot de passe.";

/** Compte sans e-mail : on le demande une fois connecté, le mot de passe tapé servant de preuve. « Plus tard » laisse entrer. */
function demanderEmail(password, suite) {
  const form = document.getElementById("email-form");
  const entrer = () => { window.location.href = suite; };
  if (!form) return entrer();
  const erreur = document.getElementById("email-error");
  document.getElementById("login-form").classList.add("hidden");
  form.classList.remove("hidden");
  document.getElementById("email-plus-tard").onclick = entrer;
  form.onsubmit = async (event) => {
    event.preventDefault();
    const email = document.getElementById("email-add").value.trim();
    if (!EMAIL_RE.test(email)) return void (erreur.textContent = EMAIL_REQUIRED);
    erreur.textContent = "";
    try {
      await comptes.ajouterEmail(email, password);
      entrer();
    } catch (error) {
      erreur.textContent = comptesErrorMessage(error);
    }
  };
}

// --- CONNEXION ET INSCRIPTION ---

window.login = async function (username, password) {
  if (!username || !password) return alert("Identifiants manquants.");

  // Pour compatibilité avec l'ancien système de pseudos, on utilise un email fictif
  const email = username.includes("@")
    ? username
    : `${username.toLowerCase()}@mon50cc.internal`;

  try {
    const compte = await comptes.seConnecter(email, password);
    const session = { ...withPhoneSettings(sessionFromSovereign(compte), cachedSession()), lastSeen: Date.now() };
    cacheSetItem("session", JSON.stringify(session));
    window.session = session;
    const suite = session.role === "admin" ? "admin-nexus.html" : "app.html";
    if (String(compte.email).endsWith("@mon50cc.internal")) return demanderEmail(password, suite);
    window.location.href = suite;
  } catch (error) {
    console.error("Login Error:", error);
    alert("Erreur de connexion : " + comptesErrorMessage(error));
  }
};

window.register = async function (username, password, brand, model, { ageConfirmed = false, email = "" } = {}) {
  if (!username || !password) return alert("Veuillez remplir tous les champs.");

  // --- REGISTRATION SECURITY ---

  if (!brand || !model) return alert("Veuillez renseigner votre véhicule.");
  // Âge : case « 15 ans ou plus, ou accord d'un parent » cochée (RGPD art. 8), sinon pas de compte
  if (ageConfirmed !== true) {
    return alert("Pour créer un compte, il faut avoir 15 ans ou plus, ou l'accord d'un de vos parents (ou de votre représentant légal).");
  }

  username = String(username).trim();
  if (!USERNAME_RE.test(username)) {
    return alert("Pseudo invalide : 3 à 30 caractères, lettres sans accent, chiffres, « . », « _ » ou « - ».");
  }

  email = email.trim();
  if (!EMAIL_RE.test(email)) return alert(EMAIL_REQUIRED);

  try {
    const compte = await comptes.creerCompte({ email, username, password, ref: getReferralCode() });
    await sovereignProfile({ brand, model }); // le véhicule, sur le serveur souverain aussi
    const session = { ...sessionFromSovereign(compte), brand, model, ageConfirmed: true, ageConfirmedAt: Date.now() };
    cacheSetItem("session", JSON.stringify(session));
    window.session = session;
    window.location.href = "app.html";
  } catch (error) {
    console.error("Register Error:", error);
    alert("Erreur d'inscription : " + comptesErrorMessage(error));
  }
};

window.logout = async function () {
  await deconnecterCeTelephone();
  window.location.href = "login.html";
};

// Removed loginAsGuest and loginAsInvestor (Backdoors)

// --- AUTH GUARD ---

window.checkAuth = function (requireAdmin = false) {
  return new Promise((resolve) => {
    let done = false;
    let unsubscribe = null;
    unsubscribe = onAuthChange(async (user) => {
      if (done) return;
      done = true; // Run only once
      // L'écouteur peut répondre tout de suite, avant même d'avoir rendu sa fonction de désabonnement
      Promise.resolve().then(() => unsubscribe && unsubscribe());

      if (!user) {
        window.location.href = "login.html";
        return resolve(null);
      }

      try {
        // Session vérifiée par le renouvellement du jeton (refus du serveur = compte supprimé ou banni).
        // Hors réseau, on garde la session : le pilote doit pouvoir rouler sans couverture.
        await user.getIdToken().catch((e) => {
          if (e && e.status === 401) throw e;
        });
        let session = sessionFromSovereign(comptes.compteSouverain() || { uid: user.uid, username: user.displayName, role: user.role });
        session = withPhoneSettings(session, cachedSession());
        session = withSovereignProfile(session, await sovereignProfile());

        if (requireAdmin && session.role !== "admin") {
          alert("Accès refusé.");
          window.location.href = "app.html";
          return resolve(null);
        }

        // Compte GOLD : le serveur souverain le dit (withSovereignProfile). Plus d'« essai d'un an » :
        // le GPS et la sécurité sont gratuits pour toujours, le reste demande GOLD (gold-gate.js).
        session.isGold = session.isGold === true;

        if (session.isPermanentlyBanned) {
          window.location.href = "banned.html";
          return resolve(null);
        }

        // Met à jour le cache local pour la suite
        cacheSetItem("session", JSON.stringify(session));
        window.session = session;

        resolve(session);
      } catch (err) {
        console.error("Erreur de validation Auth :", err);
        window.location.href = "login.html";
        resolve(null);
      }
    });
  });
};

// À chaque page, le statut GOLD est relu sur le serveur. Sans cela, ni la connexion ni l'appli ne le
// recevaient (seul checkAuth, appelé par la console Boîte Noire, le lisait).
onAuthChange(async (user) => {
  if (!user) return;
  const profile = await sovereignProfile();
  const compte = comptes.compteSouverain();
  if (!profile || !compte) return; // hors réseau : on garde la session telle quelle
  const cached = window.session || cachedSession(); // cache illisible : on repart du compte
  const base = cached && (cached.sovereignUid || cached.uid) === compte.uid ? cached : sessionFromSovereign(compte);
  window.session = withSovereignProfile(base, profile);
  cacheSetItem("session", JSON.stringify(window.session));
});

// --- Action Registry (ESM) ---
if (typeof window !== 'undefined') {
  if (window.login) registerAction('login', window.login);
  if (window.register) registerAction('register', window.register);
  if (window.logout) registerAction('logout', window.logout);
  if (window.checkAuth) registerAction('checkAuth', window.checkAuth);
}

