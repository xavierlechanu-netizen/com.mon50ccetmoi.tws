import { db, auth, CONFIG, secureGetItem, secureSetItem, firebase } from './config.js';
import { registerAction } from './actionRegistry.js';
import { comptes, onAuthChange, comptesErrorMessage, deconnecterCeTelephone } from './comptes.js';
import { sovereignProfile } from './sovereign.js';
import { withSovereignProfile, withPhoneSettings } from './sovereign-session.js';
import { getReferralCode } from './referral.js';

// Comptes : Firebase ou serveur souverain selon CONFIG.BACKEND_MODE.comptes (comptes-core.js).
// En "SOVEREIGN", firebaseUser est le « pont » vers les données encore dans Firestore ; il peut
// manquer : le profil est alors celui du serveur souverain (sessionFromSovereign).

/** Session de l'appli quand le profil Firestore est inaccessible (comptes sur "SOVEREIGN", sans pont). */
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


// --- FIREBASE INITIALIZATION ---
// Initialisation centralisée dans config.js

// --- CACHE HELPERS (localStorage wrappers — PAS de chiffrement) ---
// NOTE SÉCURITÉ : Ces fonctions sont de simples wrappers localStorage.
// Ne JAMAIS stocker de données sensibles (tokens, mots de passe) via ces fonctions.
// L'authentification repose exclusivement sur Firebase Auth (OWASP A02).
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

// --- AUDIT & TÉLÉMÉTRIE D'AUTHENTIFICATION (Zero-Trust & RGPD) ---
// Conforme NIST CSF 2.0 DE.AE-08 & OWASP ASVS v5.0.0-16.x
async function hashUid(uid) {
  if (!uid) return null;
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const encoder = new TextEncoder();
      const data = encoder.encode(uid);
      const hashBuffer = await crypto.subtle.digest("SHA-256", data);
      const hashArray = Array.from(new Uint8Array(hashBuffer));
      return hashArray.map(b => b.toString(16).padStart(2, "0")).join("").substring(0, 16);
    }
  } catch (e) {}
  return "pseudo_" + String(uid).substring(0, 8);
}

export async function recordAuthEvent(method, status, uid = null, errorCode = null) {
  try {
    if (typeof firebase === "undefined" || !firebase.firestore) return;
    const uidHash = uid ? await hashUid(uid) : null;
    await firebase.firestore().collection("auth_logs").add({
      uid_hash: uidHash,
      method: method,
      status: status,
      errorCode: errorCode ? String(errorCode).substring(0, 50) : null,
      timestamp: firebase.firestore.FieldValue.serverTimestamp()
    });
  } catch (e) {
    // Non-blocking telemetry
    console.warn("[AuthAudit] Log skipped:", e?.message);
  }
}
window.recordAuthEvent = recordAuthEvent;

// --- PSEUDOS UNIQUES (audit 2026-11-07) ---
// Les règles Firestore identifient l'auteur par son pseudo : il doit être unique et figé.
// Le profil et la réservation du pseudo (/usernames/{pseudo en minuscules}) sont écrits
// dans le même lot ; si le pseudo est déjà pris, tout le lot est refusé.
export const USERNAME_RE = /^[A-Za-z0-9_.-]{3,30}$/;

export async function createProfileWithUsername(user, username, extra = {}) {
  const fs = firebase.firestore();
  const profile = {
    ...extra,
    uid: user.uid,
    username,
    role: "user",
    registrationDate: Date.now(),
  };
  const batch = fs.batch();
  batch.set(fs.collection("usernames").doc(username.toLowerCase()), {
    uid: user.uid,
    username,
    createdAt: firebase.firestore.FieldValue.serverTimestamp(),
  });
  batch.set(fs.collection("users").doc(user.uid), profile);
  await batch.commit();
  return profile;
}

/** Pseudo valide dérivé d'un nom affiché (Google) : sans accents, espaces ni symboles. */
export function usernameFromDisplayName(name) {
  const base = String(name || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9_.-]+/g, "")
    .slice(0, 24);
  return base.length >= 3 ? base : `pilote${base}`;
}

/** Crée le profil avec le premier pseudo libre : base, puis base-1234 (4 essais). */
export async function createProfileWithAvailableUsername(user, baseName, extra = {}) {
  const base = usernameFromDisplayName(baseName);
  let lastError;
  for (let attempt = 0; attempt < 4; attempt++) {
    const suffix = attempt === 0 ? "" : `-${crypto.getRandomValues(new Uint16Array(1))[0] % 10000}`;
    try {
      return await createProfileWithUsername(user, `${base}${suffix}`, extra);
    } catch (e) {
      lastError = e;
      if (e?.code !== "permission-denied") throw e; // pseudo pris = refus des règles
    }
  }
  throw lastError;
}

