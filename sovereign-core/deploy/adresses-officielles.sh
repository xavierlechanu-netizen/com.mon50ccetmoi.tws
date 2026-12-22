#!/usr/bin/env bash
# Adresses officielles de Belgique, du Luxembourg et de Suisse, chargées dans PostgreSQL (table adresses_officielles).
# Sources (vérifiées le 21/12/2026) : BOSA BeSt Address (CC BY 4.0), Administration du cadastre et de la
# topographie du Luxembourg (CC0), swisstopo (© swisstopo). Voir docs/superpowers/specs/2026-12-21-adresses-officielles-design.md.
#   deploy/adresses-officielles.sh [be|lu|ch ...]     (sans argument : les trois, l'un après l'autre)
# Cron (installé par install.sh) : chaque mardi à 2 h UTC, après BRouter et Valhalla du lundi :
#   0 2 * * 2 root /opt/mon50cc/sovereign-core/deploy/adresses-officielles.sh >> /var/log/mon50cc-adresses.log 2>&1
# Un pays qui échoue n'empêche pas les autres, mais le script finit alors en erreur. La table d'un pays n'est
# remplacée qu'en entier par le chargeur (scripts/adresses-officielles.js) : un échec avant son bilan laisse l'ancienne en place.
# Le journal ne reçoit que des nombres et des noms de pays : jamais une adresse (RGPD).
set -euo pipefail

# shellcheck source=lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

# Le pays demandé est vérifié avant tout le reste : une faute de frappe ne coûte ni téléchargement ni contrôle de disque.
pays=("$@")
[ "${#pays[@]}" -gt 0 ] || pays=(be lu ch)
for p in "${pays[@]}"; do
    case "$p" in
        be | lu | ch) ;;
        *) echo "pays inconnu : $p (attendu be, lu ou ch)"; exit 1 ;;
    esac
done

for outil in curl unzip; do
    command -v "$outil" >/dev/null || { echo "$outil manquant : sudo apt-get install -y curl unzip"; exit 1; }
done

# Zips belges (153 + 60 + 18 Mo) et fichier suisse : on garde un pays à la fois dans le dossier temporaire.
# Seuil 1 Go libre : plus de 3 fois le plus gros pays (Belgique, environ 231 Mo), pour qu'un disque presque plein
# ne fasse pas échouer le téléchargement en cours de route.
MIN_LIBRE_KO=1048576
TMP="$(mktemp -d "${ADRESSES_TMP:-${TMPDIR:-/tmp}}/mon50cc-adresses.XXXXXX")"
trap 'rm -rf "$TMP"' EXIT
libre_ko="$(df -Pk "$TMP" | awk 'NR==2 {print $4}')"
[ "${libre_ko:-0}" -ge "$MIN_LIBRE_KO" ] || { echo "place insuffisante dans $TMP : moins de 1 Go libre"; exit 1; }

telecharger() { # $1 = adresse, $2 = fichier de destination ; refuse un fichier vide
    local rc=0 hote ip
    curl --fail --silent --show-error --location --max-time 1800 -o "$2" "$1" || rc=$?
    if [ "$rc" -eq 6 ]; then
        # 21/12/2026 : la signature DNS de bosa.be est cassée, les résolveurs qui vérifient (OVHcloud, Google) répondent SERVFAIL.
        # On redemande l'adresse avec la vérification coupée (+cd) et on la fixe pour cette seule requête. Le certificat HTTPS
        # reste vérifié (curl contrôle le nom du site) : seule la signature DNS est contournée. Le nom du site (public) part chez Google.
        hote="$(sed -E 's#^https?://([^/:]+).*#\1#' <<<"$1")"
        ip="$(command -v dig >/dev/null && dig +short +cd +time=5 +tries=1 @8.8.8.8 "$hote" A | grep -E '^[0-9]+(\.[0-9]+){3}$' | head -n 1 || true)"
        if [ -n "$ip" ]; then
            echo "DNS de $hote refusé par le résolveur : adresse relue avec la vérification DNSSEC coupée"
            curl --fail --silent --show-error --location --max-time 1800 --resolve "$hote:443:$ip" -o "$2" "$1" || true
        fi
    fi
    [ -s "$2" ] || { echo "fichier téléchargé vide"; return 1; }
}

# Appelées dans un « if » (set -e inactif) : chaque étape qui peut échouer finit par « || return 1 ».
zip_sain() { # un zip tronqué ou une page d'erreur HTML échoue ici, avant d'atteindre le chargeur
    unzip -tq "$1" >/dev/null
}

charger() { # $1 = pays ; le CSV arrive sur l'entrée standard
    compose run --rm --no-deps -T sovereign-api node scripts/adresses-officielles.js "$1"
}

pays_be() {
    local r
    for r in bevlg bewal bebru; do
        telecharger "https://opendata.bosa.be/download/best/openaddress-$r.zip" "$TMP/$r.zip" || return 1
        zip_sain "$TMP/$r.zip" || return 1
    done
    # L'en-tête n'est gardé qu'une fois (celui de la Flandre). « sed '$a\' » ajoute le retour à la ligne final qui manquerait :
    # sans lui, la dernière ligne d'un fichier se collerait à la première du suivant.
    {
        unzip -p "$TMP/bevlg.zip" '*.csv' | sed '$a\' || exit 1
        unzip -p "$TMP/bewal.zip" '*.csv' | tail -n +2 | sed '$a\' || exit 1
        unzip -p "$TMP/bebru.zip" '*.csv' | tail -n +2 | sed '$a\' || exit 1
    } | charger be
}

pays_lu() {
    # L'adresse du fichier change à chaque mise à jour et la fiche garde les anciennes : on lit la fiche et on prend la plus récente (la date est dans l'adresse, elle se trie).
    local fiche url
    fiche="$(curl --fail --silent --show-error --location --max-time 120 "https://data.public.lu/api/1/datasets/adresses-georeferencees-bd-adresses/")" || return 1
    url="$(grep -o 'https://download\.data\.public\.lu/resources/adresses-georeferencees-bd-adresses/[^"]*/addresses\.csv' <<<"$fiche" | sort | tail -n 1)"
    [ -n "$url" ] || { echo "adresse de addresses.csv introuvable dans la fiche data.public.lu"; return 1; }
    telecharger "$url" "$TMP/lu.csv" || return 1
    charger lu <"$TMP/lu.csv"
}

pays_ch() {
    telecharger "https://data.geo.admin.ch/ch.swisstopo.amtliches-gebaeudeadressverzeichnis/amtliches-gebaeudeadressverzeichnis_ch/amtliches-gebaeudeadressverzeichnis_ch_2056.csv.zip" "$TMP/ch.zip" || return 1
    zip_sain "$TMP/ch.zip" || return 1
    unzip -p "$TMP/ch.zip" '*.csv' | charger ch
}

echec=0
for p in "${pays[@]}"; do
    log "adresses $p : début"
    if "pays_$p"; then
        log "adresses $p : terminé"
    else
        log "adresses $p : ÉCHEC (voir le bilan du chargeur)"
        echec=1
    fi
    rm -f "$TMP"/*.zip "$TMP"/*.csv
done
exit "$echec"
