#!/usr/bin/env node
/**
 * Chargement hebdomadaire des adresses officielles (BE, LU, CH) dans PostgreSQL.
 * Le CSV arrive sur l'entrée standard ; la table n'est remplacée qu'en entier (store.replaceOfficialAddresses).
 *   curl -fsSL <url du registre> | docker compose -f docker-compose.vps.yml exec -T sovereign-api node scripts/adresses-officielles.js be
 * Le bilan ne contient que des nombres : jamais d'adresse dans les journaux (RGPD).
 */
"use strict";

const { PAYS, lireCsv, ligneAdresse } = require("../server/adresses");

const DELIMITEUR = { be: ",", lu: ";", ch: ";" };
// Colonnes sans lesquelles le fichier n'est pas le bon (page d'erreur HTML, autre export).
const COLONNES = {
    be: ["status", "address_id", "house_number", "postcode", "streetname_fr", "streetname_nl", "streetname_de",
        "municipality_name_fr", "municipality_name_nl", "municipality_name_de", "EPSG:4326_lat", "EPSG:4326_lon"],
    lu: ["lat_wgs84", "lon_wgs84", "rue", "numero", "code_postal", "commune", "id_caclr_bat"],
    ch: ["ADR_EASTING", "ADR_NORTHING", "ADR_EGAID", "ADR_STATUS", "STN_LABEL", "ADR_NUMBER", "ZIP_LABEL", "COM_NAME"],
};

async function chargerAdresses({ pays, input, store, minRatio }) {
    if (!PAYS.includes(pays)) throw new Error(`pays inconnu : attendu ${PAYS.join(", ")}`);
    let ignorees = 0;
    async function* lignes() {
        let verifie = false;
        for await (const rec of lireCsv(input, DELIMITEUR[pays])) {
            if (!verifie) {
                verifie = true;
                const manque = COLONNES[pays].find((c) => !(c in rec));
                if (manque) throw new Error(`colonne « ${manque} » absente : ce n'est pas le registre attendu`);
            }
            const l = ligneAdresse(pays, rec);
            if (l) yield l; else ignorees++;
        }
    }
    const { inserted, previous } = await store.replaceOfficialAddresses(pays, lignes(), minRatio === undefined ? undefined : { minRatio });
    return { inserted, previous, ignorees };
}

async function main() {
    const pays = process.argv[2];
    const { createPgStore } = require("../server/store-pg");
    const store = createPgStore({ connectionString: process.env.DATABASE_URL });
    const r = await chargerAdresses({ pays, input: process.stdin, store });
    console.log(`adresses ${pays} : ${r.inserted} chargées, ${r.previous} avant, ${r.ignorees} ignorées.`);
    process.exit(0); // le pool de connexions ne se ferme pas tout seul
}

if (require.main === module) {
    main().catch((e) => {
        console.error("Arrêt :", e.message);
        process.exit(1);
    });
}

module.exports = { chargerAdresses };
