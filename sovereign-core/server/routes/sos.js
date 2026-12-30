/**
 * Alerte SOS : SMS réels aux anges gardiens. Tout ce qui limite ces SMS est dans ce fichier.
 */
"use strict";

const { issuedBeforePasswordChange } = require("../password-reset");
const { smsClientFromEnv, normalizeMobile } = require("../sms-ovh");
const { AUDIT_ACTIONS } = require("../audit-log");
const { NEXT, isLat, isLng, TRUSTED_ACCOUNT_MS, SOS_DAY_MS } = require("../commun");

// Alerte SOS : au plus 3 numéros, 3 alertes par pilote et par 10 minutes (anti-abus, SMS payants)
const SOS_MAX_CONTACTS = 3;
const SOS_MAX_ALERTS = 3;
const SOS_WINDOW_MS = 10 * 60 * 1000;
// Plafonds sur 24 h (audit du 16/11/2026, D2) : les numéros sont libres et les SMS payants.
// Par pilote : 10 alertes. Pour tout le serveur : un budget de SMS (SOS_DAILY_SMS_BUDGET, 300 par défaut),
// pour qu'un abus (comptes créés en série) ne vide pas le crédit SMS. Au-delà : « Appelez le 112 ».
const SOS_MAX_ALERTS_PER_DAY = 10;
const SOS_DEFAULT_DAILY_SMS_BUDGET = 300;
// Comptes de moins de 24 h : 10 % du budget au plus, pour que des comptes créés en série ne privent
// pas les vrais SOS.
const SOS_NEW_ACCOUNT_BUDGET_SHARE = 0.1;
// Réserve : le dernier tiers ne sert qu'à la première alerte du jour d'un compte de plus de 7 jours,
// le cas d'une vraie chute, même quand des comptes en série ont vidé le reste.
// shortcut: des comptes préparés plus de 7 jours à l'avance y entrent encore, vérifier les numéros si cela arrive.
const SOS_RESERVE_SHARE = 1 / 3;

