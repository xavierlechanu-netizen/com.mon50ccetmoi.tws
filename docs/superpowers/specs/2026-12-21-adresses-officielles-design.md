# Adresses officielles de Belgique, du Luxembourg et de Suisse — conception

Statut : **à approuver** par Xavier (21/12/2026). Aucun code écrit.
Approche choisie par Xavier le 21/12/2026 : **A** (registres officiels chargés dans notre PostgreSQL, Photon gardé pour les lieux).

## 1. Intention

Aujourd'hui, la recherche d'adresse hors de France passe par trois Photon (Belgique, Luxembourg, Suisse) dont l'index vient d'OpenStreetMap, daté de juillet 2025 pour la Belgique, posé à la main le 06/12/2026 et jamais rafraîchi. Xavier veut que les **adresses** (rue, numéro, code postal, commune) viennent des **registres officiels** de chaque pays, à jour toutes les semaines, sur notre serveur (souveraineté, aucune recherche de pilote envoyée à un service tiers).

Xavier veut aussi pouvoir taper un lieu (gare, monument) dans ces trois pays : **Photon reste donc pour les lieux** (réponse du 21/12/2026).

## 2. Buts, non-buts, anti-buts

Buts
- Taper « Rue de la Loi 16 Bruxelles », « Bahnhofstrasse 1 Zürich » ou « rue de Hollerich Luxembourg » donne l'adresse officielle, avec ses coordonnées.
- Données remises à jour chaque semaine, sans intervention.
- Aucune recherche de pilote gardée dans un journal (RGPD).

