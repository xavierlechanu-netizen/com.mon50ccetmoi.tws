# BRouter (logiciel libre, MIT) : itinéraires « 50 cc sécurité » calculés sur notre VPS, sans service extérieur.
# Les cartes (segments OpenStreetMap, © contributeurs OSM, ODbL) ne sont pas dans l'image :
# deploy/brouter-segments.sh les télécharge dans /srv/mon50cc/brouter/segments4, monté en lecture seule.
FROM eclipse-temurin:21-jre-alpine

ARG BROUTER_VERSION=1.7.10
ARG BROUTER_SHA256=023fec3ba997758e8cd7ab9e1bae52e962af3f00b57683e3de86b84ffad01532

RUN wget -q -O /tmp/brouter.zip "https://github.com/abrensch/brouter/releases/download/v${BROUTER_VERSION}/brouter-${BROUTER_VERSION}.zip" \
 && echo "${BROUTER_SHA256}  /tmp/brouter.zip" | sha256sum -c - \
 && unzip -q /tmp/brouter.zip -d /tmp \
 && mkdir -p /opt/brouter/profiles2 /opt/brouter/custom \
 && mv "/tmp/brouter-${BROUTER_VERSION}/brouter-${BROUTER_VERSION}-all.jar" /opt/brouter/brouter.jar \
 && mv "/tmp/brouter-${BROUTER_VERSION}/profiles2/lookups.dat" /opt/brouter/profiles2/ \
 && mv "/tmp/brouter-${BROUTER_VERSION}/profiles2/trekking.brf" /opt/brouter/profiles2/mon50cc-velo.brf \
 && rm -rf /tmp/brouter* \
 && adduser -D -H brouter

# Profil vélo : « trekking » de BRouter, sans ce qui suppose de descendre du vélo (la voix ne le dirait pas) :
# escaliers, trottoirs et chemins piétons, contresens. Construction arrêtée si une des 4 lignes a changé.
# Essai du 31/12/2026 sur 28 trajets : 0 m à contresens, sur trottoir ou chemin piéton (882 m avant), distance +0,3 %.
RUN cd /opt/brouter/profiles2 \
 && sed -i -E \
    -e 's/^(assign +allow_steps +=) true .*/\1 false # mon50cc/' \
    -e 's/else if footaccess then 4 *$/else if footaccess then 10000 # mon50cc/' \
    -e 's/else if any_cycleroute then 15 *$/else if any_cycleroute then 10000 # mon50cc/' \
    -e 's/else if \( not footaccess +\) then 100 *$/else if ( true ) then 10000 # mon50cc/' mon50cc-velo.brf \
 && [ "$(grep -c '# mon50cc$' mon50cc-velo.brf)" = 4 ]

COPY sovereign-core/brouter/mon50cc-securite.brf /opt/brouter/profiles2/

USER brouter
EXPOSE 17777
# 4 calculs à la fois au plus, 60 s maximum chacun. Avec 2, une 3e demande tuait la plus ancienne au bout
# de 2 s (« thread-priority-watchdog », HTTP 400) : l'appli passait sur l'IGN (essai du 10/12/2026).
# RGPD : BRouter écrit chaque trajet (adresse IP, départ, arrivée) sur sa sortie standard : jetée.
# Ses erreurs (sortie d'erreur) restent dans le journal Docker.
CMD ["sh", "-c", "exec java -Xmx768m -DmaxRunningTime=60 -cp /opt/brouter/brouter.jar btools.server.RouteServer /segments4 /opt/brouter/profiles2 /opt/brouter/custom 17777 4 0.0.0.0 > /dev/null"]
