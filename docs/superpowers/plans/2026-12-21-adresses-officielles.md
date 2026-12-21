# Adresses officielles (Belgique, Luxembourg, Suisse) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Les rues et numéros de Belgique, du Luxembourg et de Suisse viennent des registres officiels, chargés chaque semaine dans notre PostgreSQL ; Photon ne fournit plus que les villes et les lieux.

**Architecture:** un module pur `sovereign-core/server/adresses.js` (lecture CSV, une fonction par pays, formatage de la réponse), une table `adresses_officielles` avec index trigramme, deux méthodes de plus dans les deux stores, une route publique `GET /api/v1/adresses/<pays>` qui répond au format de Photon, un script de chargement lancé par cron, et `map-engine.js` qui fusionne adresses officielles et lieux de Photon.

**Tech Stack:** Node 22 (sans dépendance nouvelle), PostgreSQL 16 + `pg_trgm`, Jest, Caddy, bash.

**Spec:** `docs/superpowers/specs/2026-12-21-adresses-officielles-design.md`

## Global Constraints

- Règle de Xavier (07/12/2026) : relire le changement deux fois avant tout build ; ne publier aucune information non vérifiée.
- Les registres officiels sont **la** source des adresses (rue, numéro) ; Photon ne sert qu'aux villes et lieux (décision du 21/12/2026). Si les registres sont vides ou injoignables, Photon répond seul comme aujourd'hui.
- Aucune dépendance npm nouvelle ; aucun service payant ; aucun appel à un service tiers pour les recherches des pilotes.
- RGPD : ni la saisie ni la position ne sont écrites dans un journal (Caddy `log_skip`, aucun `console.log` de `q`).
- Sources et licences : Belgique SPF BOSA (CC BY 4.0, citer la source), Luxembourg ACT (CC0), Suisse swisstopo (mention « © swisstopo » obligatoire).
- UTF-8 sans BOM dans les fichiers du projet ; incrémenter `CACHE_NAME` de `src/public/sw.js` avant `npm run build` (actuellement `v1120217`).
- Code, commentaires et messages en français, comme le reste du dépôt.
- Ne rien déployer ni lancer sur le VPS sans l'accord de Xavier (Task 7).

## Review Focus

