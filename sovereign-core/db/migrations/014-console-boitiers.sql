-- Console des boîtiers sur le serveur (admin-blackbox.html), à la place des Cloud Functions retirées
-- le 30/11/2026. Statuts alignés sur functions/api/blackbox-core.js (STATUSES) ; RESERVED et SHIPPED
-- restent acceptés pour d'anciennes lignes. Rejouable sans effet.
ALTER TABLE blackbox_units DROP CONSTRAINT IF EXISTS blackbox_units_status_check;
ALTER TABLE blackbox_units ADD CONSTRAINT blackbox_units_status_check CHECK (status IN (
    'MANUFACTURING', 'QA', 'IN_STOCK', 'RESERVED', 'SOLD', 'SHIPPED', 'ACTIVE', 'RMA', 'STOLEN', 'DECOMMISSIONED'));

-- Informations techniques saisies dans la console (le code Bluetooth n'est pas gardé sur le serveur)
ALTER TABLE blackbox_units ADD COLUMN IF NOT EXISTS firmware_version VARCHAR(32);
ALTER TABLE blackbox_units ADD COLUMN IF NOT EXISTS ble_mac VARCHAR(17);
ALTER TABLE blackbox_units ADD COLUMN IF NOT EXISTS notes VARCHAR(500);
