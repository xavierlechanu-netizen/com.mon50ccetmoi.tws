/**
 * Comptes de l'appli : connexion, inscription, déconnexion et « qui est connecté ».
 * Le serveur souverain (api.mon50ccetmoi.com) est seul juge du mot de passe et de la session.
 *
 * Aucun import : testé directement (tests/comptes-souverains.test.js). Branchement : comptes.js.
 */

/**
 * Message à montrer au pilote pour une erreur de connexion ou d'inscription (Firebase ou souveraine).
 * @param {any} error
 */
export function comptesErrorMessage(error) {
  const code = error && error.code;
  const status = error && error.status;
  if (code === "comptes/connexion-google-indisponible") return error.message;
  if (status === 401 || code === "auth/invalid-credential" || code === "auth/wrong-password" ||
      code === "auth/user-not-found" || code === "auth/invalid-login-credentials") {
    return "Pseudo, e-mail ou mot de passe incorrect.";
  }
  if (status === 409 && /email/i.test(error.message)) {
    return "Cette adresse e-mail a déjà un compte. Connectez-vous, ou touchez « Mot de passe oublié ? ».";
  }
  if (status === 409 || code === "auth/email-already-in-use") return "Ce pseudo est déjà utilisé. Choisissez-en un autre.";
  if (status === 429 || code === "auth/too-many-requests") return "Trop de tentatives. Réessayez dans quelques minutes.";
  if (status === 403 || code === "auth/user-disabled") return "Ce compte est suspendu. Écrivez à contact@mon50ccetmoi.com.";
  if (status === 400 && error.message) return error.message;
  if (code === "auth/network-request-failed" || (error instanceof TypeError) || (status >= 500)) {
    return "Serveur de connexion injoignable. Vérifiez votre réseau et réessayez dans un instant.";
  }
  return (error && error.message) || "Connexion impossible. Réessayez.";
}

/** @param {{sovereign: object}} deps createSovereignSession(...) (sovereign-session.js) */
export function createComptes({ sovereign }) {
  const client = sovereign.client;

  // Mêmes noms de champs qu'un utilisateur Firebase : les écrans lisent encore auth.currentUser
  let shim = null;
  function sovereignUser(compte) {
    if (shim && shim.uid === compte.uid && shim.displayName === compte.username) return shim;
    shim = {
      uid: compte.uid,
      sovereignUid: compte.uid,
      isSovereign: true,
      email: compte.email || null,
      displayName: compte.username || null,
      photoURL: null,
      role: compte.role || "user",
      getIdToken: () => client.getIdToken(),
      getIdTokenResult: async () => ({ token: await client.getIdToken(), claims: { role: compte.role || "user" } }),
    };
    return shim;
  }

  /** Utilisateur connecté maintenant (comme firebase.auth().currentUser), ou null. */
  const utilisateurActuel = () => (sovereign.hasAccount() ? sovereignUser(client.currentUser) : null);

  return {
    /** Connexion par email et mot de passe. Renvoie le compte ; les erreurs (401, 429, réseau) remontent. */
    seConnecter: (email, password) => sovereign.signIn(email, password),

    /** Inscription. @param {{email: string, username: string, password: string, ref?: string|null}} infos */
    creerCompte: ({ email, username, password, ref = null }) => sovereign.register(email, username, password, ref),

    /** Remplace l'adresse interne (« pseudo@mon50cc.internal ») par la vraie adresse du pilote. */
    ajouterEmail: (email, currentPassword) => client.updateMyAccountRgpd({ email, currentPassword }),

    /** Déconnexion de ce téléphone. */
    async seDeconnecter() {
      sovereign.forget();
    },

    /**
     * Même usage que firebase.auth().onAuthStateChanged : une fois au démarrage, puis à chaque
     * changement. Renvoie la fonction de désabonnement.
     */
    onAuthChange(callback) {
      let last;
      const emit = () => {
        const user = utilisateurActuel();
        if (user === last) return;
        last = user;
        callback(user);
      };
      const off = client.onAuthStateChanged(emit);
      emit();
      return off;
    },

    utilisateurActuel,

    /** Compte du serveur souverain (uid, pseudo, rôle…), ou null. */
    compteSouverain() {
      return sovereign.hasAccount() ? { ...client.currentUser } : null;
    },
  };
}
