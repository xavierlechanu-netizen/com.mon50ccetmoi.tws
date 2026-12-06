#!/usr/bin/env bash
# Cartes de BRouter d'Europe (segments OpenStreetMap, © contributeurs OSM, ODbL), environ 2,4 Go.
# Ne retélécharge qu'une carte plus récente que la nôtre (brouter.de les refait chaque semaine),
# puis redémarre BRouter. À lancer une fois à l'installation, puis chaque semaine par cron :
#   0 4 * * 1 root /opt/mon50cc/sovereign-core/deploy/brouter-segments.sh >> /var/log/mon50cc-brouter.log 2>&1
set -euo pipefail

DIR="${BROUTER_SEGMENTS:-/srv/mon50cc/brouter/segments4}"
SOURCE="https://brouter.de/brouter/segments4"
# Carrés de 5° couvrant l'Europe de l'Ouest et du Centre (Portugal à Pologne, Sicile à Scandinavie du sud), environ 2,4 Go
TUILES="W10_N35 W5_N35 E0_N35 E5_N35 E10_N35 E15_N35 E20_N35 W10_N40 W5_N40 E0_N40 E5_N40 E10_N40 E15_N40 E20_N40 W5_N45 E0_N45 E5_N45 E10_N45 E15_N45 E20_N45 W10_N50 W5_N50 E0_N50 E5_N50 E10_N50 E15_N50 E20_N50 W10_N55 W5_N55 E5_N55 E10_N55 E15_N55 E20_N55"

mkdir -p "$DIR"
change=0
for t in $TUILES; do
  f="$DIR/$t.rd5"
  code=$(curl -fsS -z "$f" -o "$f.part" -w '%{http_code}' "$SOURCE/$t.rd5" || echo erreur)
  if [ "$code" = "200" ] && [ -s "$f.part" ]; then
    mv "$f.part" "$f"   # remplacement d'un seul coup : jamais de carte à moitié écrite
    change=1
    echo "$(date -Is) $t mise à jour"
  else
    rm -f "$f.part"
    [ "$code" = "304" ] || echo "$(date -Is) $t : pas de mise à jour ($code)"
  fi
done

if [ "$change" = 1 ]; then
  cd "$(dirname "$0")/.."
  docker compose -f docker-compose.vps.yml restart brouter
fi
