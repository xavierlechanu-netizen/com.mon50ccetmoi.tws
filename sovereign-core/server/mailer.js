/**
 * E-mails envoyés par l'API : seulement le lien « mot de passe oublié ».
 * Boîte admin@ chez Amen (SMTP chiffré). SMTP_PASSWORD vide : null, et la page invite à écrire à contact@.
 */
"use strict";

const nodemailer = require("nodemailer");

const CONTACT = "contact@mon50ccetmoi.com";

function mailerFromEnv(env = process.env) {
    if (!env.SMTP_PASSWORD) return null;
    const user = env.SMTP_USER || "admin@mon50ccetmoi.com";
    const transport = nodemailer.createTransport({
        host: env.SMTP_HOST || "smtp-fr.securemail.pro",
        port: 465,
        secure: true,
        auth: { user, pass: env.SMTP_PASSWORD },
        connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000,
        disableFileAccess: true, disableUrlAccess: true,
    });
    return {
        /** Lève une erreur si Amen refuse l'adresse ou le mot de passe (check.sh). */
        verify: () => transport.verify(),
        sendResetLink: (email, url) => transport.sendMail(resetMessage(user, email, url)),
    };
}

/** Sans le pseudo : choisi librement, il permettrait d'écrire n'importe quoi à l'adresse d'un autre. */
function resetMessage(from, email, url) {
    return {
        from: { name: "mon50ccetmoi", address: from },
        replyTo: CONTACT,
        // Objet, pas texte : une adresse contenant une virgule ne devient pas deux destinataires
        to: { name: "", address: email },
        subject: "Choisis un nouveau mot de passe",
        text: "Bonjour,\n\n" +
            "Un nouveau mot de passe a été demandé pour ton compte mon50ccetmoi. Ouvre ce lien pour le choisir :\n\n" +
            `${url}\n\n` +
            "Il sert une seule fois et reste valable une heure.\n\n" +
            "Tu n'as rien demandé ? Ignore ce message : ton mot de passe ne change pas.\n\n" +
            `Une question ? ${CONTACT}\n`,
    };
}

module.exports = { mailerFromEnv, resetMessage };
