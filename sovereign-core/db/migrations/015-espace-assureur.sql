-- Espace assureur sur le serveur souverain (11/12/2026), à la place de Firestore :
-- entreprise vérifiée par son SIREN, et dossier créé par le pilote à partir d'un accident
-- signé par son boîtier et déjà scellé (telemetry_sessions). Le dossier ne vit que 72 h.
CREATE TABLE IF NOT EXISTS insurer_profiles (
    uid           UUID PRIMARY KEY REFERENCES users(uid) ON DELETE CASCADE,
    siren         CHAR(9) NOT NULL,
    name          VARCHAR(250) NOT NULL,
    naf           VARCHAR(8) NOT NULL,
    naf_label     VARCHAR(120) NOT NULL,
    address       VARCHAR(300),
    postal_code   VARCHAR(10),
    city          VARCHAR(120),
    vat_number    VARCHAR(20),
    billing_email VARCHAR(254) NOT NULL,
    verified_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS litigation_cases (
    case_code  VARCHAR(40) PRIMARY KEY,
    user_uid   UUID NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
    session_id UUID NOT NULL REFERENCES telemetry_sessions(session_id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_litigation_cases_user ON litigation_cases (user_uid, created_at);
