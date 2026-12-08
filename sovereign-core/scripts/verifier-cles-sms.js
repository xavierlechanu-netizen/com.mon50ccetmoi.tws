#!/usr/bin/env node
/**
 * Vérifie que les clés SMS d'OVHcloud marchent vraiment, sans envoyer de SMS (donc gratuit).
 *
 * Pourquoi : check.sh se contentait de regarder si OVH_SMS_APP_KEY était remplie et annonçait
 * « SMS d'urgence configurés ». Le 30/11/2026, un essai réel a montré qu'OVHcloud refusait TOUT
 * (« Invalid signature ») : l'alerte SOS n'a jamais pu prévenir personne, et rien ne le signalait.
 *
 * Méthode : une requête GET signée sur /sms/{service}. OVHcloud répond
 *   - 200             : clés bonnes et droit de lecture donné ;
 *   - 403 not granted : clés bonnes, droits limités à l'envoi — c'est le cas normal ici ;
 *   - 400 INVALID_SIGNATURE : les clés ne vont pas ensemble, à refaire sur eu.api.ovh.com.
 *
 * Sorties : 0 = clés bonnes, 1 = clés refusées, 2 = non configuré, 3 = OVHcloud injoignable.
 * Aucune clé n'est affichée.
 */
"use strict";

const { ovhSignature, OVH_API } = require("../server/sms-ovh.js");

async function main() {
    const appKey = process.env.OVH_SMS_APP_KEY;
    const appSecret = process.env.OVH_SMS_APP_SECRET;
    const consumerKey = process.env.OVH_SMS_CONSUMER_KEY;
    const serviceName = process.env.OVH_SMS_SERVICE;

    if (!appKey || !appSecret || !consumerKey || !serviceName) {
        console.log("NON_CONFIGURE");
        return 2;
    }

    const method = "GET";
    const url = `${OVH_API}/sms/${encodeURIComponent(serviceName)}`;
    const timestamp = String(Math.floor(Date.now() / 1000));

    let res;
    let texte = "";
    try {
        res = await fetch(url, {
            method,
            headers: {
                "X-Ovh-Application": appKey,
                "X-Ovh-Consumer": consumerKey,
                "X-Ovh-Timestamp": timestamp,
                "X-Ovh-Signature": ovhSignature({ appSecret, consumerKey, method, url, body: "", timestamp }),
            },
            signal: AbortSignal.timeout(15000),
        });
        texte = await res.text();
    } catch (e) {
        console.log(`INJOIGNABLE ${e.message}`);
        return 3;
    }

    if (res.status === 200) {
        console.log("CLES_BONNES");
        return 0;
    }
    // Signature acceptée, mais la clé n'a pas le droit de lecture : c'est ce qu'on attend d'une
    // clé limitée à POST /sms/{service}/jobs (deploy/README.md, étape 9).
    if (res.status === 403 && /not been granted|not granted/i.test(texte)) {
        console.log("CLES_BONNES droits limites a l envoi");
        return 0;
    }
    if (/INVALID_SIGNATURE|Invalid signature/i.test(texte)) {
        console.log("CLES_REFUSEES signature refusee par OVHcloud");
        return 1;
    }
    console.log(`REPONSE_INATTENDUE HTTP ${res.status} ${texte.slice(0, 120)}`);
    // Panne ou débordement chez OVHcloud : pas des clés refusées (sinon la veille crie pour rien)
    return res.status >= 500 || res.status === 429 ? 3 : 1;
}

// Utilisé aussi par l'API (route de santé, lue par la veille GitHub)
module.exports = { main };

if (require.main === module) {
    main().then((code) => process.exit(code), (e) => {
        console.log(`INJOIGNABLE ${e.message}`);
        process.exit(3);
    });
}
