#!/usr/bin/env bash
# Itinéraires hors de France (Valhalla) : télécharge les cartes OpenStreetMap (© contributeurs OSM, ODbL,
# extraits Geofabrik) des pays servis, refait les tuiles de routage si une carte a changé, puis
# redémarre Valhalla. La construction prend ~3 Go de RAM : plafonnée à 3 Go et 2 cœurs pour ne pas
# affamer l'API SOS. À lancer une fois à l'installation, puis chaque semaine par cron :
#   0 4 * * 2 root /opt/mon50cc/sovereign-core/deploy/valhalla-tuiles.sh >> /var/log/mon50cc-valhalla.log 2>&1
set -euo pipefail

DIR="${VALHALLA_DIR:-/srv/mon50cc/valhalla}"
IMAGE="ghcr.io/valhalla/valhalla:3.6.0"   # la même que docker-compose.vps.yml
PAYS="${VALHALLA_PAYS:-belgium luxembourg switzerland}"

mkdir -p "$DIR"
change=0
[ -s "$DIR/tiles.tar" ] || change=1
for p in $PAYS; do
  f="$DIR/$p.osm.pbf"
  code=$(curl -fsSL -z "$f" -o "$f.part" -w '%{http_code}' "https://download.geofabrik.de/europe/$p-latest.osm.pbf" || echo erreur)
  if [ "$code" = "200" ] && [ -s "$f.part" ]; then
    mv "$f.part" "$f"   # remplacement d'un seul coup : jamais de carte à moitié écrite
    change=1
    echo "$(date -Is) $p mis à jour"
  else
    rm -f "$f.part"
    [ "$code" = "304" ] || echo "$(date -Is) $p : pas de mise à jour ($code)"
  fi
done
[ "$change" = 1 ] || exit 0

pbf=""; for p in $PAYS; do pbf="$pbf /data/$p.osm.pbf"; done
docker run --rm --entrypoint sh --memory 3g --memory-swap 3g --cpus 2 -v "$DIR:/data" "$IMAGE" -c "
  set -e
  rm -rf /data/tiles /data/tiles.tar.part
  valhalla_build_config --mjolnir-tile-dir /data/tiles --mjolnir-tile-extract /data/tiles.tar \
    --mjolnir-admin /data/admin.sqlite --mjolnir-timezone /data/tz.sqlite --httpd-service-listen 'tcp://*:8002' > /data/valhalla.json
  valhalla_build_admins -c /data/valhalla.json $pbf
  valhalla_build_tiles -c /data/valhalla.json $pbf
  find /data/tiles -type f | sort -n | tar -cf /data/tiles.tar.part --no-recursion -T -
  mv /data/tiles.tar.part /data/tiles.tar
  rm -rf /data/tiles
"
echo "$(date -Is) tuiles refaites"
cd "$(dirname "$0")/.."
docker compose -f docker-compose.vps.yml restart valhalla 2>/dev/null || true
