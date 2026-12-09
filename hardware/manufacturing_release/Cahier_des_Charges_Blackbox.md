# Cahier des charges du boîtier enregistreur mon50ccetmoi (v2.0, 09/12/2026)

Ce document remplace le cahier des charges v1.0 de septembre 2026. Il reprend la demande de devis envoyée aux fabricants (prototype : 1 à 20 pièces).

## À quoi il sert
Un petit boîtier monté sur un 50 cm³ ou une voiture sans permis. Il enregistre le trajet et les chocs, garde les données d'un accident et les envoie au téléphone par Bluetooth.

## Où on en est
- Le logiciel du boîtier est écrit et se compile. Il n'a pas été essayé sur la carte finale, qui n'existe pas.
- La carte électronique reste à concevoir : il n'y a pas de fichiers Gerber utilisables (voir `hardware/production/AVERTISSEMENT_GERBER.md`).

## Électronique souhaitée
- Module ESP32-C3-MINI-1 (Bluetooth).
- GPS à 10 mesures par seconde avec son antenne. Le logiciel visait le Quectel L76-LB, annoncé arrêté par un distributeur en 2022. Remplaçant envisagé : Quectel LC76G, version (AB) seulement.
- Capteur de mouvement 6 axes, obligatoire : accéléromètre 3 axes (forces G, jusqu'à ±16 g) et gyroscope 3 axes. Le logiciel visait le MPU6050, qui n'est plus fabriqué. Remplaçant envisagé : ST LSM6DSOX, relié en I²C (gyroscope jusqu'à ±2000 °/s).
- Alimentation par le 12 V du véhicule, protégée contre l'inversion de polarité, les surtensions et les courts-circuits.
- Batterie de secours, et détection immédiate de la coupure du 12 V.
- Détection d'ouverture : boucle de cuivre et capteur de lumière.
- **Prévenir avant tout changement de composant** : le logiciel devra être adapté.

## Boîtier et environnement
- Épaisseur totale, batterie comprise : pas plus qu'un disque dur externe de poche, 20 mm au maximum, plus fin si possible.
- Étanche à la pluie et à la boue : IP69 obligatoire (jet haute pression et chaud) et IP67 pour l'immersion, logement de batterie compris. Supporte les vibrations. Électronique : de -20 à +85 °C.
- La batterie supporte moins : une cellule au lithium ne se recharge pas sous 0 °C. Indiquer ses limites et couper la charge hors de ces limites.
- Le capteur de lumière doit rester utile une fois la résine coulée.
- La carte électronique est enrobée de résine ; la batterie ne l'est jamais.
- Pour la sécurité, seul un garage partenaire change la batterie.
- Batterie remplaçable par un garage partenaire : dans un logement séparé, sans ouvrir ni couper la détection d'ouverture de l'électronique, avec un connecteur qui ne lâche pas aux vibrations, des vis de sécurité inox Torx T6 à téton central et une étanchéité conservée après remplacement.

## Programmation (faite par mon50ccetmoi)
- Cartes livrées vierges et sans résine.
- Points accessibles : UART0 (TX, RX), GND, 3V3, BOOT (GPIO9), EN.
- Fournir la liste des broches utilisées (GPS, capteur, détection d'ouverture, mesure du 12 V et de la batterie, voyant).

## Réponses demandées au fabricant, par écrit
1. Conception de la carte, fabrication, assemblage et boîtier : lesquels sont assurés ?
2. Prix de la conception, prix par pièce (port et taxes compris) et délai.
3. Les plans (schéma, carte, Gerber, liste des composants) seront-ils la propriété de mon50ccetmoi ?
4. Batterie : une LiPo plate est envisagée. Est-elle sûre ici, ou une LiFePO4 plate est-elle conseillée ?
5. Le logement respecte-t-il la règle européenne sur les batteries amovibles (règlement 2023/1542, article 11) ?
6. La procédure de remplacement de la batterie pour les garages sera-t-elle fournie (joints neufs, serrage des vis, contrôle d'étanchéité) ?
7. Marquage CE (radio) : que prend le fabricant en charge, à quel prix ?
8. Après la programmation, peut-il mettre la résine ?
9. Certifications et références en Europe.

## Points de l'ancien cahier v1.0 non repris dans la demande de devis (à décider)
Ces points n'étaient pas dans la demande de devis du 08/12/2026. Ils ne sont **pas** des exigences tant qu'ils n'ont pas été confirmés :
- numéro de série unique gravé et code QR par boîtier (traçabilité par les garages) ;
- démarrage sécurisé et signature du firmware par l'ESP32-C3 ;
- effacement immédiat des clés à l'ouverture (déjà prévu côté firmware) ;
- homologation SRA (catégorie traceur/antivol) ;
- charge par port USB-C : à revoir, car la batterie est maintenant changée par un garage et le boîtier est alimenté par le 12 V du véhicule.

L'ancien texte reste consultable dans l'historique git (version du 08/09/2026).
