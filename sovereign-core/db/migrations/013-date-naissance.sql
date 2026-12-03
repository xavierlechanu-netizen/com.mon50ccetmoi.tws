-- Partage de position réservé aux 18 ans et plus (server/age.js). Date AAAA-MM-JJ.
ALTER TABLE users ADD COLUMN IF NOT EXISTS birth_date VARCHAR(10);