1. Accents, majuscules, fautes : « Zürich » trouve « Zurich », « Wetsraat » trouve « Wetstraat » (Task 1 et 2).
2. Téléchargement vide, tronqué, ou page d'erreur HTML à la place du CSV : la table existante n'est jamais vidée (Task 2 et 3).
3. Lignes sans coordonnées, coordonnées 0,0 ou hors du pays, numéros comme `62A`, boîtes (Task 1).
4. Saisie avec `%`, `_`, `\` ou très longue : traitée comme du texte, jamais comme un motif SQL ; 2 caractères au moins (Task 2 et 4).
5. Photon en panne, ou registres en panne : l'autre côté répond, et aucune saisie dans les journaux (Task 4 et 5).

---

### Task 0: Branche

Le dernier commit de la session est déjà fusionné (PR 266) : repartir de `main` à jour.

- [ ] **Step 1:** `git fetch origin && git switch -c feat/adresses-officielles origin/main`. Les deux documents `docs/superpowers/specs/2026-12-21-adresses-officielles-design.md` et ce plan (non suivis par git) restent dans le dossier ; les commiter avec la Task 1.

---

### Task 1: Module pur `adresses.js`

**Files:**
- Create: `sovereign-core/server/adresses.js`
- Test: `tests/adresses-officielles.test.js` (`@jest-environment node`)

**Interfaces:**
- Produces (exports) :
  - `PAYS: ["be","lu","ch"]`
  - `normaliser(s: string): string` : minuscules, accents retirés (NFD), tout ce qui n'est pas lettre ou chiffre devient un espace, espaces réduits, bords retirés.
  - `lireCsv(input: Readable, delimiteur: "," | ";"): AsyncGenerator<Record<string,string>>` : en-tête = première ligne, retire le marqueur d'ordre des octets, gère les guillemets, tolère `\r\n`.
  - `ligneAdresse(pays: "be"|"lu"|"ch", rec: Record<string,string>): AdresseOfficielle | null`
  - `type AdresseOfficielle = { idSource: string, rue: string, numero: string, boite: string|null, codePostal: string|null, commune: string, lat: number, lng: number, recherche: string }`
  - `lv95VersGps(est: number, nord: number): { lat: number, lng: number }`
  - `requeteRecherche(q: string): { texte: string, numero: string|null, jetons: string[] }` : `texte` = `normaliser(q)`, `jetons` = ses mots (sans le numéro), `numero` = le premier mot qui commence par un chiffre.
  - `versPhoton(pays, lignes: AdresseOfficielle[]): { type: "FeatureCollection", features: Feature[] }`

- [ ] **Step 1: Write the failing tests** dans `tests/adresses-officielles.test.js`, avec les lignes réelles relevées le 21/12/2026 :
  - `normaliser("Zürich  Bahnhofstrasse-1")` vaut `"zurich bahnhofstrasse 1"`.
  - `lireCsv` : un flux `"\uFEFFrue;numero\r\n\"A;B\";12\r\n"` donne `[{ rue: "A;B", numero: "12" }]`.
  - Belgique (virgules) : la ligne Bruxelles `646320.88400,669504.71100,50.83595,4.31653,615867,RDC,475,21001,,Anderlecht,Anderlecht,1070,,,4568,,Chaussée de Mons,Bergense Steenweg,BE-BRU,current` (en-tête : `EPSG:3812_x,EPSG:3812_y,EPSG:4326_lat,EPSG:4326_lon,address_id,box_number,house_number,municipality_id,municipality_name_de,municipality_name_fr,municipality_name_nl,postcode,postname_fr,postname_nl,street_id,streetname_de,streetname_fr,streetname_nl,region_code,status`) donne `rue "Chaussée de Mons"`, `numero "475"`, `boite "RDC"`, `codePostal "1070"`, `commune "Anderlecht"`, `lat 50.83595`, `lng 4.31653`, et `recherche` contient `bergense steenweg` **et** `chaussee de mons` ; la même ligne avec `status` = `proposed`, `retired` ou `rejected` donne `null` ; la ligne flamande `Goorbaan` (sans nom français) donne `rue "Goorbaan"`, `commune "Herselt"`.
  - Luxembourg : `Kaesfurterstrooss;20;Hupperdange;9755;…;50.094893964700596;6.062940933927619;…;Clervaux;0501` (colonnes `rue;numero;localite;code_postal;id_caclr_rue;id_caclr_bat;lat_wgs84;lon_wgs84;coord_est_luref;coord_nord_luref;id_geoportail;commune;lau2`) donne `commune "Clervaux"`, `lat 50.0949` (à 1e-4), `idSource` = `id_caclr_bat`.
  - Suisse : `100265200;10063531;450862;0;Im langen Loh;19;residential;;4054 Basel;2701;Basel;BS;real;true;15.11.2024;2609441.493;1267258.694` (colonnes `ADR_EGAID;STR_ESID;BDG_EGID;ADR_EDID;STN_LABEL;ADR_NUMBER;BDG_CATEGORY;BDG_NAME;ZIP_LABEL;COM_FOSNR;COM_NAME;COM_CANTON;ADR_STATUS;ADR_OFFICIAL;ADR_MODIFIED;ADR_EASTING;ADR_NORTHING`) donne `rue "Im langen Loh"`, `numero "19"`, `codePostal "4054"`, `commune "Basel"`, `lat` ≈ 47.56 et `lng` ≈ 7.56 (à 0,02 : Bâle, valeurs calculées à la main avec la formule, à confirmer contre un point de référence swisstopo) ; la même avec `ADR_STATUS` autre que `real` donne `null`.
  - `lv95VersGps(2600000, 1200000)` vaut l'ancien observatoire de Berne : `lat` 46.95108 et `lng` 7.43864 (à 1e-5).
  - Lignes invalides (cas Review Focus 3) : latitude ou longitude vide, `0,0`, `NaN`, hors du pays (lat 10 pour `be`), rue vide : `null`. Numéro `62A` conservé tel quel.
  - `requeteRecherche("Rue de la Loi 16, Bruxelles")` donne `numero "16"` et `jetons ["rue","de","la","loi","bruxelles"]`.
  - `versPhoton("be", [adresse])` : `features[0].geometry.coordinates` vaut `[lng, lat]` ; `properties` vaut `{ osm_id: "be:<idSource>", type: "house", street, housenumber (numero + boîte éventuelle, ex. "475 RDC"), postcode, city: commune, country: "Belgique", countrycode: "BE" }` (Luxembourg, Suisse pour les autres).
- [ ] **Step 2:** `npx jest tests/adresses-officielles.test.js` : échec attendu (module absent).
- [ ] **Step 3: Implement** `sovereign-core/server/adresses.js` avec les signatures ci-dessus. Choix imposés : `rue` belge = `streetname_fr`, sinon `_nl`, sinon `_de` ; `commune` = `municipality_name_fr`, sinon `_nl`, sinon `_de` ; `recherche` = `normaliser` de (tous les noms de rue + tous les noms de commune + code postal + numéro) ; Belgique : garder seulement `status === "current"` ; Suisse : garder seulement `ADR_STATUS === "real"`, séparer `ZIP_LABEL` au premier espace en code postal et localité (la commune vient de `COM_NAME`), coordonnées par `lv95VersGps`. Boîtes rectangles par pays pour refuser les coordonnées absurdes : Belgique lat 49.4–51.6, lng 2.5–6.5 ; Luxembourg lat 49.4–50.2, lng 5.7–6.6 ; Suisse lat 45.8–47.9, lng 5.9–10.6. Formule suisse : celle de swisstopo « formules approchées LV95 → WGS84 » (y' = (E − 2 600 000)/10⁶, x' = (N − 1 200 000)/10⁶, puis λ' et φ' en 10 000"), **à confirmer sur la page de swisstopo avant de s'y fier** : le test du point de Berne et de la ligne de Bâle le prouve.
- [ ] **Step 4:** relancer : tout passe.
- [ ] **Step 5: Commit** `git add sovereign-core/server/adresses.js tests/adresses-officielles.test.js docs/superpowers && git commit -m "feat(adresses): lecture des registres officiels (BE, LU, CH)"`.

---

### Task 2: Table, stores et recherche

**Files:**
- Create: `sovereign-core/db/migrations/017-adresses-officielles.sql`
- Modify: `sovereign-core/server/store-pg.js`, `sovereign-core/server/store-memory.js`
- Test: `tests/sovereign-pg.test.js` (nouveau `describe`), `tests/adresses-officielles.test.js` (store mémoire)

**Interfaces:**
- Consumes: `normaliser`, `requeteRecherche`, `AdresseOfficielle` (Task 1) ; `StoreError` (`store-errors.js`).
- Produces (même contrat dans les deux stores) :
  - `replaceOfficialAddresses(pays: string, lignes: AsyncIterable<AdresseOfficielle>, opts?: { minRatio?: number }): Promise<{ inserted: number, previous: number }>` : une seule transaction (supprime le pays, insère par lots de 1 000 avec `unnest`), lève `StoreError("TOO_SMALL")` et annule si `previous > 0 && inserted < previous * minRatio` (défaut 0,8), et aussi si `inserted === 0`.
  - `searchOfficialAddresses({ pays: string, q: string, lat?: number, lng?: number, limit?: number }): Promise<AdresseOfficielle[]>` : `limit` borné à 1–20 (défaut 8) ; `q` normalisé de moins de 2 caractères : `[]`.

- [ ] **Step 1: Write the failing tests.**
  - Mémoire et PostgreSQL, mêmes assertions : après `replace("be", …3 lignes dont Wetstraat 16 Bruxelles…)`, `search({pays:"be", q:"wetsraat 16"})` retrouve la ligne (faute de frappe) ; `q:"Chaussée de Mons"` trouve la ligne sans accent saisi (`"chaussee de mons"`) ; `q:"%"` et `q:"_"` ne renvoient pas tout (traités comme du texte) ; `q:"a"` renvoie `[]` ; les lignes d'un autre pays ne ressortent pas ; avec `lat/lng`, l'adresse la plus proche passe en premier à score égal.
  - Un second `replace("be", …1 ligne)` quand 3 existent lève `TOO_SMALL` et **les 3 lignes restent** ; `replace("be", flux vide)` aussi.
  - PostgreSQL : `migrate()` deux fois sans erreur (rejouable) ; `CREATE EXTENSION pg_trgm` accepté par le PostgreSQL de test (`tests/helpers/start-pg.mjs`).
- [ ] **Step 2:** lancer les deux fichiers : échecs attendus.
- [ ] **Step 3: Implement.**
  - Migration (rejouable) : `CREATE EXTENSION IF NOT EXISTS pg_trgm`, table `adresses_officielles(id BIGSERIAL PRIMARY KEY, pays CHAR(2) NOT NULL, id_source TEXT NOT NULL, rue TEXT NOT NULL, numero TEXT NOT NULL, boite TEXT, code_postal TEXT, commune TEXT NOT NULL, lat DOUBLE PRECISION NOT NULL, lng DOUBLE PRECISION NOT NULL, recherche TEXT NOT NULL)`, index `(pays)` et index GIN `recherche gin_trgm_ops`.
  - Recherche PostgreSQL : d'abord chaque jeton de `requeteRecherche` en `recherche ILIKE '%jeton%' ESCAPE '\'` (caractères `%`, `_`, `\` échappés), le numéro en `numero` commençant par lui ; classement par `similarity(recherche, texte)` décroissant, puis distance à `lat/lng` si donnée ; si aucune ligne, seconde passe floue `similarity(recherche, texte) > 0.3`. Mémoire : mêmes règles en JavaScript, passe floue = tous les jetons à une lettre d'écart (suffisant pour les tests).
  - Raccourci à commenter : `shortcut: suppression puis insertion dans une transaction, la table gonfle un peu entre deux nettoyages automatiques ; passer à une table de remplacement si la base grossit trop`.
