#!/usr/bin/env bash
# ============================================================================
# Restauration d'une sauvegarde de la base.
#
#   sudo deploy/restore.sh --list                 → sauvegardes disponibles dans l'Object Storage
#   sudo deploy/restore.sh <nom ou fichier> --yes → REMPLACE la base actuelle par cette sauvegarde
#
# <nom> : un nom affiché par --list (téléchargé depuis l'Object Storage),
#         ou le chemin d'un fichier local (/var/backups/mon50cc/...).
# L'API est arrêtée pendant la restauration, puis relancée.
# La base actuelle est d'abord sauvegardée (backup.sh). Si elle est trop abîmée pour l'être :
#   ajouter --sans-copie après --yes.
# ============================================================================
set -euo pipefail
umask 077

# shellcheck source-path=SCRIPTDIR source=lib.sh
. "$(dirname "$0")/lib.sh"

usage() { echo "Usage : $0 --list | <nom ou fichier> --yes [--sans-copie]" >&2; exit 2; }
[ $# -ge 1 ] || usage

if [ "$1" = "--list" ]; then
    work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
    s3_backup "$work" list
    exit 0
fi

source_arg="$1"
[ "${2:-}" = "--yes" ] || die "ajoutez --yes pour confirmer : la base actuelle sera REMPLACÉE"
[ -z "${3:-}" ] || [ "$3" = "--sans-copie" ] || usage

BACKUP_PASSPHRASE="$(env_get BACKUP_PASSPHRASE)"
[ -n "$BACKUP_PASSPHRASE" ] || die "BACKUP_PASSPHRASE absente de $ENV_FILE"
export BACKUP_PASSPHRASE
DB_USER="$(env_get DB_USER)"; DB_USER="${DB_USER:-mon50cc_admin}"

# Points d'entrée remplaçables par les tests (base PostgreSQL locale au lieu de Docker).
dump_to_sql() {
    if [ -n "${PG_RESTORE_CMD:-}" ]; then bash -c "$PG_RESTORE_CMD"; return; fi
    # --no-acl : les droits de mon50cc_api viennent de la base (scripts/migrer.js), pas de la sauvegarde
    compose exec -T postgres-postgis pg_restore --clean --if-exists --no-owner --no-acl -f -
}
run_sql() {
    if [ -n "${PG_SQL_CMD:-}" ]; then bash -c "$PG_SQL_CMD"; return; fi
    compose exec -T postgres-postgis psql -U "$DB_USER" -d mon50ccetmoi -X -q -v ON_ERROR_STOP=1
}
# Toutes les tables sont retirées d'abord (sauf celles des extensions) : pg_restore --clean ne connaît que celles
# de la sauvegarde, et une table plus récente liée à users ferait tout échouer.
# Une seule transaction : COMMIT n'est envoyé que si la sauvegarde a été lue en entier, sinon rien ne change.
restore_db() {
    {
        cat <<'SQL' && dump_to_sql && echo 'COMMIT;'
SET client_min_messages = warning;
BEGIN;
DO $$
DECLARE t regclass;
BEGIN
    FOR t IN SELECT c.oid::regclass FROM pg_class c
              WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
                AND NOT EXISTS (SELECT 1 FROM pg_depend d
                                 WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')
    LOOP
        EXECUTE format('DROP TABLE %s CASCADE', t);
    END LOOP;
END $$;
SQL
    } | run_sql > /dev/null
}
stop_api()  { [ -n "${PG_RESTORE_CMD:-}" ] || compose stop sovereign-api; }
# Une sauvegarde ancienne rapporte un ancien schéma, et l'API ne fait plus les migrations à son démarrage.
start_api() {
    [ -n "${PG_RESTORE_CMD:-}" ] && return
    compose run --rm --no-deps -T migrations </dev/null || log "❌ migrations échouées : connexions et SOS peut-être en panne, à corriger avant tout"
    compose start sovereign-api
}

work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
if [ -f "$source_arg" ]; then
    file="$source_arg"
else
    log "Téléchargement de $source_arg"
    s3_backup "$work" get "$source_arg" "/backup/$source_arg"
    file="$work/$source_arg"
fi
[ -s "$file" ] || die "sauvegarde introuvable ou vide : $file"

log "Déchiffrement"
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -md sha256 -pass env:BACKUP_PASSPHRASE \
    -in "$file" -out "$work/restore.dump" || die "déchiffrement impossible (mauvaise phrase ou fichier abîmé)"

log "Arrêt de l'API et restauration"
stop_api
trap 'start_api; rm -rf "$work"' EXIT
if [ "${3:-}" != "--sans-copie" ]; then
    "$(dirname "$0")/backup.sh" || die "la base actuelle n'a pas pu être sauvegardée : rien n'est restauré (--sans-copie pour passer outre)"
fi
restore_db < "$work/restore.dump" || die "restauration annulée : la base est restée comme avant"
log "Base restaurée depuis $(basename "$file")."
