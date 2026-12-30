#!/usr/bin/env node
/**
 * Migrations de la base, puis droits de « mon50cc_api », le compte de l'API : ni super-administrateur ni
 * propriétaire des tables, il ne peut pas couper les triggers qui protègent les preuves et le journal d'audit.
 * Lancé avec le compte administrateur par le service « migrations » (docker-compose.vps.yml), avant l'API.
 */
"use strict";

const { Pool } = require("pg");
const { createPgStore } = require("../server/store-pg");

async function migrer(pool, motDePasse) {
    await createPgStore({ pool }).migrate();
    if (!motDePasse) return false; // DB_API_PASSWORD pas encore dans .env : l'API garde l'ancien compte
    // Protection par ligne : mon50cc_api ne verrait aucun compte, sans erreur. Arrêt avant que l'API ne change de compte.
    const { rows } = await pool.query("SELECT relname FROM pg_class WHERE relrowsecurity AND relnamespace = 'public'::regnamespace");
    if (rows.length) throw new Error(`protection par ligne active (${rows.map((r) => r.relname).join(", ")}) : le compte limité n'y verrait rien`);
    // ALTER ROLE n'accepte pas de paramètre $1 : hexadécimal seulement (openssl rand -hex 24), rien à échapper
    if (!/^[0-9a-f]{32,}$/.test(motDePasse)) throw new Error("DB_API_PASSWORD : 32 caractères hexadécimaux au moins (openssl rand -hex 24)");
    await pool.query(`
        DO $$ BEGIN
            IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mon50cc_api') THEN CREATE ROLE mon50cc_api; END IF;
        END $$;
        ALTER ROLE mon50cc_api LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD '${motDePasse}';
        GRANT USAGE ON SCHEMA public TO mon50cc_api;
        GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO mon50cc_api;
        GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO mon50cc_api;
        -- Tables recréées plus tard (restore.sh, nouvelle migration) : mêmes droits d'office
        ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO mon50cc_api;
        ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE ON SEQUENCES TO mon50cc_api;`);
    return true;
}

if (require.main === module) {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1, connectionTimeoutMillis: 5000 });
    migrer(pool, process.env.DB_API_PASSWORD)
        .then((limite) => console.log(`Migrations faites. ${limite ? "Compte limité mon50cc_api prêt." : "DB_API_PASSWORD absent : l'API reste en administrateur."}`))
        .catch((e) => { console.error("Migrations arrêtées :", e.message); process.exitCode = 1; })
        .finally(() => pool.end());
}

module.exports = { migrer };