- [ ] **Step 4:** les deux fichiers passent ; `npx jest tests/sovereign-pg.test.js` en entier (la migration ne casse rien).
- [ ] **Step 5: Commit** `feat(adresses): table, chargement atomique et recherche`.

---

### Task 3: Script de chargement

**Files:**
- Create: `sovereign-core/scripts/adresses-officielles.js`
- Test: `tests/adresses-officielles.test.js`

**Interfaces:**
- Consumes: `lireCsv`, `ligneAdresse` (Task 1), `store.replaceOfficialAddresses` (Task 2).
- Produces: `chargerAdresses({ pays: string, input: Readable, store: object, minRatio?: number }): Promise<{ inserted: number, previous: number, ignorees: number }>` ; en ligne de commande : `node scripts/adresses-officielles.js <be|lu|ch>` lit le CSV sur l'entrée standard, ouvre le store par `DATABASE_URL`, écrit une ligne de bilan sans aucune adresse, sort en code 1 en cas d'erreur.

- [ ] **Step 1: Write the failing tests** (store mémoire) : un flux CSV belge de 3 lignes dont 1 `proposed` donne `{ inserted: 2, ignorees: 1 }` ; un flux avec une page HTML (`<!DOCTYPE html>…`) à la place du CSV lève une erreur et laisse la table intacte ; un flux dont l'en-tête n'a pas la colonne `status` (Belgique) ou `lat_wgs84` (Luxembourg) ou `ADR_EASTING` (Suisse) est refusé avec un message qui nomme la colonne ; le délimiteur est `,` pour `be` et `;` pour `lu` et `ch`.
- [ ] **Step 2:** échec attendu.
- [ ] **Step 3: Implement** `chargerAdresses` en passant `lireCsv` filtré par `ligneAdresse` (compter les lignes ignorées au passage) à `replaceOfficialAddresses`, après avoir vérifié les colonnes obligatoires dans le premier enregistrement. Le bilan affiche seulement des nombres.
- [ ] **Step 4:** les tests passent ; `npm run lint`.
- [ ] **Step 5: Commit** `feat(adresses): script de chargement hebdomadaire`.

