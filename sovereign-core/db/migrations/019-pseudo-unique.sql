-- Connexion par pseudo même quand le compte a une vraie adresse e-mail : « Bob » et « bob » seraient
-- deux comptes impossibles à distinguer. Aucun doublon dans la vraie base au 31/12/2026.
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_lower ON users (lower(username));
