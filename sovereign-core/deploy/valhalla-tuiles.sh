#!/usr/bin/env bash
# Itinéraires hors de France (Valhalla), un pays à la fois : télécharge la carte OpenStreetMap
# (© contributeurs OSM, ODbL, extrait Geofabrik), refait les tuiles de routage si elle a changé, puis
# redémarre le Valhalla de ce pays. (Construits ensemble, Belgique + Luxembourg + Suisse plantent.)
# La construction prend ~3 Go de RAM : plafonnée à 3 Go et 2 cœurs pour ne pas affamer l'API SOS.
#   deploy/valhalla-tuiles.sh be|lu|ch
# Chaque semaine par cron (voir install.sh) :  0 4 * * 2 root .../valhalla-tuiles.sh be ; ... lu ; ... ch
set -euo pipefail

CODE="${1:?pays : be, lu ou ch}"
case "$CODE" in
  be) PAYS=belgium ;;
  lu) PAYS=luxembourg ;;
  ch) PAYS=switzerland ;;
  *) echo "pays inconnu : $CODE"; exit 1 ;;
esac
DIR="${VALHALLA_DIR:-/srv/mon50cc/valhalla}/$CODE"
IMAGE="ghcr.io/valhalla/valhalla:3.6.0"   # la même que docker-compose.vps.yml

mkdir -p "$DIR"
f="$DIR/$PAYS.osm.pbf"
change=0
[ -s "$DIR/tiles.tar" ] || change=1
code=$(curl -fsSL -z "$f" -o "$f.part" -w '%{http_code}' "https://download.geofabrik.de/europe/$PAYS-latest.osm.pbf" || echo erreur)
if [ "$code" = "200" ] && [ -s "$f.part" ]; then
  mv "$f.part" "$f"   # remplacement d'un seul coup : jamais de carte à moitié écrite
  change=1
  echo "$(date -Is) $PAYS mis à jour"
else
  rm -f "$f.part"
  [ "$code" = "304" ] || echo "$(date -Is) $PAYS : pas de mise à jour ($code)"
fi
[ "$change" = 1 ] || exit 0

docker run --rm --entrypoint sh --memory 3g --memory-swap 3g --cpus 2 -v "$DIR:/data" "$IMAGE" -c "
  set -e
  rm -rf /data/tiles /data/tiles.tar.part
  valhalla_build_config --mjolnir-tile-dir /data/tiles --mjolnir-tile-extract /data/tiles.tar \
    --mjolnir-admin /data/admin.sqlite --mjolnir-timezone /data/tz.sqlite --httpd-service-listen 'tcp://*:8002' > /data/valhalla.json
  valhalla_build_admins -c /data/valhalla.json /data/$PAYS.osm.pbf
  valhalla_build_tiles -c /data/valhalla.json /data/$PAYS.osm.pbf
  find /data/tiles -type f | sort -n | tar -cf /data/tiles.tar.part --no-recursion -T -
  mv /data/tiles.tar.part /data/tiles.tar
  rm -rf /data/tiles
"
echo "$(date -Is) tuiles $CODE refaites"
cd "$(dirname "$0")/.."
docker compose -f docker-compose.vps.yml restart "valhalla-$CODE" 2>/dev/null || true
