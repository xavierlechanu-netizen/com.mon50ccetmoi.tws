#!/usr/bin/env bash
# Index de recherche d'adresse (Photon) d'un pays : extrait GraphHopper (environ 2 Go à télécharger),
# décompressé dans /srv/mon50cc/photon/<pays>/photon_data (un Photon par pays : be, lu, ch). À lancer une
# fois par pays ; GraphHopper ne les met pas à jour souvent (BE : juillet 2025).
#   deploy/photon-index.sh be
set -euo pipefail

command -v bzip2 >/dev/null || { echo "bzip2 manquant : sudo apt-get install -y bzip2"; exit 1; }
PAYS="${1:?code pays à 2 lettres (be, lu, ch)}"
DIR="${PHOTON_DIR:-/srv/mon50cc/photon}/$PAYS"
SOURCE="https://download1.graphhopper.com/public/extracts/by-country-code/$PAYS"

mkdir -p "$DIR"
# « latest » est un lien de 81 octets : on lit le nom du fichier daté dans l'index du dossier
fichier=$(curl -fsSL "$SOURCE/" | grep -o "photon-db-$PAYS-[0-9]*\.tar\.bz2" | sort -u | tail -1)
[ -n "$fichier" ] || { echo "aucun index pour $PAYS"; exit 1; }
curl -fsSL -o "$DIR/$fichier" "$SOURCE/$fichier"
curl -fsSL "$SOURCE/$fichier.md5" | (cd "$DIR" && md5sum -c -)
rm -rf "$DIR/photon_data.new"
mkdir "$DIR/photon_data.new"
tar -xjf "$DIR/$fichier" -C "$DIR/photon_data.new" --strip-components=1
rm -f "$DIR/$fichier"
chown -R 999:999 "$DIR/photon_data.new"   # l'utilisateur « photon » de l'image
rm -rf "$DIR/photon_data.old"
[ -d "$DIR/photon_data" ] && mv "$DIR/photon_data" "$DIR/photon_data.old"
mv "$DIR/photon_data.new" "$DIR/photon_data"
rm -rf "$DIR/photon_data.old"
echo "$(date -Is) index $PAYS installé ; redémarrer : docker compose -f docker-compose.vps.yml restart photon-$PAYS"