module.exports = function createSosRoutes({ options, store, extractSosUser, audit }) {
    // Envoi des SMS d'urgence (OVHcloud) ; null si non configuré : la route SOS répond alors 503.
    const smsClient = options.smsClient !== undefined ? options.smsClient : smsClientFromEnv();
    const sosHits = new Map();
    // Numéros alertés par pilote sur 24 h : uid → Map(numéro → date), pour qu'un compte ne vise pas n'importe qui
    const sosNumbers = new Map();
    // Alertes parties : « uid:numéro d'alerte » → réponse, pour qu'un nouvel essai de l'appli ne double pas les SMS
    const sosDone = new Map();
    // SMS envoyés par le serveur sur 24 h glissantes : [{ t, n, isNew, numbers }]
    let sosSmsLog = [];
    // Numéro prévenu quand la moitié du budget SMS du jour est partie , une fois par 24 h
    const sosAdminPhone = normalizeMobile(options.sosAdminPhone || process.env.SOS_ADMIN_PHONE);
    let sosAdminAlertAt = 0;
    const sosDailySmsBudget = options.sosDailySmsBudget ||
        Number(process.env.SOS_DAILY_SMS_BUDGET) || SOS_DEFAULT_DAILY_SMS_BUDGET;

    /** Oublie les numéros et alertes de plus de 24 h (privacy.html : « 25 heures au plus », appelé chaque heure). */
    function purge(now = Date.now()) {
        sosSmsLog = sosSmsLog.filter((e) => now - e.t < SOS_DAY_MS);
        for (const [key, done] of sosDone) if (now - done.t >= SOS_DAY_MS) sosDone.delete(key);
        for (const [uid, nums] of sosNumbers) {
            for (const [n, t] of nums) if (now - t >= SOS_DAY_MS) nums.delete(n);
            if (!nums.size) sosNumbers.delete(uid);
        }
        for (const [uid, hits] of sosHits) {
            const kept = hits.filter((t) => now - t < SOS_DAY_MS);
            if (kept.length) sosHits.set(uid, kept); else sosHits.delete(uid);
        }
        // Numéros encore gardés (tests) : ceux du journal des SMS et ceux rattachés à un pilote
        return new Set([...sosSmsLog.flatMap((e) => e.numbers), ...[...sosNumbers.values()].flatMap((m) => [...m.keys()])]).size;
    }

    async function handle(req, res, { pathname, body }) {
        // 4c bis. ALERTE SOS : SMS réels aux anges gardiens, par OVHcloud.
        // « sent » ne compte que les numéros acceptés par OVHcloud : l'appli n'annonce jamais
        // un envoi qui n'a pas eu lieu.
        if (req.method === "POST" && pathname === "/api/v1/sos") {
            const authUser = extractSosUser(req);
            if (!authUser) {
                res.statusCode = 401;
                res.end(JSON.stringify({ error: "Authentification requise.", sent: 0 }));
                return;
            }
            const { lat, lng, accuracy, ageMin, contacts, kind, id } = body;
            const located = lat != null || lng != null; // sans GPS, l'alerte part quand même
            const numbers = Array.isArray(contacts)
                ? [...new Set(contacts.map(normalizeMobile).filter(Boolean))]
                : [];
            if ((located && (!isLat(lat) || !isLng(lng))) || numbers.length === 0 || numbers.length > SOS_MAX_CONTACTS ||
                (kind !== undefined && kind !== "fall" && kind !== "manual")) {
                res.statusCode = 400;
                res.end(JSON.stringify({
                    error: `Position GPS valable (ou absente) et 1 à ${SOS_MAX_CONTACTS} numéros de mobile français (06 ou 07) ou belge (+32 4…) requis.`,
                    sent: 0,
                }));
                return;
            }
            const user = await store.findUserById(authUser.uid);
            if (!user) {
                res.statusCode = 401;
                res.end(JSON.stringify({ error: "Compte introuvable ou supprimé.", sent: 0 }));
                return;
            }
            // Jeton volé avant un changement de mot de passe : il ne doit plus envoyer de SMS pendant 30 jours
            if (issuedBeforePasswordChange(authUser, user)) {
                res.statusCode = 401;
                res.end(JSON.stringify({ error: "Reconnectez-vous pour réactiver l'alerte SOS automatique.", sent: 0 }));
                return;
            }
            if (user.isBanned) {
                res.statusCode = 403;
                res.end(JSON.stringify({ error: "Compte suspendu : envoi de SMS impossible. Appelez le 112.", sent: 0 }));
                return;
            }
            const doneKey = typeof id === "string" && /^\d{1,20}$/.test(id) ? `${authUser.uid}:${id}` : null;
            if (doneKey && sosDone.has(doneKey)) {
                res.end(JSON.stringify(sosDone.get(doneKey).answer));
                return;
            }
            const now = Date.now();
            const today = (sosHits.get(authUser.uid) || []).filter((t) => now - t < SOS_DAY_MS);
            const recent = today.filter((t) => now - t < SOS_WINDOW_MS);
            if (recent.length >= SOS_MAX_ALERTS || today.length >= SOS_MAX_ALERTS_PER_DAY) {
                res.statusCode = 429;
                res.end(JSON.stringify({ error: "Trop d'alertes SOS rapprochées. Appelez le 112.", sent: 0 }));
                return;
            }
            const recentNumbers = new Map([...(sosNumbers.get(authUser.uid) || [])].filter(([, t]) => now - t < SOS_DAY_MS));
            if (new Set([...recentNumbers.keys(), ...numbers]).size > SOS_MAX_CONTACTS) {
                res.statusCode = 429;
                res.end(JSON.stringify({ error: "Trop de numéros différents alertés aujourd'hui. Appelez le 112.", sent: 0 }));
                return;
            }
            sosSmsLog = sosSmsLog.filter((e) => now - e.t < SOS_DAY_MS);
            // Un numéro ne reçoit pas plus de SMS SOS par jour qu'un seul pilote ne peut en envoyer, tous comptes
            // confondus : sinon des comptes en série le harcèlent, et OVHcloud peut suspendre l'envoi des SMS.
            const toSend = numbers.filter((n) => sosSmsLog.filter((e) => e.numbers.includes(n)).length < SOS_MAX_ALERTS_PER_DAY);
            if (toSend.length === 0) {
                res.statusCode = 429;
                res.end(JSON.stringify({ error: "Trop d'alertes vers ces numéros aujourd'hui. Appelez le 112.", sent: 0 }));
                return;
            }
            const smsToday = sosSmsLog.reduce((sum, e) => sum + e.n, 0);
            const smsFromNewAccounts = sosSmsLog.reduce((sum, e) => sum + (e.isNew ? e.n : 0), 0);
            const age = user.createdAt ? now - Date.parse(user.createdAt) : 0;
            const isNewAccount = Boolean(user.createdAt) && age < SOS_DAY_MS;
            const trusted = today.length === 0 && age >= TRUSTED_ACCOUNT_MS;
            const cap = trusted ? sosDailySmsBudget : sosDailySmsBudget - Math.ceil(sosDailySmsBudget * SOS_RESERVE_SHARE);
            if (smsToday + toSend.length > cap ||
                (isNewAccount && smsFromNewAccounts + toSend.length > Math.ceil(sosDailySmsBudget * SOS_NEW_ACCOUNT_BUDGET_SHARE))) {
                console.error(`[SOS] Budget SMS du jour atteint (${smsToday}/${sosDailySmsBudget}) : abus possible, vérifier les journaux.`);
                res.statusCode = 429;
                res.end(JSON.stringify({ error: "Envoi de SMS momentanément indisponible. Appelez le 112 et prévenez vos proches.", sent: 0 }));
                return;
            }
            if (!smsClient) {
                res.statusCode = 503;
                res.end(JSON.stringify({ error: "Envoi de SMS non configuré sur ce serveur.", sent: 0 }));
                return;
            }
            // Compté AVANT l'envoi (deux alertes simultanées ne passent pas toutes les deux les plafonds), et
            // décompté si rien n'est parti : sinon le nouvel essai du pilote perdrait la réserve de son premier SOS.
            today.push(now);
            sosHits.set(authUser.uid, today);
            const logEntry = { t: now, n: toSend.length, isNew: isNewAccount, numbers: toSend };
            sosSmsLog.push(logEntry);
            // Numéros nouveaux du jour : rendus si rien n'est parti, sinon corriger un numéro après une panne bloque le SOS
            const added = numbers.filter((n) => !recentNumbers.has(n));
            const uncount = () => {
                sosHits.set(authUser.uid, (sosHits.get(authUser.uid) || []).filter((t) => t !== now));
                sosSmsLog = sosSmsLog.filter((e) => e !== logEntry);
                const kept = sosNumbers.get(authUser.uid);
                added.forEach((n) => { if (kept && kept.get(n) === now) kept.delete(n); });
            };
            numbers.forEach((n) => recentNumbers.set(n, now));
            sosNumbers.set(authUser.uid, recentNumbers);

            // Lettres, chiffres, _ et - seulement : un pseudo ne doit pas glisser une adresse web dans le SMS
            const pseudo = String(user.username || "").replace(/[^\p{L}\p{N}_-]/gu, "").slice(0, 30) || "Un pilote";
            const precision = Number.isFinite(accuracy) && accuracy > 0 ? ` (precision ${Math.round(accuracy)} m)` : "";
            // GPS perdu : l'appli envoie la dernière position connue et son âge, le proche doit le savoir
            const label = Number.isInteger(ageMin) && ageMin > 0 && ageMin < 100000
                ? `Derniere position connue, il y a ${ageMin} min` : "Position";
            const message = [
                "ALERTE SOS mon50ccetmoi",
                kind === "manual"
                    ? `${pseudo} a declenche une alerte et a besoin d'aide.`
                    : `${pseudo} a peut-etre chute et ne repond pas.`,
                located
                    ? `${label}${precision} : https://www.openstreetmap.org/?mlat=${lat.toFixed(5)}&mlon=${lng.toFixed(5)}#map=17/${lat.toFixed(5)}/${lng.toFixed(5)}`
                    : "Position inconnue : GPS indisponible.",
                "Appelez-le. Urgence : 112.",
            ].join("\n");
            try {
                const result = await smsClient.send({ receivers: toSend, message });
                const sent = result.validReceivers.length;
                const answer = { sent, requested: numbers.length, invalid: result.invalidReceivers.length };
                if (sent === 0) uncount();
                else if (doneKey) sosDone.set(doneKey, { t: now, answer });
                // Journal sans numéros de téléphone ni position (données personnelles)
                console.log(`[SOS] ${authUser.uid} : ${sent}/${toSend.length} SMS acceptés par OVHcloud`);
                await audit({ action: AUDIT_ACTIONS.SOS_SENT, outcome: sent > 0 ? "success" : "failure", actorUid: authUser.uid,
                    targetType: "user", targetId: authUser.uid, details: { sent, requested: numbers.length, kind: kind || "fall" } });
                res.statusCode = sent > 0 ? 200 : 502;
                res.end(JSON.stringify(answer));
                // Après la réponse, sans l'attendre : l'alerte du pilote ne dépend jamais de celle-ci
                const used = smsToday + toSend.length;
                if (sosAdminPhone && sent > 0 && used * 2 >= sosDailySmsBudget && now - sosAdminAlertAt >= SOS_DAY_MS) {
                    sosAdminAlertAt = now;
                    smsClient.send({ receivers: [sosAdminPhone],
                        message: `mon50ccetmoi : ${used} SMS sur ${sosDailySmsBudget} partis en 24 h. Abus possible, verifiez le serveur.` })
                        .catch(() => console.error("[SOS] Alerte du budget SMS non envoyée."));
                }
            } catch (e) {
                uncount();
                // La réponse d'OVHcloud peut citer un numéro : jamais de numéro dans les journaux (privacy.html)
                console.error("[SOS] Envoi impossible :", String(e.message).replace(/\+?\d[\d .-]{7,}\d/g, "[numéro]"));
                res.statusCode = 502;
                res.end(JSON.stringify({ error: "L'envoi des SMS a échoué. Appelez le 112 et prévenez vos proches.", sent: 0 }));
            }
            return;
        }

        return NEXT;
    }

    return { handle, purge };
};
