# Gares officielles (BE, LU, CH) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** la recherche propose les gares de Belgique, du Luxembourg et de Suisse d'après les sources officielles.

**Architecture:** un fichier `src/public/data/gares.json` fabriqué par un script (comme `zfe.geojson`), lu par le navigateur au premier besoin, cherché sur place. Pas de base de données, pas de route serveur, pas de reconstruction du VPS.

**Tech Stack:** Node (script sans dépendance), `src/js/map-engine.js`, Jest.

**Spec:** `docs/superpowers/specs/2026-12-21-lieux-officiels-sources.md` (fichier local, non commité).

## Approches

| Approche | Pour | Contre |
| :-- | :-- | :-- |
| **A. Fichier statique dans le site (retenue, à valider)** | environ 2 500 gares (poids estimé sous 200 Ko, à mesurer), aucun travail sur le VPS, rien n'est envoyé à personne | mise à jour en relançant le script et en publiant |
| B. Table `lieux_officiels` + route `/api/v1/lieux` + chargement hebdomadaire | mise à jour automatique, extensible aux monuments | table, chargeur, cron, route, Caddy, reconstruction de l'API (alertes SOS) pour 2 500 lignes |
| C. Ranger les gares dans `adresses_officielles` | route existante | une gare n'a pas de numéro ; le remplacement hebdomadaire d'un pays les effacerait |

Les monuments restent de côté (pas de noms utilisables au Luxembourg, rien de vérifié ailleurs).

## Global Constraints

- Sources officielles seulement : Infrabel (CC0), Administration des transports du Luxembourg GTFS (CC BY), liste Didok des CFF (conditions « BY » d'opendata.swiss : auteur, titre, lien).
- Aucune phrase publiée sans la source ouverte. Relire deux fois avant tout build.
- UTF-8 sans BOM, fins de ligne LF.
- Aucun appel à un tiers depuis l'appli ; la saisie n'est écrite nulle part.
- `CACHE_NAME` de `src/public/sw.js` incrémenté.
- Télécharger un fichier (GTFS, 17,8 Mo) : demander d'abord à Xavier.

## Review Focus

- « gare » seul, ou un nom de ville sans mot « gare » : aucune gare ne doit s'ajouter.
- « Gare de Lyon » depuis la France : l'IGN reste devant, aucune gare étrangère sans rapport.
- Accents et double langue : « Liege », « Liège-Guillemins », « Antwerpen » / « Anvers ».
- `gares.json` absent ou illisible : la recherche marche comme avant.
- Gare suisse fermée (`validto` passé) ou arrêt allemand du GTFS luxembourgeois : exclus.

---

### Task 1: script de fabrication

**Files:**
- Create: `scripts/build-gares-geojson.js` (en-tête : sources, licences, adresses lues, usage)
- Create: `src/public/data/gares.json`
- Test: `tests/build-gares.test.js`

**Interfaces:**
- Produces: fichier `[[pays, nom, autreNom|"", commune|"", lat, lng], …]`, `pays` ∈ `be|lu|ch`.
- Exports: `garesBelges(records)`, `garesSuisses(records, aujourdHui)`, `garesLuxembourg({ routes, trips, stopTimes, stops })`, chacune rendant ces lignes.

- [ ] **Step 1: tests sur de petits échantillons** :
  - BE : `class_fr` « Gare » et « Point d'arrêt » gardés, « Bifurcation » et « Point d'arrêt de service » écartés ; `nom` = `commerciallongnamefrench`, `autreNom` = `commerciallongnamedutch` s'il diffère ; position `geo_point_2d`.
  - CH : `meansoftransport` contenant `TRAIN`, `isocountrycode` « CH », `stoppoint` « true », `validto` ≥ aujourd'hui ; `nom` = `designationofficial`, commune = `municipalityname`, position `geopos`.
  - LU : arrêts desservis par une route `route_type` 2 (routes → trips → stop_times → stops), dans la boîte LU de `adresses.js`, sans doublon de nom.
- [ ] **Step 2:** `npx jest tests/build-gares.test.js` : échec attendu.
- [ ] **Step 3: écrire le script.** Usage `node scripts/build-gares-geojson.js <infrabel.json> <didok.json> <dossier GTFS décompressé>`. Lire `stop_times.txt` ligne à ligne. Réutiliser `lireCsv` de `sovereign-core/server/adresses.js`.
- [ ] **Step 4:** tests au vert.
- [ ] **Step 5: vrais fichiers** (après accord de téléchargement). Exports complets : `…/operationele-punten-van-het-netwerk/exports/json` (Infrabel), `…/dienststellen-gemass-opentransportdataswiss/exports/json?where=meansoftransport like "TRAIN" and isocountrycode="CH"` (data.sbb.ch), zip GTFS de la fiche data.public.lu. Contrôler les comptes (lus le 21 et le 22/12/2026 : BE 425 gares + 325 points d'arrêt ; CH 1 712 lignes `TRAIN` avant filtres ; LU 85 arrêts dont des allemands), le poids du fichier, et 5 gares au hasard contre leur source.
- [ ] **Step 6: commit.**

### Task 2: recherche

**Files:**
- Modify: `src/js/map-engine.js` (`geocodeAddress`, `completeAddress`, `photonToPlace`)
- Test: `tests/map-engine.test.js`

**Interfaces:**
- Consumes: le fichier de la tâche 1, servi à `/data/gares.json`.
- Produces: `async function garesOfficielles(q, near, fetchFn)` → au plus 3 lieux au format des autres résultats, `placeId` `gare:<pays>:<rang>`.

- [ ] **Step 1: tests** :
  - « gare de Namur », « station Zürich HB », « Bahnhof Bern » : la gare officielle en tête.
  - « Namur » seul : aucune gare.
  - « Gare de Lyon » depuis la France avec IGN fort : résultat de l'IGN en tête, aucune gare étrangère.
  - « gare de liege » trouve « Liège-Guillemins » ; « gare Antwerpen » trouve la gare nommée « Anvers-Central » en français.
  - fichier en 404 : résultats identiques à avant.
  - un résultat Photon `osm_value` `station` ou `halt` est écarté quand une gare officielle répond.
- [ ] **Step 2:** `npx jest tests/map-engine.test.js` : échec attendu.
- [ ] **Step 3: écrire.** Déclencheur : un des mots `gare`, `station`, `bahnhof`, `halte`. Les autres mots (hors `de`, `d`, `du`, `la`) doivent tous commencer un mot du nom, de l'autre nom ou de la commune (comparaison avec `sans(...)` déjà dans le fichier). Fichier chargé une fois, au premier déclenchement. Ordre : près d'un pays servi ou IGN faible, gares en tête ; sinon après les résultats de l'IGN.
- [ ] **Step 4:** tests au vert.
- [ ] **Step 5: commit.**

### Task 3: sources citées et publication

**Files:**
- Modify: `src/mentions-legales.html`, `src/privacy.html`, `src/public/sw.js`
- Test: `tests/pages-legales-verite.test.js`

- [ ] **Step 1: test** : les deux pages citent « Infrabel », « Administration des transports publics », « SBB » ou « CFF » avec le titre et le lien du jeu.
- [ ] **Step 2:** ouvrir les trois fiches et la page des conditions « BY », puis écrire une ligne par source.
- [ ] **Step 3:** `CACHE_NAME` suivant, `npm test`, `npm run lint`, relire le diff deux fois, `npm run build`.
- [ ] **Step 4:** essai dans le navigateur à 375 px (« gare de Namur »), commit, PR avec l'accord de Xavier.