---

### Task 4: Route de l'API et journal Caddy

**Files:**
- Modify: `sovereign-core/server/index.js`, `sovereign-core/deploy/Caddyfile`
- Test: `tests/adresses-officielles.test.js`, `tests/caddy-journaux.test.js`

**Interfaces:**
- Consumes: `store.searchOfficialAddresses` (Task 2), `versPhoton`, `PAYS` (Task 1).
- Produces: `GET /api/v1/adresses/<be|lu|ch>?q=&lat=&lon=&limit=` : 200 avec la `FeatureCollection` de `versPhoton` ; 400 si `q` fait moins de 2 caractères ou plus de 200, ou si `lat`/`lon` sont invalides ; 429 au-delà de 600 requêtes par 10 minutes et par adresse IP (nouvelle limite `adressesLimit`) ; pays inconnu : 404 par la route générale.

- [ ] **Step 1: Write the failing tests.** Avec le store mémoire : `q` valide donne 200 et une `FeatureCollection` ; `q=a` et `q` de 201 caractères donnent 400 ; `lat=999` donne 400 ; `pays` en majuscules ou inconnu donne 404 ; la 601e requête donne 429. Journaux : l'appel n'écrit rien avec `console.log` ni `console.error` (espion Jest : la saisie « Wetstraat » n'apparaît nulle part). `tests/caddy-journaux.test.js` : le Caddyfile contient un bloc `@adresses` avec `path_regexp adresses ^/api/v1/adresses/(be|lu|ch)$`, `method GET` et `log_skip`, avant la ligne `reverse_proxy sovereign-api:8080` finale.
- [ ] **Step 2:** échec attendu.
- [ ] **Step 3: Implement** la route dans `index.js` (même style que « 4f. VIGILANCE », avec `isRateLimited`, `isLat`, `isLng`, `Cache-Control: no-store` hérité) et le bloc Caddy sur le modèle de `@photon` (le bloc `log_skip` suffit, la route passe ensuite à `sovereign-api:8080`).
- [ ] **Step 4:** les deux fichiers passent ; `npm run lint`.
- [ ] **Step 5: Commit** `feat(adresses): route /api/v1/adresses et journal Caddy muet`.

---

### Task 5: Application (`map-engine.js`)

**Files:**
- Modify: `src/js/map-engine.js`
- Test: `tests/map-engine.test.js`

**Interfaces:**
- Consumes: la route de la Task 4, au même format que Photon, donc `photonToPlace` sert tel quel ; `PAYS_SERVIS`, `paysCandidats`, `photonPartout`, `estVille`, `nomDeLieu` (déjà dans le fichier).
- Produces: `adressesOfficielles(opts, q, limit, fetchFn): Promise<Place[]>` (interne) : interroge `${opts.photonUrl}/api/v1/adresses/<pays>?q=&limit=` (+ `lat`, `lon` si `opts.near`) pour les pays de `paysCandidats(near)` quand `near` est dans un pays servi, sinon pour les trois en parallèle ; une panne d'un pays laisse les autres ; `[]` sans `opts.photonUrl`. `photonToPlace` ajoute `adresse: boolean` (vrai si la fonctionnalité Photon a un `housenumber` ou `osm_key` égal à `highway`). `geocodeAddress` et `completeAddress` renvoient, dans cet ordre : villes de Photon qui portent le nom tapé (`estVille`), adresses officielles, autres lieux de Photon **sans** `adresse`. Si `adressesOfficielles` renvoie `[]`, Photon passe tel quel, rues comprises.

- [ ] **Step 1: Write the failing tests** (nouveau `describe`) avec un `fetch` factice qui répond selon l'adresse appelée :
  - « Mouscron » depuis Tourcoing : ville Photon d'abord, puis les adresses officielles, aucune rue Photon.
  - « Rue de la Loi 16 Bruxelles » depuis Bruxelles : l'adresse officielle est en premier ; la rue Photon de même nom (avec `housenumber`) est écartée.
  - Registres en panne (`fetch` qui rejette, ou réponse vide) : Photon répond seul, rues comprises.
  - Photon en panne : les adresses officielles répondent seules.
  - Aucun appel à `/api/v1/adresses` sans `opts.photonUrl`, ni pour une adresse en France (le test existant « en France ou sans photonUrl : l'IGN comme avant » reste vrai).
  - Mettre à jour les tests déjà écrits qui comptent les appels ou répondent le même contenu à toute adresse : « recherche en Belgique », « depuis la France : adresse introuvable… » et « Mouscron tapé depuis Tourcoing ». Chaque `fakeFetch` doit répondre `{ features: [] }` pour `/api/v1/adresses`.
- [ ] **Step 2:** échec attendu.
- [ ] **Step 3: Implement** : appels aux registres et à Photon en parallèle (`Promise.all`) ; fonction de fusion unique utilisée par `geocodeAddress` et `completeAddress`, pour ne pas écrire l'ordre deux fois.
- [ ] **Step 4:** `npx jest tests/map-engine.test.js`, puis `npx jest` (toute la suite) et `npm run lint`.
- [ ] **Step 5: Commit** `feat(carte): adresses officielles, Photon réservé aux lieux`.

---

### Task 6: Déploiement, mentions et documentation

**Files:**
- Create: `sovereign-core/deploy/adresses-officielles.sh`
- Modify: `sovereign-core/deploy/install.sh`, `src/mentions-legales.html` (ligne du tableau des services tiers), `src/privacy.html` (idem), `src/js/gmaps-compat.js:66` (légende du fond de carte), `src/public/sw.js` (`CACHE_NAME` → `v1120218`), `CLAUDE.md` (paragraphe « Phase International »)
- Test: `tests/pages-legales-verite.test.js`

**Interfaces:**
- Produces: `deploy/adresses-officielles.sh [be|lu|ch ...]` (sans argument : les trois, l'un après l'autre), qui pour chaque pays enchaîne le téléchargement et `docker compose -f docker-compose.vps.yml run --rm -T sovereign-api node scripts/adresses-officielles.js <pays>`. Sources : Belgique, les trois zips `https://opendata.bosa.be/download/best/openaddress-{bevlg,bewal,bebru}.zip` décompressés par `funzip` et mis bout à bout (en-tête gardé une seule fois, `tail -n +2` sur les deux derniers) ; Luxembourg, `https://download.data.public.lu/resources/adresses-georeferencees-bd-adresses/<date>/addresses.csv` (**l'adresse change à chaque mise à jour : lire la ressource `addresses.csv` dans `https://data.public.lu/api/1/datasets/adresses-georeferencees-bd-adresses/`**) ; Suisse, `https://data.geo.admin.ch/ch.swisstopo.amtliches-gebaeudeadressverzeichnis/amtliches-gebaeudeadressverzeichnis_ch/amtliches-gebaeudeadressverzeichnis_ch_2056.csv.zip` décompressé par `funzip`. Le script vérifie que `funzip` existe (sinon dit `sudo apt-get install -y unzip`, comme `photon-index.sh` pour `bzip2`) et s'arrête au premier échec d'un pays sans empêcher les autres.

- [ ] **Step 1: Write the failing test** dans `tests/pages-legales-verite.test.js` : `mentions-legales` et `privacy` citent « BeSt Address », « swisstopo » et « Administration du cadastre et de la topographie » ; la légende de `gmaps-compat.js` cite « swisstopo ».
- [ ] **Step 2:** échec attendu.
- [ ] **Step 3: Implement** : le script (modèle `brouter-segments.sh` : `set -euo pipefail`, en-tête qui explique le cron) ; dans `install.sh`, un `/etc/cron.d/mon50cc-adresses` « chaque mardi à 2 h UTC » (après BRouter et Valhalla du lundi) et la ligne du journal `/var/log/mon50cc-adresses.log` dans la liste des journaux tournants ; les mentions : « Adresses : SPF BOSA, BeSt Address (CC BY 4.0 ; registres de Bruxelles, de Flandre et de Wallonie) ; Administration du cadastre et de la topographie du Luxembourg (CC0) ; © swisstopo » ; `CLAUDE.md` : dire que les adresses viennent des registres et que Photon ne sert qu'aux lieux.
- [ ] **Step 4:** `npx jest tests/pages-legales-verite.test.js`, puis la suite entière et `npm run lint`. **Relire le diff deux fois** (règle du projet) avant tout `npm run build`.
- [ ] **Step 5: Commit** `feat(adresses): chargement hebdomadaire, mentions des sources`, puis ouvrir la pull request.

---

### Task 7: Mise en service sur le VPS (accord de Xavier requis à chaque étape)

Rien ci-dessous ne se lance sans que Xavier l'ait dit dans la conversation, **étape par étape** (pas un accord global). Chaque étape annonce ce qu'elle fait, ce qu'elle télécharge et sa taille (environ 150 + 60 + 18 Mo pour la Belgique, 28 Mo pour le Luxembourg, 144 Mo pour la Suisse).

**Deux PR, dans cet ordre** (le VPS ne construit que `main`) : la PR A (cette branche, sans les crédits) est fusionnée d'abord ; les étapes 1 à 9 se font ensuite ; la PR B (branche `feat/adresses-credits` : mentions légales, confidentialité, légende de la carte « chargés chaque semaine ») n'est fusionnée **qu'après un chargement vérifié**, sinon le site affiche des crédits pour des données qui n'existent pas. La PR B doit être rebasée sur A et passer `CACHE_NAME` de `sw.js` à `v1120219` avant d'être ouverte.

- [ ] **Step 1 (fusion A, site et API) :** fusionner la PR A sur `main`, attendre la republication du site (5 minutes, `deploy/auto-update.sh`), puis reconstruire l'API à la main : `sudo docker compose -f docker-compose.vps.yml up -d --build` (règle du projet). Cette reconstruction met `scripts/adresses-officielles.js` dans l'image et applique la migration 017 au démarrage. Vérifier `sudo deploy/check.sh` (API saine) et que la table existe, avec `pg_trgm` (extension absente de l'image PostGIS ? alors la migration échoue : le voir ici, pas pendant le chargement).
- [ ] **Step 2 (Caddy) :** le `Caddyfile` change (route `/api/v1/adresses`, journal muet) et Caddy garde l'ancien fichier monté après un `git pull` (note du 02/12/2026). Valider : `sudo docker compose -f docker-compose.vps.yml run --rm --no-deps -T caddy caddy validate` ; copier le fichier dans le conteneur sous `/tmp/Caddyfile` ; `caddy reload --config /tmp/Caddyfile` (sans coupure, un fichier faux est refusé et l'ancien reste en service). Variante : `up -d --force-recreate caddy`, comme le rappelle `auto-update.sh`. Contrôler ensuite : `curl -s -o /dev/null -w '%{http_code}' "https://api.mon50ccetmoi.com/api/v1/adresses/be?q=test"` répond (table vide : `200` avec zéro résultat).
- [ ] **Step 3 (cron, après la reconstruction) :** `sudo apt-get install -y unzip` si absent, puis `install.sh` (crée `/etc/cron.d/mon50cc-adresses`, mardi 2 h UTC) ; contrôler le fichier cron. Le cron vient **avant** le premier chargement pour qu'aucun mardi ne soit manqué, mais **après** la reconstruction de l'API (sinon le conteneur n'a pas le chargeur).
- [ ] **Step 4 (premier chargement) :** pays par pays : `sudo deploy/adresses-officielles.sh lu`, puis `ch`, puis `be`. Noter la durée de chaque pays et la taille de la table (`pg_size_pretty`). Ces nombres complètent la conception, ils n'étaient pas connus.
- [ ] **Step 5 (comptes à la main) :** pour chaque pays, `SELECT pays, count(*) FROM adresses_officielles GROUP BY pays` et comparer à la taille attendue du registre (ordres de grandeur : plusieurs millions pour la Belgique, plusieurs centaines de milliers pour le Luxembourg et la Suisse) ; une valeur très éloignée = arrêter et regarder le fichier, pas continuer.
- [ ] **Step 6 (vrai remplacement hebdomadaire) :** charger `be` une **deuxième fois** (`sudo deploy/adresses-officielles.sh be`). C'est le chemin réel du mardi : le DELETE de millions de lignes puis la réinsertion, dans une seule transaction, sans les délais courts de l'API. Noter la durée totale, le gonflement de la table et du disque, et vérifier que l'API répond toujours pendant ce temps (une recherche toutes les quelques secondes).
- [ ] **Step 7 (vitesse de la recherche, mesure obligatoire avant la PR B) :** sur la table chargée, `EXPLAIN (ANALYZE, BUFFERS)` et durée réelle des requêtes de frappe au clavier : `rue`, `straat`, `chaussee`, `rue de la`, `16`, `bahnhofstrasse` (via `curl -w '%{time_total}'` sur `/api/v1/adresses/<pays>?q=...`). **Si l'une dépasse quelques centaines de millisecondes, corriger avant la PR B** (par exemple exiger au moins un jeton de 4 caractères ou plus, ou ne pas mettre dans le WHERE les jetons de moins de 3 caractères), refaire les mesures, et seulement ensuite continuer.
- [ ] **Step 8 (de bout en bout) :** `curl "https://api.mon50ccetmoi.com/api/v1/adresses/be?q=Rue%20de%20la%20Loi%2016"` renvoie une adresse, puis taper dans l'appli en ligne « Mouscron », « Wetstraat 16 », « Bahnhofstrasse 1 Zürich » et « rue de Hollerich » ; confirmer qu'aucune saisie n'apparaît dans `docker compose logs caddy` ni dans les journaux de l'API.
- [ ] **Step 9 (légende de la carte) :** avant la PR B, vérifier la nouvelle légende du fond de carte (crédits des registres) à **375 px de large** : elle ne doit pas masquer les boutons ni déborder.
- [ ] **Step 10 (PR B) :** rebaser `feat/adresses-credits` sur `main`, `CACHE_NAME` à `v1120219`, tests et lint, puis ouvrir la PR B ; la fusionner seulement avec l'accord de Xavier.
- [ ] **Step 11 :** consigner dans `MEMORY.md` la date de mise en service, les nombres de lignes, les durées (premier chargement, remplacement de `be`) et les temps de réponse mesurés.
