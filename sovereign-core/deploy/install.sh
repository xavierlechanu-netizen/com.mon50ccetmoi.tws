#!/usr/bin/env bash
# ============================================================================
# Préparation d'un VPS OVHcloud neuf (Ubuntu 24.04 / 26.04 ou Debian 12 / 13) pour mon50ccetmoi.
# À lancer en root, depuis le dépôt cloné (on peut le relancer sans risque) :
#   sudo sovereign-core/deploy/install.sh
#
# Ce que fait le script :
#   - installe Docker (dépôt officiel, sinon paquets de la distribution) et git
#   - pare-feu : seuls SSH, HTTP et HTTPS entrent
#   - SSH : connexion par clé uniquement, SI une clé est déjà installée (sinon, rien ne change)
#   - mises à jour de sécurité automatiques
#   - 2 Go de swap si le serveur n'en a pas
#   - crée sovereign-core/.env avec des secrets neufs (mot de passe de la base,
#     clés JWT, phrase de chiffrement des sauvegardes) — jamais écrasé s'il existe
#   - programme la sauvegarde chaque nuit à 3 h 30
# Il ne démarre rien : il reste à compléter .env (clés S3, domaine), voir deploy/README.md.
# ============================================================================
set -euo pipefail

# shellcheck source-path=SCRIPTDIR source=lib.sh
. "$(dirname "$0")/lib.sh"

[ "$(id -u)" -eq 0 ] || die "lancez ce script en root (sudo)"
# shellcheck disable=SC1091
. /etc/os-release
case "${ID:-}" in
    debian|ubuntu) ;;
    *) die "système non prévu : ${PRETTY_NAME:-inconnu} (Ubuntu ou Debian attendu)" ;;
esac
export DEBIAN_FRONTEND=noninteractive

log "1/7 Paquets de base"
apt-get update -q
apt-get install -y -q ca-certificates curl gnupg git openssl ufw unattended-upgrades cron

log "2/7 Docker"
if ! command -v docker >/dev/null 2>&1; then
    # Dépôt officiel de Docker s'il connaît déjà cette version du système (${VERSION_CODENAME}) ;
    # sinon (version très récente), paquets de la distribution, un peu moins à jour.
    if curl -fsSL -o /dev/null "https://download.docker.com/linux/${ID}/dists/${VERSION_CODENAME}/Release"; then
        install -m 0755 -d /etc/apt/keyrings
        curl -fsSL "https://download.docker.com/linux/${ID}/gpg" -o /etc/apt/keyrings/docker.asc
        chmod a+r /etc/apt/keyrings/docker.asc
        echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/${ID} ${VERSION_CODENAME} stable" \
            > /etc/apt/sources.list.d/docker.list
        apt-get update -q
        apt-get install -y -q docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
    else
        log "Dépôt Docker pas encore prêt pour ${PRETTY_NAME:-ce système} : paquets de la distribution."
        apt-get install -y -q docker.io
        apt-get install -y -q docker-compose-v2 || apt-get install -y -q docker-compose
    fi
fi
systemctl enable --now docker
docker compose version >/dev/null 2>&1 || die "Docker Compose v2 introuvable (commande « docker compose »)"

log "3/7 Pare-feu (SSH, HTTP, HTTPS seulement)"
ufw default deny incoming
ufw default allow outgoing
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp
ufw --force enable
# Note : Docker ouvre lui-même les ports qu'il publie. Seul Caddy en publie (80 et 443) ;
# la base et l'API n'en publient aucun (voir docker-compose.vps.yml).

log "4/7 SSH : connexion par clé uniquement"
# Seulement si l'administrateur a déjà une clé installée : sans elle, couper les mots de passe
# l'enfermerait dehors. Le fichier « 10-… » passe avant « 50-cloud-init.conf » des images cloud
# (pour sshd, la première valeur lue l'emporte).
admin_user="${SUDO_USER:-root}"
admin_home="$(getent passwd "$admin_user" | cut -d: -f6)"
ssh_conf=/etc/ssh/sshd_config.d/10-mon50cc.conf
if grep -qsE '^[[:space:]]*(ssh-(ed25519|rsa)|ecdsa-sha2-|sk-)' "$admin_home/.ssh/authorized_keys"; then
    cat > "$ssh_conf" <<'EOF'
# mon50ccetmoi (deploy/install.sh) : connexion SSH par clé uniquement
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
EOF
    if sshd -t; then
        systemctl reload ssh 2>/dev/null || systemctl reload sshd
        log "SSH : mots de passe refusés désormais ; la clé de « $admin_user » reste valable."
    else
        rm -f "$ssh_conf"
        log "ATTENTION : sshd refuse cette configuration, SSH n'est pas modifié."
    fi
else
    log "ATTENTION : aucune clé SSH pour « $admin_user » : la connexion par mot de passe reste ouverte."
    log "            Installez votre clé (deploy/README.md, étape 3), puis relancez ce script."
