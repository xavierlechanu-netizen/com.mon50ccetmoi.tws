/**
 * Paiements : webhook Revolut, commandes, console de l'administrateur.
 */
"use strict";

const { AUDIT_ACTIONS } = require("../audit-log");
const { PaymentError } = require("../payments");
const { invoicesToCsv } = require("../../../functions/api/invoicing");
const { verifyRevolutSignature } = require("../../../functions/api/revolut-signature");
const { NEXT } = require("../commun");

module.exports = function createPaiementsRoutes({ options, store, revolut, payments, shop, isRateLimited, rejectTooManyAttempts, extractBearerUser, extractPrivilegedUser, audit }) {
    // Paiements : 20 commandes par pilote et par 10 min ; suivi d'une commande toutes les 2 s au plus
    const paymentOrderLimit = { maxAttempts: 20, windowMs: 10 * 60 * 1000, hits: new Map() };
    const paymentPollLimit = { maxAttempts: 30, windowMs: 60 * 1000, hits: new Map() };

    function sendPaymentError(res, e) {
        if (!(e instanceof PaymentError)) throw e;
        res.statusCode = e.status;
        res.end(JSON.stringify({ error: e.message, ...e.extra }));
    }

    return async function handle(req, res, { url, pathname, body, rawBodyBuffer }) {
        // 5. WEBHOOK REVOLUT SOUVERAIN (Vérification HMAC-SHA256 à temps constant)
        if (req.method === "POST" && pathname === "/api/v1/webhooks/revolut") {
            const secret = process.env.REVOLUT_WEBHOOK_SECRET || options.revolutWebhookSecret;
            const sig = req.headers["revolut-signature"];
            const ts = req.headers["revolut-request-timestamp"];
            const verif = verifyRevolutSignature(rawBodyBuffer, ts, sig, secret);

            if (!verif.valid) {
                res.statusCode = 401;
                res.end(JSON.stringify({ error: "Signature Revolut invalide", reason: verif.reason }));
                return;
            }
            // Signature bonne : la commande est encore relue chez Revolut avant toute livraison (payments.js)
            const out = await payments.handleWebhookEvent(body);
            res.statusCode = out.status;
            res.end(JSON.stringify({ success: out.status === 200, ...out.body }));
            return;
        }

        // 5 bis. PAIEMENTS : nouvelle commande, puis suivi par l'acheteur (remplacent les Cloud Functions
        // createRevolutOrder et checkPaymentStatus). Pilote connecté au serveur souverain obligatoire.
        if (pathname === "/api/v1/payments/orders" && (req.method === "POST" || req.method === "GET")) {
            const authUser = extractBearerUser(req);
            if (!authUser) {
                res.statusCode = 401;
                res.end(JSON.stringify({ error: "Connectez-vous pour payer." }));
                return;
            }
            const limit = req.method === "POST" ? paymentOrderLimit : paymentPollLimit;
            if (isRateLimited(`pay-${req.method}:${authUser.uid}`, limit)) {
                rejectTooManyAttempts(res, limit);
                return;
            }
            try {
                const result = req.method === "POST"
                    ? await payments.createOrder(authUser, body)
                    : await payments.orderStatus(authUser, url.searchParams.get("case_id"));
                res.statusCode = 200;
                res.end(JSON.stringify(result));
            } catch (e) {
                sendPaymentError(res, e);
            }
            return;
        }

        // 5 ter. PAIEMENTS, administrateur : commandes récentes (avec ce qu'il reste à faire à la main)
        //        et factures à émettre (CSV pour Kolecto). Chaque lecture est notée dans le journal.
        if (req.method === "GET" && (pathname === "/api/v1/admin/payments" || pathname === "/api/v1/admin/payments/invoices.csv")) {
            const authUser = await extractPrivilegedUser(req);
            if (!authUser || authUser.role !== "admin") {
                res.statusCode = 403;
                res.end(JSON.stringify({ error: "Réservé aux administrateurs." }));
                return;
            }
            const csv = pathname.endsWith(".csv");
            await audit({ action: AUDIT_ACTIONS.ADMIN_PAYMENTS_READ, actorUid: authUser.uid, actorRole: authUser.role,
                details: { invoices: csv } });
            if (csv) {
                res.statusCode = 200;
                res.setHeader("Content-Type", "text/csv; charset=utf-8");
                res.setHeader("Content-Disposition", 'attachment; filename="factures-a-emettre.csv"');
                res.end("﻿" + invoicesToCsv(await store.listInvoicesToIssue()));
                return;
            }
            res.statusCode = 200;
            res.end(JSON.stringify({
                configured: payments.configured,
                mode: revolut ? revolut.mode : null,
                openProducts: payments.openProducts,
                orders: await payments.listForAdmin(Number(url.searchParams.get("limit")) || 100),
                dons: await shop.donations(),
            }));
            return;
        }

        return NEXT;
    };
};