Non-buts (cette version)
- Pas de recherche inverse (position → adresse) : elle reste chez Photon.
- Pas de France (l'IGN reste), pas d'autres pays.
- Pas de remplacement des lieux (gares, monuments, commerces) : Photon.

Anti-buts (échec même si « ça marche »)
- La recherche d'adresse ne doit jamais être pire qu'avant : si notre table est vide, en retard ou en panne, on retombe sur Photon.
- Une mise à jour ne doit jamais remplacer la table par un fichier tronqué.
- Aucune dépense : pas de service payant, pas de nouveau serveur.

## 3. Sources vérifiées le 21/12/2026

| Pays | Source | Licence | Fichier | Mise à jour |
|---|---|---|---|---|
| Belgique | BOSA, BeSt Address (registres régionaux : Adressenregister en Flandre, ICAR en Wallonie, Paradigm à Bruxelles) — https://opendata.bosa.be/index.fr.html | CC BY 4.0, mention de la source | Trois zips par région, `https://opendata.bosa.be/download/best/openaddress-{bevlg,bewal,bebru}.zip` (153 Mo, 60 Mo, 18 Mo ; chacun contient un CSV, vérifié le 21/12/2026 sur les trois) | Hebdomadaire (fichiers datés du 20/12/2026) |
| Luxembourg | ACT, « Adresses géoréférencées (BD-Adresses) » — https://data.public.lu/fr/datasets/adresses-georeferencees-bd-adresses/ | CC0 | `addresses.csv` (28 Mo), aussi GeoJSON et Shapefile | Hebdomadaire |
| Suisse | swisstopo, « Amtliches Verzeichnis der Gebäudeadressen » (alimenté par le registre fédéral des bâtiments de l'Office fédéral de la statistique) | Conditions OGD swisstopo : usage commercial permis, mention de la source obligatoire (« © swisstopo ») | `…/amtliches-gebaeudeadressverzeichnis_ch_2056.csv.zip` sur data.geo.admin.ch (taille non connue) | Quotidienne ; coordonnées en LV95 (EPSG:2056) |

### Colonnes vérifiées sur échantillons (21/12/2026)

- **Belgique** (les trois régions ont les mêmes colonnes, séparées par des virgules) : `EPSG:4326_lat`, `EPSG:4326_lon` (donc **déjà en GPS**, la Lambert 2008 est en plus), `house_number`, `box_number`, `postcode`, `streetname_fr`, `streetname_nl`, `streetname_de`, `municipality_name_fr/nl/de`, `postname_fr/nl`, `region_code`, `status`. Un même numéro de rue peut avoir un nom français et néerlandais (« Chaussée de Mons » et « Bergense Steenweg »).
- **Belgique, piège** : la colonne `status` vaut `current`, `proposed`, `retired` ou `rejected`. Sur le fichier de Bruxelles (850 000 lignes lues, comptage approximatif), environ 664 000 sont `current`, 181 000 `proposed`, 3 600 `retired`, 1 500 `rejected`. **Seul `current` est gardé.**
- **Luxembourg** (séparées par des points-virgules, avec un marqueur d'ordre des octets en tête) : `rue`, `numero`, `localite`, `code_postal`, `lat_wgs84`, `lon_wgs84` (**déjà en GPS**), `commune`.
- **Suisse** (points-virgules, marqueur en tête) : `STN_LABEL` (rue), `ADR_NUMBER`, `ZIP_LABEL` (« 4052 Basel » : code postal et localité collés, à séparer), `COM_NAME`, `COM_CANTON`, `ADR_STATUS` (`real`…), `ADR_OFFICIAL` (`true`/`false`), `ADR_EASTING`, `ADR_NORTHING` (**LV95**, EPSG:2056, à convertir). Zip de 144 Mo, mis à jour le 21/12/2026 à 05:44 UTC.

Points de vigilance connus
- BOSA écrit que la qualité des adresses n'est pas toujours suffisante pour s'y fier seul, et que Bruxelles a supprimé beaucoup d'adresses doublons en 09/2025. D'où le repli sur Photon.
- Le « Service national des adresses » cité par Xavier n'a pas été retrouvé : la source suisse est l'annuaire de swisstopo.
- Le registre luxembourgeois CACLR n'a pas de coordonnées : on prend BD-Adresses.

## 4. Approches envisagées

- **A (choisie)** : charger les fichiers officiels dans notre PostgreSQL, recherche approximative (`pg_trgm`, `unaccent`), Photon gardé pour les lieux. Coût : un peu de disque et de mémoire sur le VPS (36 Go libres, 6 Go de mémoire disponibles ; la base fait aujourd'hui 22 Mo).
- B : appeler les services publics des trois pays. Rejetée : les recherches des pilotes partiraient chez trois États étrangers, sans garantie de service.
- C : seulement rafraîchir l'index Photon chaque mois. Rejetée par Xavier au profit des registres officiels. Reste le plan de secours.

## 5. Conception

**Données.** Migration `017-adresses-officielles.sql` : extension `pg_trgm` (disponible sur l'image PostGIS du VPS et dans le PostgreSQL des tests, non installée aujourd'hui), table `adresses_officielles` (pays, identifiant source, rue, numéro, boîte, code postal, commune, lat, lng, texte de recherche normalisé sans accents par le script de chargement : `unaccent` est inutile) et un index trigramme sur ce texte.

**Chargement.** Un script Node `sovereign-core/scripts/adresses-officielles.js <be|lu|ch>`, lancé chaque semaine par cron comme `brouter-segments.sh` :
1. télécharge le fichier du pays (le zip belge des trois régions) ;
2. le lit en continu et le verse dans une table temporaire ;
3. ne garde que les adresses valides (Belgique : `status = current` ; Suisse : à préciser avec `ADR_STATUS` après lecture du modèle de données) et convertit en GPS la seule Suisse, avec la formule approchée publiée par swisstopo pour passer de LV95 à WGS84 (quelques lignes, essayée sur un point connu dans le test) : PostGIS n'existe pas dans le PostgreSQL des tests, et la Belgique et le Luxembourg fournissent déjà le GPS ; aucune bibliothèque nouvelle ;
4. refuse de remplacer la table si le nouveau fichier contient moins de 80 % des lignes de l'ancien ;
5. remplace la table du pays en une seule transaction.

**Recherche.** Route `GET /api/v1/adresses/<pays>?q=&lat=&lng=&limit=` sur le serveur, publique et limitée en débit comme la météo, qui répond au même format que Photon (`street`, `housenumber`, `postcode`, `city`, `country`) pour que `photonToPlace` serve tel quel. Ni la saisie ni la position ne sont écrites dans un journal ; Caddy applique `log_skip` à cette route.

**Application** (`src/js/map-engine.js`). **Les registres officiels sont la source des adresses** (précision de Xavier, 21/12/2026) : Photon ne fournit que les villes et les lieux (gares, monuments), jamais les rues ni les numéros. On interroge les deux en parallèle ; ordre des résultats : la ville de Photon qui porte le nom tapé (cas « Mouscron »), puis les adresses officielles, puis les autres lieux de Photon. Les rues et numéros de Photon sont écartés tant que les registres répondent. Si les registres sont vides ou injoignables, Photon répond seul, rues comprises, comme aujourd'hui. La recherche inverse ne change pas.

**Mentions.** L'appli cite déjà ses sources à trois endroits : le tableau des services tiers de `src/mentions-legales.html` (ligne 206) et celui de `src/privacy.html` (ligne 139), et la ligne « © OpenStreetMap · Protomaps » du fond de carte (`src/js/gmaps-compat.js:66`). On y ajoute : « Adresses : SPF BOSA, BeSt Address (CC BY 4.0 ; registres de Bruxelles, de Flandre et de Wallonie) ; Administration du cadastre et de la topographie (Luxembourg, CC0) ; © swisstopo ». Les conditions de BOSA exigent de citer la source et de respecter le CC BY 4.0 de chaque région, sans fixer de phrase ; elles précisent que BOSA ne garantit pas l'exactitude. Les textes légaux et la politique de confidentialité sont revus avant la livraison.

**Retour arrière.** Désactiver la route ou vider la table : l'appli retombe sur Photon comme aujourd'hui.

## 6. Ce qui reste à vérifier avant ou pendant la construction

Vérifié le 21/12/2026 : le contenu des trois zips belges, les colonnes et les coordonnées des quatre fichiers, la mention de la source de BOSA, l'existence de pages qui citent déjà les sources.

- Noms de rue en plusieurs langues : le fichier belge les donne (`streetname_fr/nl/de`) ; la recherche doit les trouver tous (« Rue de la Loi » et « Wetstraat »). Le modèle d'index suit.
- Le sens exact de `ADR_STATUS` et `ADR_OFFICIAL` en Suisse (valeurs possibles), dans le modèle de données de swisstopo non encore ouvert.
- Nombre de lignes et taille de la table finale, à mesurer sur le VPS au premier chargement (seul le fichier de Bruxelles a été compté : environ 664 000 adresses actuelles ; les autres ne sont pas comptés).
- `pg_trgm` et `unaccent` dans le PostgreSQL portable des tests (`tests/sovereign-pg.test.js`) : si absents, le test de recherche tourne contre un autre contenu.
- Texte exact de la mention de la source en Belgique (conditions d'utilisation PDF de BOSA, non lues).

## 7. Tests prévus

- Lecture de chaque CSV sur un petit fichier d'exemple (une ligne par pays).
- Refus d'un fichier trop petit ; remplacement atomique.
- Recherche : « Mouscron » reste servi par Photon ; « Rue de la Loi 16 Bruxelles » par nos adresses ; Photon injoignable → adresses officielles seules, et l'inverse.
- Aucune saisie ni position dans les journaux (même méthode que `tests/caddy-journaux.test.js`).

## 8. Laissé au constructeur

Noms exacts des colonnes et des index, ordre de classement fin des résultats, forme du cron.