fi

log "5/7 Mises à jour de sécurité automatiques"
cat > /etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF

log "6/7 Swap"
if [ "$(swapon --show --noheadings | wc -l)" -eq 0 ]; then
    fallocate -l 2G /swapfile
    chmod 600 /swapfile
    mkswap /swapfile
    swapon /swapfile
    grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

log "7/7 Fichier .env et sauvegarde nocturne"
if [ -e "$ENV_FILE" ]; then
    log "$ENV_FILE existe déjà : laissé tel quel."
else
    "$CORE_DIR/deploy/make-env.sh"
fi

cat > /etc/cron.d/mon50cc-backup <<EOF
# Sauvegarde chiffrée de la base mon50ccetmoi, chaque nuit à 3 h 30
30 3 * * * root $CORE_DIR/deploy/backup.sh >> /var/log/mon50cc-backup.log 2>&1
EOF
chmod 644 /etc/cron.d/mon50cc-backup

# Site mis à jour tout seul après chaque fusion sur main (deploy/auto-update.sh ; l'API reste manuelle).
cat > /etc/cron.d/mon50cc-auto-update <<EOF
# Mise à jour automatique du site mon50ccetmoi depuis main, toutes les 5 minutes
*/5 * * * * root $CORE_DIR/deploy/auto-update.sh >> /var/log/mon50cc-auto-update.log 2>&1
EOF
chmod 644 /etc/cron.d/mon50cc-auto-update

# Cartes de l'itinéraire « 50 cc sécurité » (BRouter) : brouter.de les refait chaque semaine.
cat > /etc/cron.d/mon50cc-brouter <<EOF
# Cartes BRouter, chaque lundi à 1 h UTC, Mistral coupé (ne télécharge que les cartes plus récentes)
0 1 * * 1 root $CORE_DIR/deploy/brouter-segments.sh >> /var/log/mon50cc-brouter.log 2>&1
EOF
chmod 644 /etc/cron.d/mon50cc-brouter

# Tuiles Valhalla (itinéraires hors de France) : cartes Geofabrik, chaque lundi à 1 h UTC, en même temps que BRouter, Mistral coupé, un pays après l'autre (3 Go de RAM le temps de la construction).
cat > /etc/cron.d/mon50cc-valhalla <<EOF
0 1 * * 1 root for p in be lu ch; do $CORE_DIR/deploy/valhalla-tuiles.sh \$p; done >> /var/log/mon50cc-valhalla.log 2>&1
EOF
chmod 644 /etc/cron.d/mon50cc-valhalla

# Adresses officielles (registres belge, luxembourgeois, suisse) : chaque mardi à 2 h UTC, après BRouter et Valhalla du lundi.
cat > /etc/cron.d/mon50cc-adresses <<EOF
0 2 * * 2 root $CORE_DIR/deploy/adresses-officielles.sh >> /var/log/mon50cc-adresses.log 2>&1
EOF
chmod 644 /etc/cron.d/mon50cc-adresses

# Mistral (5 Go de RAM une fois chargé) coupé chaque nuit de 1 h à 5 h, heure de Paris, été comme hiver : ce cron ne gère pas
# CRON_TZ, on le lance aux deux heures UTC possibles et la commande vérifie l'heure de Paris.
# la RAM sert aux sauvegardes et aux reconstructions de cartes. Nexus Atlas répond « Réessayez plus tard » ;
# les urgences (SOS) ne passent jamais par Mistral.
cat > /etc/cron.d/mon50cc-nuit <<EOF
0 23,0 * * * root [ "\$(TZ=Europe/Paris date +\\%H)" = 01 ] && docker compose -f $CORE_DIR/docker-compose.vps.yml stop nexus-ia >> /var/log/mon50cc-nuit.log 2>&1
0 3,4 * * * root [ "\$(TZ=Europe/Paris date +\\%H)" = 05 ] && docker compose -f $CORE_DIR/docker-compose.vps.yml start nexus-ia >> /var/log/mon50cc-nuit.log 2>&1
EOF
chmod 644 /etc/cron.d/mon50cc-nuit

# Journaux des tâches programmées : tournants, gardés 8 semaines au plus.
# « su root root » : sous Ubuntu, /var/log est aussi accessible en écriture au groupe syslog, et
# logrotate refuse alors de tourner les journaux si on ne lui dit pas sous quel compte le faire.
cat > /etc/logrotate.d/mon50cc <<'EOF'
/var/log/mon50cc-backup.log /var/log/mon50cc-auto-update.log /var/log/mon50cc-brouter.log /var/log/mon50cc-valhalla.log /var/log/mon50cc-adresses.log /var/log/mon50cc-nuit.log {
    weekly
    rotate 8
    compress
    missingok
    notifempty
    su root root
}
EOF
chmod 644 /etc/logrotate.d/mon50cc

log "Préparation terminée. Étapes suivantes : deploy/README.md (compléter .env, DNS, démarrage)."
