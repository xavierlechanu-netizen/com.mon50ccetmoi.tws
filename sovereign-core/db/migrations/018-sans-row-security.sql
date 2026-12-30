-- Le tout premier schéma activait la protection par ligne sans aucune règle ; elle a été retirée de schema.sql, pas de
-- la base du VPS. Sans effet pour le propriétaire des tables, elle cache tous les comptes à mon50cc_api (30/12/2026).
ALTER TABLE users DISABLE ROW LEVEL SECURITY;
ALTER TABLE points_ledger DISABLE ROW LEVEL SECURITY;
ALTER TABLE telemetry_sessions DISABLE ROW LEVEL SECURITY;