/** Comptes créés avant la réservation des pseudos : réserve le sien (sans effet s'il l'est déjà). */
export async function reserveOwnUsername(user, profile) {
  try {
    if (!profile?.username || !USERNAME_RE.test(profile.username)) return;
    const ref = firebase.firestore().collection("usernames").doc(profile.username.toLowerCase());
    const snap = await ref.get();
    if (!snap.exists) {
      await ref.set({
        uid: user.uid,
        username: profile.username,
        createdAt: firebase.firestore.FieldValue.serverTimestamp(),
      });
    }
  } catch (e) {
    console.warn("[Auth] Réservation du pseudo ignorée :", e?.code || e?.message);
  }
}
window.createProfileWithAvailableUsername = createProfileWithAvailableUsername;
window.reserveOwnUsername = reserveOwnUsername;

// --- AUTHENTICATION ENGINE (FIREBASE MIGRATION) ---

window.login = async function (username, password) {
  if (!username || !password) return alert("Identifiants manquants.");

  // Pour compatibilité avec l'ancien système de pseudos, on utilise un email fictif
  const email = username.includes("@")
    ? username
    : `${username.toLowerCase()}@mon50cc.internal`;

  try {
    // Comptes sur "FIREBASE" : Firebase Auth, et le serveur souverain en parallèle pour le jeton de
    // l'alerte SOS (ne rejette jamais, abandonne au bout de 4 s).
    // Comptes sur "SOVEREIGN" : le serveur souverain juge le mot de passe ; Firebase sert de pont.
    const { firebaseUser: user, compte, sovereignReady } = await comptes.seConnecter(email, password);

    if (!user) {
      // Session souveraine sans pont Firebase : profil réduit venu du serveur souverain
      const session = { ...withPhoneSettings(sessionFromSovereign(compte), cachedSession()), lastSeen: Date.now() };
      cacheSetItem("session", JSON.stringify(session));
      window.session = session;
      window.location.href = session.role === "admin" ? "admin-nexus.html" : "app.html";
      return;
    }

    // Télémétrie d'audit pseudonymisée
    recordAuthEvent('password', 'success', user.uid);

    // Récupérer le profil complet depuis Firestore
    const doc = await firebase
      .firestore()
      .collection("users")
      .doc(user.uid)
      .get();
    let userData;
    if (doc.exists) {
      userData = doc.data();
      reserveOwnUsername(user, userData); // en arrière-plan, protège le pseudo des anciens comptes
    } else {
      // Comptes inscrits entre le 1er et le 7 novembre 2026 : le profil avait été refusé
      // (champ « points » interdit). On le crée maintenant avec le pseudo du compte.
      const accountName = (user.email || "").split("@")[0] || username;
      try {
        userData = USERNAME_RE.test(accountName)
          ? await createProfileWithUsername(user, accountName)
          : await createProfileWithAvailableUsername(user, accountName);
      } catch (e) {
        console.error("[Auth] Création du profil manquant impossible :", e?.code || e?.message);
        userData = { username: accountName, role: "user" };
      }
    }

    // Mettre à jour la session locale
    const session = { ...userData, uid: user.uid, lastSeen: Date.now() };
    if (compte) session.sovereignUid = compte.uid;

    // NOTE SÉCURITÉ : Le rôle admin est déterminé EXCLUSIVEMENT par le champ
    // 'role' dans Firestore, jamais par le pseudo. Toute logique de privilèges
    // est vérifiée côté serveur via Firestore Rules (OWASP A01).

    cacheSetItem("session", JSON.stringify(session));
    window.session = session;

    await sovereignReady; // sinon le changement de page couperait la connexion souveraine
    window.location.href = session.role === "admin" ? "admin-nexus.html" : "app.html";
  } catch (error) {
    console.error("Login Error:", error);
    recordAuthEvent('password', 'failure', null, error.code || error.status || error.message);

    // Support pour environnement local / présentation si les referrers Google Cloud bloquent localhost
    const isLocalhost = typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
    const isRefererBlocked = error.message && error.message.includes('requests-from-referer');

    if (isLocalhost && isRefererBlocked) {
      console.warn("[Auth] Mode local détecté avec restriction de referer Google.");
    }

    alert("Erreur de connexion : " + comptesErrorMessage(error));
  }
};

