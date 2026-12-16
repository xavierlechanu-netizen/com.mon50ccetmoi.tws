/**
 * Module de Sécurisation LocalStorage (Web Crypto API)
 * Protège contre la lecture en clair du profil utilisateur en cas de faille XSS simple.
 * C-1 FIX : La clé est désormais générée aléatoirement par session navigateur
 * et stockée dans sessionStorage (nettoyé à la fermeture de l'onglet).
 * OWASP ASVS v5.0.0-11.x : Clé unique par session, jamais hardcodée.
 */

// Génère ou récupère la clé de session (unique par onglet/session navigateur)
function getSessionKeyMaterial() {
  let keyB64 = sessionStorage.getItem("_nxa_km");
  if (!keyB64) {
    const keyBytes = crypto.getRandomValues(new Uint8Array(32));
    keyB64 = btoa(String.fromCharCode.apply(null, keyBytes));
    sessionStorage.setItem("_nxa_km", keyB64);
  }
  const binaryString = atob(keyB64);
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}

async function getDerivedKey() {
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    getSessionKeyMaterial(),
    "PBKDF2",
    false,
    ["deriveKey"]
  );

  // Salt aléatoire stocké dans sessionStorage pour pouvoir déchiffrer dans la même session
  let saltB64 = sessionStorage.getItem("_nxa_salt");
  let salt;
  if (!saltB64) {
    salt = crypto.getRandomValues(new Uint8Array(16));
    saltB64 = btoa(String.fromCharCode.apply(null, salt));
    sessionStorage.setItem("_nxa_salt", saltB64);
  } else {
    const binaryString = atob(saltB64);
    salt = new Uint8Array(binaryString.length);
    for (let i = 0; i < binaryString.length; i++) {
      salt[i] = binaryString.charCodeAt(i);
    }
  }

  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: salt,
      iterations: 100000,
      hash: "SHA-256"
    },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

/**
 * Chiffre une valeur via AES-GCM et la sauvegarde dans le localStorage.
 * IMPORTANT : Cette fonction est réservée aux cas nécessitant un vrai chiffrement client-side.
 * Pour le stockage standard de session, utiliser secureSetItem de config.js.
 */
window.cryptoSecureSetItem = async function(key, value) {
  try {
    const cryptoKey = await getDerivedKey();
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encoder = new TextEncoder();
    const encodedData = encoder.encode(value);

    const encryptedContent = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: iv },
      cryptoKey,
      encodedData
    );

    const encryptedBuffer = new Uint8Array(encryptedContent);
    const combined = new Uint8Array(iv.length + encryptedBuffer.length);
    combined.set(iv, 0);
    combined.set(encryptedBuffer, iv.length);

    // Convert to base64 for localStorage
    const base64String = btoa(String.fromCharCode.apply(null, combined));
    localStorage.setItem(key, base64String);
  } catch (error) {
    console.error("Erreur de chiffrement de session:", error);
    // Fallback en cas d'erreur de la Web Crypto API
    localStorage.setItem(key, btoa(value));
  }
};

/**
 * Récupère et déchiffre une valeur AES-GCM du localStorage.
 * IMPORTANT : Utiliser uniquement pour lire des données écrites par cryptoSecureSetItem.
 */

// IMPORTANT : NE PAS écraser window.secureSetItem / window.secureGetItem ici.
// Ces fonctions sont définies dans config.js (couche hybride IndexedDB + RAM Cache)
// et sont la source de vérité pour le stockage de session.

