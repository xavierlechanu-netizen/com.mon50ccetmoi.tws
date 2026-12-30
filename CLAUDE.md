# CLAUDE.md — Guide d'Ingénierie & Contexte Maître (`mon50ccetmoi.com`)

Ce fichier est lu automatiquement par **Claude Code** au démarrage de chaque session. Il définit l'architecture, les commandes, les standards de sécurité (OWASP ASVS v5.0.0 / NIST CSF 2.0) et la feuille de route de migration souveraine vers **OVHcloud**.

---

## 1. Vue d'Ensemble du Projet & Modèle Économique

**`mon50ccetmoi.com`** est une plateforme française InsureTech & IoT dédiée à la sécurité routière des conducteurs de cyclomoteurs (50cc) et de Voitures Sans Permis (VSP).
* **Modèle économique** — l'application est gratuite pour attirer un maximum d'utilisateurs ; les revenus viennent du boîtier et des rapports assureurs : Abonnement **GOLD de l'application : 29 €/an**, sans reconduction, vendu sur le web seulement (GPS et sécurité toujours gratuits ; gratuit à vie pour les comptes créés **avant le 26/11/2026**, « Fondateurs » ; la Boîte Noire+ n'est pas comprise, décision du 30/11/2026), boîtier **« Boîte Noire Aragon REV3 » (ESP32-C3)** avec abonnement **Boîte Noire+** (4,99 €/mois ou 50 €/an, caution 49,99 €), portail **B2B Assureurs** (rapport de sinistre en 3 paliers : Standard 49,99 €, Approfondi 89,99 €, Expertise complète + reconstitution IA 199,99 € HT — source : `functions/api/payments-catalog.js`) et réseau **Garages Partenaires** (droit d'entrée 50 € TTC payé une seule fois, à vie, sans abonnement : `GARAGE_FEE`, décision du 25/11/2026).
* **Vente aux particuliers fermée** depuis le 30/11/2026, tant qu'il n'y a pas de médiateur de la consommation (`PAYMENTS_OPEN_PRODUCTS=GARAGE_FEE` sur le VPS) : ne rien rouvrir sans l'accord explicite de l'utilisateur.
* **Cap stratégique prioritaire (Souveraineté OVHcloud)** : Sortir intégralement des services américains (Google Cloud / Firebase) au profit de notre pile autonome propriétaire située dans `sovereign-core/` (Node.js 22 LTS + PostgreSQL 16/PostGIS + Stockage S3 Object Lock WORM + OVHcloud AI Endpoints Mistral).

---

## 2. Commandes Essentielles de Développement, Test et Déploiement

```bash
# 1. Développement & Compilation Frontend (Vite 8)
npm run dev                  # Serveur de développement local sur http://localhost:5000
npm run build                # Exécute scripts/sanitize-encoding.js (UTF-8) puis vite build -> dist/

# 2. Tests Unitaires & Qualité du Code
npm test                     # Jest, hors règles Firebase (Jest ne lit que le dossier tests/, pas les copies sous .claude/worktrees)
npm run lint                 # Vérification statique ESLint 9

# 3. Pile Souveraine Autonome (OVHcloud Ready)
cd sovereign-core && docker compose up -d --build   # Lance PostgreSQL 16/PostGIS + API Node.js 22 + WORM storage
node sovereign-core/server/index.js                 # Démarrage direct du serveur souverain (port 8080)

# 4. Firmware Embarqué C ESP32-C3 ("Boîte Noire Aragon REV3")
npm run firmware:build       # Compilation ESP-IDF (idf.py -C hardware/firmware build)
npm run firmware:flash       # Flash série (idf.py -C hardware/firmware flash)
npm run firmware:provision -- --port <port>   # Mise en service usine : clé faite dans la puce, numéro lié par le serveur (tools/mise_en_service.py)

# 5. Déploiement Production : le VPS OVHcloud (site + API) depuis le 18/11/2026
#    mon50ccetmoi.com, www et api.mon50ccetmoi.com pointent vers le VPS (159.173.138.133, DNS chez Amen.fr).
#    Fusionner une PR sur main suffit pour le SITE : le VPS reprend main toutes les 5 minutes et le
#    republie (deploy/auto-update.sh, cron ; journal /var/log/mon50cc-auto-update.log).
#    L'API n'est PAS reconstruite d'office (alertes SOS) : quand check.sh dit « API pas à jour » :
ssh ubuntu@159.173.138.133 'cd /opt/mon50cc/sovereign-core && sudo docker compose -f docker-compose.vps.yml up -d --build'
ssh ubuntu@159.173.138.133 'sudo /opt/mon50cc/sovereign-core/deploy/check.sh'    # Bilan de santé
git push repo2 origin/main:refs/heads/main   # Synchronise le dépôt miroir (com.mon50ccetmoi.tws.git)
# Plus en production : GitHub Pages (garde une copie du site, ne sert plus le domaine) et
# Firebase Hosting (mon50ccetmoi.web.app) : éteint le 19/11/2026. Retour arrière DNS : sovereign-core/deploy/README.md, étape 12.
```

---

## 3. Architecture des Répertoires

| Répertoire / Fichier | Rôle et Responsabilité |
| :--- | :--- |
| `sovereign-core/` | **Nouvelle architecture 100 % autonome (Zéro Google/Firebase)** destinée à OVHcloud (`GRA`/`RBX`). |
| `├── server/index.js` | Démarrage, en-têtes, limites communes et santé du serveur HTTP REST (`node:http`) : auth, upload télémétrie boîte noire, provisionnement des boîtiers, webhook Revolut, RGPD (anonymisation), santé `/api/v1/health`. Stockage **PostgreSQL** si `DATABASE_URL` (obligatoire en production), mémoire sinon. Pas encore de WebSockets ni de routes hazards. |
| `├── server/routes/` · `commun.js` | Les routes, un fichier par domaine (`sos`, `comptes`, `boitiers`, `dangers`, `groupes`, `points`, `meteo`, `paiements`, `nexus`, `rgpd`) : chacun répond, ou rend `NEXT` et `index.js` essaie le suivant. |
| `├── server/store-pg.js` · `store-memory.js` | Couche d'accès aux données (même contrat). Testée sur un vrai PostgreSQL portable : `tests/sovereign-pg.test.js` (schéma de production sans PostGIS). |
| `├── Dockerfile` | Image du serveur (Node 22, `npm install` de `pg`, utilisateur non privilégié). |
| `├── docker-compose.vps.yml` · `deploy/` | Mise en ligne sur **un seul VPS OVHcloud** (VPS-2, Ubuntu 26.04, Gravelines) : Caddy (HTTPS auto), PostgreSQL sans port publié, `install.sh` (Docker, pare-feu, SSH par clé, secrets), `check.sh` (bilan de santé), `backup.sh`/`restore.sh` (sauvegardes chiffrées vers l'Object Storage), `publish-site.sh` (le site servi par Caddy, bascule atomique), `auto-update.sh` (le site republié tout seul depuis main, toutes les 5 min), `set-secret.sh` et `windows/saisir-cles.cmd` (saisie des clés sans les afficher), `rgpd-firebase.sh` (effacements de compte à finir dans Firebase, étape 13). **En production depuis le 18/11/2026.** Jour J : `scripts/import-firebase-users.js` importe les comptes Firebase (empreintes vérifiées puis converties à la 1re connexion). Guide pas à pas : `deploy/README.md`. |
| `├── brouter/` | BRouter sur le VPS (conteneur `brouter`, route Caddy `GET /brouter`, cartes de France par `deploy/brouter-segments.sh`) : profil `mon50cc-securite.brf` (évite routes rapides à camions, fortes montées, descentes en lacets, routes abîmées ; la nuit, routes non éclairées et forêts). Trajets jamais gardés dans les journaux (RGPD). Banc d'essai : `banc-trajets.mjs`. |
| `├── server/crypto-auth.js` | Hachage mot de passe `scrypt` (N=16384, sel 32o, timing-safe) et jetons JWT asymétriques `ES256` (ECDSA P-256). |
| `├── server/storage-worm.js` | Coffre local des preuves (`chmod 0o444`, empreinte `SHA-256`) : **développement et tests uniquement**, refusé en production. |
| `├── server/storage-worm-s3.js` | Coffre de production : S3 Object Lock mode **COMPLIANCE** (OVHcloud), rétention 5 ans, `ChecksumSHA256`, relecture par `VersionId`. Démarrage refusé si `WORM_S3_BUCKET` absent ou bucket sans Object Lock. |
| `├── db/schema.sql` | Schéma PostgreSQL 16 + PostGIS (`GEOGRAPHY(POINT, 4326)`, index `GIST`) + triggers PL/pgSQL d'immuabilité forensique. |
| `├── client/sovereign-sdk.js` | SDK client léger (`window.SovereignClient`) destiné à remplacer le SDK Firebase dans `src/js/`. |
| `└── CAHIER_DES_CHARGES_OVHCLOUD.md` | Spécifications complètes pour l'équipe avant-vente / Programme Startup OVHcloud. |
| `hardware/firmware/` | **Firmware C ESP-IDF v5.x pour microcontrôleur ESP32-C3 (Boîte Noire REV3)**. |
| `├── main/main.c` | Tâche temps réel 10 Hz (`telemetry_task`), acquisition IMU/GPS, zeroization en 2 étapes, transmission BLE. |
| `├── components/blackbox/` | Anneau de trames (42 par secteur), chiffrement `AES-256-GCM`, chaîne de Merkle `SHA-256`, en-tête journalisé (anti-usure), reprise après redémarrage. **Au choc ≥ 3 G** : fenêtre ±30 s figée hors de l'anneau (6 emplacements) et signée `ECDSA P-256` sur SHA-256(graine ‖ 1re trame ‖ dernière trame ‖ racine) ; libérée seulement après acquittement. Protocole : `hardware/firmware/README.md`. Testé sur PC par `tests/firmware-signed-event.test.js` (banc `tests/firmware-host/`). |
| `├── components/tamper/` | Détection d'ouverture par interruption `IRAM_ATTR`, qui ne fait que lever un drapeau. Ensuite, hors ISR : clé de signature détruite, accidents signés conservés, eFuse « ouvert » gravé (`hardware/firmware/README.md`, « Ouverture du boîtier »). |
| `└── idf_stubs/` | En-têtes de compatibilité ESP-IDF/FreeRTOS pour l'analyse statique `clangd` (0 erreur / 0 warning). |
| `src/` | **Frontend Web & PWA Multi-Pages (Vite)** compilé vers `dist/`. |
| `├── app.html` | Cockpit principal GPS sans autoroute, HUD, radar dangers, mode cortège, *Guardian Angel*, copilote vocal *Nexus Atlas*. |
| `├── b2b-assureur.html` | Portail B2B pour compagnies d'assurance (consultation et vérification cryptographique des rapports de sinistres). |
| `├── admin-blackbox.html` | Console d'administration de la flotte de boîtiers Boîte Noire et audit de la chaîne de Merkle. |
| `├── js/app-core.js` | Initialisation de l'application, état global partagé (`window.map`, `window.currentPosition`, etc.), géolocalisation. |
| `├── js/app-map.js` | Contrôleur cartographique : membres en ligne, territoires (via l'API `google.maps` souveraine ci-dessous). |
| `├── js/route-planner.js` | Itinéraire sans autoroute : recherche de destination, calcul, tracé, bandeau de guidage (aucun renvoi vers un GPS externe : il ne sait pas éviter les autoroutes) (`calculateRouteSansAutoroute`, `cancelRoute`, `searchDestination`). |
| `├── js/hazard-reports.js` | Signalements de dangers : menu, enregistrement, affichage de ceux de la communauté sur la carte. |
| `├── js/crit-air.js` · `zfe-zones.js` | Vignette Crit'Air calculée sur place (arrêté du 21/06/2016, sources dans l'en-tête) dans « Mon Véhicule », lien vers le seul site officiel certificat-air.gouv.fr (aucune vente). Alerte à l'entrée d'une ZFE : périmètres `public/data/zfe.geojson` refaits par `scripts/build-zfe-geojson.js` depuis transport.data.gouv.fr (ODbL). |
| `├── js/gmaps-compat.js` | **Carte souveraine, zéro Google** : installe `window.google.maps` (Map, Marker, InfoWindow, Polyline, Geocoder, DirectionsService, Autocomplete…) sur Leaflet + fond Plan IGN. `window.map` est une carte Leaflet. |
| `├── js/map-engine.js` | Services sans clé : itinéraire **« 50 cc sécurité »** de notre BRouter (`computeSafeRoute`, `CONFIG.SOVEREIGN.BROUTER_URL`, réglages nuit et à deux), repli sur l'itinéraire IGN `bdtopo-pgr` s'il échoue ; **autoroutes interdites** et durées plafonnées à 45 km/h dans les deux cas ; géocodage/autocomplétion IGN. |
| `├── public/vendor/leaflet/` | Leaflet 1.9.4 auto-hébergé (plus de CDN unpkg). |
| `├── js/sovereign.js` · `sovereign-session.js` | Branchement de l'appli sur le serveur souverain (`CONFIG.SOVEREIGN`) : `window.sovereignClient`, connexion en parallèle de Firebase, **jeton SOS** de 30 jours (n'ouvre que `/api/v1/sos`) utilisé par `sos-alert.js`. |
| `├── js/app-features.js` | Fonctionnalités métier (Guardian Angel, roadbooks, météo vigilance, carnet d'entretien, points). |
| `├── js/app-ui.js` | Interface utilisateur, mode parking, alerte chute SOS. |
| `├── js/i18n.js` | Système multilingue (`window.t`, `window.updateI18N`, `window.updateUILabels`). |
| `├── js/actionRegistry.js` | Registre d'actions ES Modules (`registerAction`, `getAction`) pour le délégateur d'événements sécurisé. |
| `└── js/dom-security.js` | Bouclier anti-XSS Zero-Trust (surcharge `.innerHTML` via `DOMPurify` et délégation d'événements `data-action`). |
| `functions/` | **Plus de Cloud Functions** (retirées le 30/11/2026). Reste seulement le code partagé avec le serveur souverain : `api/` (catalogue des prix, factures, règles des points, signature Revolut, cœur Boîte Noire) et `scripts/export-points-firestore.js`. |
| `tests/` | **Suites de tests unitaires Jest** (`sovereign-core.test.js`, `blackbox-core.test.js`, `dom-security.test.js`, etc.). |

---

## 4. Règles d'Or Techniques & Sécurité (À respecter impérativement)

**Avant tout (Xavier, 07/12/2026)** : relire le changement **deux fois** avant tout build, dans une étape à part ; ne **jamais** mettre une information non vérifiée (appli, carnet de Nexus Atlas, documents) : pour chaque phrase publiée, avoir ouvert la source qui la prouve, sinon la retirer.

**Sources constructeurs 50 cc** (pages ouvertes le 07/12/2026 ; réécrire les chiffres avec nos mots, ne pas recopier ni republier les manuels) :
* Yamaha : https://www.yamaha-motor.eu/fr/fr/service-support/owner-manuals/library/ (Scooters → 50cc). Manuels en français : Aerox 50 (2018), BW's 50N (2013-2016), Jog 50R (2014-2015), Neo's 50 2 temps (2015-2016), Neo's 50 4 temps (2018).
* Peugeot Motocycles : https://www.peugeot-motocycles.fr/documentation (manuels en français : Kisbee, Django, Speedfight, Tweet…).
* Honda : https://www.hondamotopub.com/HMEE (français disponible, mais aucun scooter 50 cc de route, seulement la CRF50F tout-terrain).
* Baotian / Jordon : https://baotian-france.fr (fiches produits seulement).
* Aucune page officielle trouvée pour Piaggio, Vespa, Aprilia, Kymco, SYM. ManualsLib, ManualMachine, Scribd et 50factory **ne sont pas** des sources constructeur.

L'ensemble des règles de sécurité détaillées dans `.agents/AGENTS.md` et `NEXUS_ATLAS_CONTEXT.md` s'appliquent :

1. **Conformité OWASP ASVS v5.0.0 & Anti-XSS** :
   * Ne jamais injecter de HTML non assaini. `src/js/dom-security.js` surcharge `.innerHTML` avec `DOMPurify`.
   * Interdiction absolue de `eval()` ou `new Function()`.
   * Utiliser les attributs `data-action="nomFonction()"` couplés à `registerAction('nomFonction', nomFonction)` dans `src/js/actionRegistry.js`.
2. **Portée ES Modules (`<script type="module">`) dans `src/js/`** :
   * Les modules `app-core.js`, `app-map.js`, `app-features.js` et `app-ui.js` partagent l'état global sur `window` (`window.map`, `window.geocoder`, `window.currentPosition`, `window.hazardMarkers`, `window.isGuardianPromptActive`, `window.lastMovementTime`).
   * Ne jamais redéclarer ces variables avec un `let` local dans `app-core.js`, sous peine de casser la visibilité inter-modules en mode strict ESM.
3. **Sécurité Embarquée ESP32-C3 (`hardware/firmware/`)** :
   * **Interdiction d'opérations Flash/NVS dans une ISR** : Toute routine d'interruption (`IRAM_ATTR` dans `tamper.c`) ne doit que lever un drapeau en RAM (`s_tamper_state`). L'effacement (`blackbox_storage_tamper_wipe()`) est fait ensuite par `telemetry_task` dans `main.c`.
   * Aucune clé AES ou ECDSA en dur dans le code source : provisionnement exclusivement en NVS chiffré par appareil.
4. **Cartographie (zéro Google)** :
   * Ne jamais réintroduire le SDK Google Maps ni de clé Google : passer par `gmaps-compat.js` / `map-engine.js`, ou directement Leaflet.
   * Les itinéraires doivent toujours interdire les autoroutes (50 cc / VSP, Code de la route R421-2). Aucun repli vers un service qui ne sait pas les exclure (ex. serveur OSRM public).
5. **Encodage UTF-8 et Cache Service Worker** :
   * Toujours conserver l'encodage **UTF-8 sans BOM** (le script `node scripts/sanitize-encoding.js` est exécuté automatiquement en `prebuild`).
   * À chaque modification des bundles critiques du frontend, incrémenter `CACHE_NAME` dans `src/public/sw.js` avant `npm run build`.

---

## 5. Prochaines Étapes pour Claude Code (Roadmap Migration OVHcloud)

> Audit complet et plan détaillé (priorités sécurité avant la migration) : `docs/AUDIT_2026-11.md`.
> Inventaire de tout ce qui dépend encore de Google et ordre du déménagement : `docs/PLAN_DEMENAGEMENT_GOOGLE.md`.

1. **Phase A — Frontend sur le serveur souverain** : **comptes, paiements et points** y sont, sans retour possible à Firebase (interrupteur `BACKEND_MODE` retiré le 30/12/2026) ; pont Firebase coupé et base fermée le 24/11/2026. **SDK Firebase retiré du site le 11/12/2026** : `createFirebaseRetire()` (`service-guard.js`) répond à sa place, sans réseau (lectures vides, écritures « Bientôt disponible ») ; porter une fonction sur le serveur pour la rallumer. Le projet Google (base, comptes) existe encore : à supprimer par Xavier dans la console.
2. **Phase B — IA de Nexus Atlas** : **fait autrement** : plus de Gemini depuis le 19/11/2026. Nexus Atlas répond d'abord lui-même, sinon le VPS (`/api/v1/nexus/ask` : réponses apprises, puis Mistral 7B local avec Ollama, service `nexus-ia`). Jamais Mistral pour une urgence. Le nom `nexus-atlas-gemini.js` est gardé. Carnet à valider : `admin-nexus.html`.
3. **Phase International — Cartes hors de France** (06/12/2026, **Belgique, Luxembourg, Suisse** : itinéraires Valhalla `GET /valhalla/route` (`deploy/valhalla-tuiles.sh`, costing `motor_scooter` sans autoroute), fond de carte PMTiles `GET /tuiles/<pays>.pmtiles` (extrait du fond Protomaps avec `pmtiles extract`, affiché par `protomaps-leaflet` chargé à la demande) et recherche Photon 0.7.4 `GET /photon/<pays>/api` (un conteneur par pays, index GraphHopper de juillet 2025 posés par `deploy/photon-index.sh`) pour les villes et les lieux ; PAYS_SERVIS dans `map-engine.js`) ; **les rues et numéros viennent des registres officiels** (en service depuis le 21/12/2026 : BE 6 533 688, CH 3 187 392 et LU 179 856 lignes chargées, rechargées chaque mardi à 2 h UTC ; le DNS de opendata.bosa.be est refusé par les résolveurs, repli dans `deploy/adresses-officielles.sh`) : BOSA BeSt Address (CC BY 4.0), Administration du cadastre et de la topographie du Luxembourg (CC0), swisstopo (« © swisstopo »), table `adresses_officielles`, route `GET /api/v1/adresses/<pays>`, chargement hebdomadaire prévu par `deploy/adresses-officielles.sh` (cron du mardi à 2 h UTC posé par `install.sh` à sa prochaine exécution), `map-engine.js` interroge les registres d'abord et garde les lieux de Photon (spec : `docs/superpowers/specs/2026-12-21-adresses-officielles-design.md`) : l'IGN ne couvre que la France. Héberger chez OVHcloud tuiles OpenStreetMap (OpenMapTiles), itinéraires Valhalla (autoroutes interdites) et géocodage Photon pour l'Europe ; `map-engine.js` choisit IGN en France, nos serveurs ailleurs. **En France, l'itinéraire sécurité reste BRouter** : choix de Xavier du 02/12/2026 après comparatif sur les 20 trajets du banc (montée -24 % contre l'IGN pour BRouter, -12 % pour Valhalla ; Valhalla donne en plus les noms de rues).
4. **Phase C — Déploiement sur l'infrastructure OVHcloud (`GRA`)** : **fait pour l'essentiel.**
   * Un VPS-2 à Gravelines porte, depuis le 16 au 18/11/2026, l'API, PostgreSQL 16/PostGIS et le site.
   * Les preuves sont dans un Object Storage S3 avec Object Lock (`mon50cc-preuves`), les sauvegardes chiffrées chaque nuit dans `mon50cc-sauvegardes`. Une restauration a été testée.
   * Reste : rien d'obligatoire. Un Managed PostgreSQL ou une 2e région seulement si la charge le justifie (Programme Startup OVHcloud refusé le 18/11/2026).
5. **Quitter aussi GitHub** (Microsoft), décidé le 15/11/2026 : **pas encore fait** au 30/11/2026. Forgejo + Forgejo Actions sur le VPS, Renovate à la place de Dependabot, Semgrep à la place de CodeQL ; GitHub Pages et les deux dépôts fermés en dernier. Plan : `docs/PLAN_DEMENAGEMENT_GOOGLE.md` § 4. Git reste.

