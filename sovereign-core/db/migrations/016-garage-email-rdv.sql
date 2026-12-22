-- E-mail facultatif de la fiche garage, visible des pilotes : demandes de rendez-vous préparées par
-- Nexus Atlas (20/12/2026). Effacé avec la fiche (garage_profiles, migration 009).
ALTER TABLE garage_profiles ADD COLUMN IF NOT EXISTS email VARCHAR(254);