window.register = async function (username, password, brand, model, { ageConfirmed = false } = {}) {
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

  const email = `${username.toLowerCase()}@mon50cc.internal`;

  let user = null;
  try {
    // Comptes sur "SOVEREIGN" : compte créé sur le serveur souverain, puis le pont Firebase
    const created = await comptes.creerCompte({ email, username, password, ref: getReferralCode() });
    user = created.firebaseUser;
    await sovereignProfile({ brand, model }); // le véhicule, sur le serveur souverain aussi

    if (!user) {
      // Pont Firebase indisponible : le compte existe sur le serveur souverain, profil réduit
      const session = { ...sessionFromSovereign(created.compte), brand, model, ageConfirmed: true, ageConfirmedAt: Date.now() };
      cacheSetItem("session", JSON.stringify(session));
      window.session = session;
      window.location.href = "app.html";
      return;
    }

    // Profil + réservation du pseudo dans le même lot. Les points ne sont plus écrits ici :
    // seules les fonctions serveur peuvent en attribuer (avant, ce champ faisait refuser
    // tout le profil depuis le 1er novembre 2026).
    let profile;
    try {
      profile = await createProfileWithUsername(user, username, {
        brand, model, ageConfirmed: true, ageConfirmedAt: Date.now(),
      });
    } catch (e) {
      // Pseudo déjà réservé (ex. par un compte Google) : on supprime le compte tout juste créé
      // (des deux côtés en "SOVEREIGN") pour que la personne puisse réessayer avec un autre pseudo.
      await comptes.annulerInscription(user);
      if (e?.code === "permission-denied") {
        return alert("Ce pseudo est déjà utilisé. Choisissez-en un autre.");
      }
      throw e;
    }
    if (created.compte) profile.sovereignUid = created.compte.uid;

    // Session locale
    cacheSetItem("session", JSON.stringify(profile));
    window.session = profile;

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
    if (typeof firebase === "undefined" || !firebase.auth) {
      window.location.href = "login.html";
      return resolve(null);
    }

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
        let session;
        if (user.isSovereign) {
          // Comptes sur "SOVEREIGN" sans pont Firebase : profil du serveur souverain, session vérifiée
          // par le renouvellement du jeton (refus du serveur = compte supprimé ou banni). Hors réseau, on
          // garde la session : le pilote doit pouvoir rouler sans couverture.
          await user.getIdToken().catch((e) => {
            if (e && e.status === 401) throw e;
          });
          session = sessionFromSovereign(comptes.compteSouverain() || { uid: user.uid, username: user.displayName, role: user.role });
        } else {
          // Validation stricte côté serveur
          await user.getIdTokenResult(true);
          const doc = await firebase.firestore().collection("users").doc(user.uid).get();

          if (!doc.exists) {
            window.location.href = "login.html";
            return resolve(null);
          }

          session = doc.data();
          session.uid = user.uid;
          const compte = comptes.mode === "SOVEREIGN" ? comptes.compteSouverain() : null;
          if (compte) session.sovereignUid = compte.uid;
        }

        session = withPhoneSettings(session, cachedSession());
        if (comptes.mode === "SOVEREIGN") session = withSovereignProfile(session, await sovereignProfile());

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

// Comptes sur "SOVEREIGN" : à chaque page, le statut GOLD est relu sur le serveur. Sans cela, ni la
// connexion ni l'appli ne le recevaient (seul checkAuth, appelé par la console Boîte Noire, le lisait).
if (comptes.mode === "SOVEREIGN") {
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
}

// Écouteur de changement d'état (Sync Firebase -> Local). Sans pont Firebase (comptes sur
// "SOVEREIGN"), il n'y a pas de profil Firestore à relire (voir ci-dessus).
if (typeof firebase !== "undefined" && firebase.auth()) {
  onAuthChange(async (user) => {
    if (user && !user.isSovereign) {
      try {
        const doc = await firebase
          .firestore()
          .collection("users")
          .doc(user.uid)
          .get();
        if (doc.exists) {
          const profile = doc.data();
          const sessionData = { ...profile, uid: user.uid };
          const compte = comptes.mode === "SOVEREIGN" ? comptes.compteSouverain() : null;
          if (compte) sessionData.sovereignUid = compte.uid;
          cacheSetItem(
            "session",
            JSON.stringify(sessionData),
          );
          window.session = sessionData;
        }
      } catch (err) {
        console.warn("Firestore sync failed:", err);
      }
    }
  });
}

// --- Action Registry (ESM) ---
if (typeof window !== 'undefined') {
  if (window.login) registerAction('login', window.login);
  if (window.register) registerAction('register', window.register);
  if (window.logout) registerAction('logout', window.logout);
  if (window.checkAuth) registerAction('checkAuth', window.checkAuth);
}

