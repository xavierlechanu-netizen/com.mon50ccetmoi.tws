/**
 * Suspend un compte (CGU, article 7) ou lève la suspension. Ses signalements sont masqués tant qu'elle dure.
 *
 *   sudo docker compose -f docker-compose.vps.yml exec -T sovereign-api node scripts/suspendre.js PSEUDO "motif"
 *   sudo docker compose -f docker-compose.vps.yml exec -T sovereign-api node scripts/suspendre.js PSEUDO --lever
 */
"use strict";

const { Pool } = require("pg");
const { createPgStore } = require("../server/store-pg");
const { AUDIT_ACTIONS } = require("../server/audit-log");

(async () => {
    const [username, option] = process.argv.slice(2);
    if (!username || !option) {
        console.error('Usage : node scripts/suspendre.js <pseudo> "motif"  |  <pseudo> --lever');
        process.exit(2);
    }
    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    try {
        const store = createPgStore({ pool });
        const user = await store.findUserByUsername(username);
        if (!user) {
            console.error("Aucun compte avec ce pseudo.");
            process.exitCode = 1;
            return;
        }
        const lifted = option === "--lever";
        await store.setBanned(user.uid, !lifted, option);
        await store.appendAudit({ action: AUDIT_ACTIONS.ADMIN_SUSPEND, actorRole: "admin", targetType: "user", targetId: user.uid, details: { lifted } });
        console.log(lifted ? `Suspension levée : ${user.username}` : `Compte suspendu : ${user.username}`);
    } finally {
        await pool.end();
    }
})().catch((e) => {
    console.error(e.message);
    process.exit(1);
});
