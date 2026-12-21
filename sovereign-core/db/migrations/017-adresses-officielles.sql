-- Adresses officielles de Belgique (SPF BOSA), du Luxembourg (ACT) et de Suisse (swisstopo), rechargées
-- chaque semaine par scripts/adresses-officielles.js (21/12/2026). Pas de clé unique sur (pays, id_source) :
-- au Luxembourg id_caclr_bat est un identifiant de bâtiment, qui peut porter plusieurs adresses.
-- `recherche` est déjà normalisée (minuscules, sans accents) par server/adresses.js.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE IF NOT EXISTS adresses_officielles (
    id          BIGSERIAL PRIMARY KEY,
    pays        CHAR(2) NOT NULL,
    id_source   TEXT NOT NULL,
    rue         TEXT NOT NULL,
    numero      TEXT NOT NULL,
    boite       TEXT,
    code_postal TEXT,
    commune     TEXT NOT NULL,
    lat         DOUBLE PRECISION NOT NULL,
    lng         DOUBLE PRECISION NOT NULL,
    recherche   TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_adresses_officielles_pays ON adresses_officielles (pays);
CREATE INDEX IF NOT EXISTS idx_adresses_officielles_recherche ON adresses_officielles USING GIN (recherche gin_trgm_ops);
