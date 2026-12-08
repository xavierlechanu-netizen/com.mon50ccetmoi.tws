# Mon 50cc et moi 🏍️

Plateforme française pour la sécurité routière des conducteurs de cyclomoteurs (50 cc) et de voitures sans permis.

Site : https://mon50ccetmoi.com

## L'application

- Web (PWA), avec une version Android (Trusted Web Activity, dossier `app/`).
- Itinéraires sans autoroute.
- Signalement des dangers et alerte SOS.
- Assistant Nexus Atlas.

## La Boîte Noire (prototype, pas en vente)

Firmware ESP-IDF pour ESP32-C3, dans `hardware/firmware/` :

- trames chiffrées en AES-256-GCM, chaîne de Merkle SHA-256 ;
- au choc d'au moins 3 G, les 30 secondes avant et après sont gardées et signées (ECDSA P-256) ;
- à l'ouverture du boîtier, la clé de signature est détruite ;
- liaison Bluetooth avec le téléphone (Secure Connections).

## Le serveur

Dans `sovereign-core/` : Node.js 22 et PostgreSQL, sur un VPS OVHcloud en France. Les preuves de la Boîte Noire sont gardées 5 ans dans un stockage qui interdit leur modification (S3 Object Lock).

Le site contient encore du code Firebase : voir `docs/PLAN_DEMENAGEMENT_GOOGLE.md`.

## Vente

La vente aux particuliers est fermée pour le moment.

## Développement

```bash
npm ci
npm ci --prefix sovereign-core
npm run dev     # http://localhost:5000
npm test
npm run lint
npm run build
```

Mise en ligne : `sovereign-core/deploy/README.md`.

## Licence

Tous droits réservés : voir `LICENSE`.
