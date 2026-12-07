#!/usr/bin/env bash
# Itinéraires hors de France (Valhalla), un pays à la fois : télécharge la carte OpenStreetMap
# (© contributeurs OSM, ODbL, extrait Geofabrik), refait les tuiles de routage si elle a changé, puis
# redémarre le Valhalla de ce pays. (Construits ensemble, Belgique + Luxembourg + Suisse plantent.)
# La construction prend ~3 Go de RAM : plafonnée à 3 Go et 2 cœurs pour ne pas affamer l'API SOS.
#   deploy/valhalla-tuiles.sh be|lu|ch
# Chaque semaine par cron (voir install.sh) :  0 1 * * 1 root .../valhalla-tuiles.sh be ; ... lu ; ... ch
set -euo pipefail

CODE="${1:?pays : be, lu ou ch}"
case "$CODE" in
  be) PAYS=belgium;     BBOX=2.5,49.45,6.45,51.55 ;;
  lu) PAYS=luxembourg;  BBOX=5.7,49.4,6.55,50.2 ;;
  ch) PAYS=switzerland; BBOX=5.9,45.8,10.5,47.9 ;;
  *) echo "pays inconnu : $CODE"; exit 1 ;;
esac
DIR="${VALHALLA_DIR:-/srv/mon50cc/valhalla}/$CODE"
ELEV="${VALHALLA_DIR:-/srv/mon50cc/valhalla}/elevation"   # altitudes SRTM (Tilezen) : donnent les pentes aux tuiles
IMAGE="ghcr.io/valhalla/valhalla:3.6.0"   # la même que docker-compose.vps.yml

mkdir -p "$DIR"
f="$DIR/$PAYS.osm.pbf"
change=0
[ -s "$DIR/tiles.tar" ] || [ "${VALHALLA_FORCE:-0}" = 1 ] || change=1
[ "${VALHALLA_FORCE:-0}" = 1 ] && change=1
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

mkdir -p "$ELEV"
if [ ! -e "$ELEV/.$CODE" ]; then   # altitudes de ce pays, une fois (environ 200 Mo)
  docker run --rm --entrypoint sh --memory 1g -v "$ELEV:/elevation" "$IMAGE" -c "valhalla_build_elevation --from-bbox=$BBOX --outdir=/elevation -p 4"
  touch "$ELEV/.$CODE"
fi

docker run --rm --entrypoint sh --memory 3g --memory-swap 3g --cpus 2 -v "$DIR:/data" -v "$ELEV:/elevation:ro" "$IMAGE" -c "
  set -e
  rm -rf /data/tiles /data/tiles.tar.part
  valhalla_build_config --mjolnir-tile-dir /data/tiles --mjolnir-tile-extract /data/tiles.tar \
    --additional-data-elevation /elevation --mjolnir-admin /data/admin.sqlite --mjolnir-timezone /data/tz.sqlite --httpd-service-listen 'tcp://*:8002' > /data/valhalla.json
  valhalla_build_admins -c /data/valhalla.json /data/$PAYS.osm.pbf
  valhalla_build_tiles -c /data/valhalla.json /data/$PAYS.osm.pbf
  find /data/tiles -type f | sort -n | tar -cf /data/tiles.tar.part --no-recursion -T -
  mv /data/tiles.tar.part /data/tiles.tar
  rm -rf /data/tiles
"
echo "$(date -Is) tuiles $CODE refaites"
cd "$(dirname "$0")/.."
docker compose -f docker-compose.vps.yml restart "valhalla-$CODE" 2>/dev/null || true
