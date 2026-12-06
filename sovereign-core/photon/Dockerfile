# Photon (logiciel libre, Apache 2.0) : recherche d'adresse hors de France, sur notre VPS, sans service extérieur.
# L'index (OpenStreetMap, © contributeurs OSM, ODbL) n'est pas dans l'image : deploy/photon-index.sh le
# télécharge dans /srv/mon50cc/photon/photon_data, monté en écriture (Elasticsearch y garde ses verrous).
FROM eclipse-temurin:17-jre

ARG PHOTON_VERSION=0.7.4
ARG PHOTON_SHA256=5cf6effb274504c1d2d088efe7c7a10fbd1e30de3215a260451f68cc57186601

ADD https://github.com/komoot/photon/releases/download/${PHOTON_VERSION}/photon-${PHOTON_VERSION}.jar /opt/photon/photon.jar
RUN echo "${PHOTON_SHA256}  /opt/photon/photon.jar" | sha256sum -c - \
 && chmod 644 /opt/photon/photon.jar \
 && useradd -r -M photon

USER photon
EXPOSE 2322
# 768 Mo de tas. RGPD : la sortie standard est jetée ; les erreurs (sortie d'erreur) restent dans le journal Docker.
CMD ["sh", "-c", "exec java -Xmx768m -jar /opt/photon/photon.jar -data-dir /photon -listen-ip 0.0.0.0 -listen-port 2322 > /dev/null"]
