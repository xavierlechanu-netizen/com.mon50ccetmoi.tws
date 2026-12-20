# Demande de rendez-vous au garage par Nexus Atlas (20/12/2026)

**But :** le pilote dit à Nexus « prends rendez-vous à mon garage pour une vidange mardi matin » ; Nexus prépare la demande, le pilote l'envoie d'un geste (téléphone ou e-mail), le garage confirme.

**Décisions de Xavier :** Nexus prépare, le pilote envoie ; **seulement les garages du réseau** (droit d'entrée payé, charte acceptée). Pas les garages affichés gratuitement. Réservé aux **comptes GOLD**.

**Écarté :** réponse du garage dans l'appli (il faudrait prévenir le garage : ni e-mail ni notification côté serveur aujourd'hui) ; vrai agenda de créneaux (trop lourd sans garage inscrit) ; SMS (budget réservé au SOS).

## Règles

- Nexus ne dit jamais « réservé » : c'est le garage qui confirme.
- En roulant (`window.isRiding`) : Nexus demande de s'arrêter, n'ouvre rien.
- La demande ne passe pas par notre serveur : elle part du téléphone ou de la messagerie du pilote.
- Une urgence passe toujours avant (contrôle inchangé de `nexus-brain-local.js`).
- Réseau vide, liste injoignable et garage nommé mais absent du réseau : trois messages différents, jamais de garage inventé.

## Morceaux

1. **Serveur** : e-mail facultatif dans la fiche du garage (`garage_profiles.email`, migration 016), rendu par `GET /api/v1/garages`. Vérifié strictement (pas d'espace, `?`, `&` ni retour à la ligne).
2. **Tableau de bord garage** : champ « E-mail pour les rendez-vous (facultatif, visible des pilotes) ».
3. **Commande** : action `GARAGE_APPOINTMENT` dans `nexus-atlas-voice.js`, transmise par `nexus-brain-local.js` sans fermer le chat.
4. **`src/js/garage-appointment.js`** :
   - `parseAppointment(text, { garages, favorite, position, today })` → `{ garages, garage, unknown, reason, date, moment }` ; ordre du choix : garage nommé, puis « mon garage » retenu sur le téléphone, puis le plus proche ;
   - `appointmentMessage({ reason, date, moment, vehicle })` → texte de la demande ;
   - `buildAppointmentCard(text, { garages, … })` → formulaire affiché dans le chat.
5. **Textes** : confidentialité (e-mail du garage, demande de rendez-vous), page garage.

## À ne pas rater (chacun a son test)

- « mardi » dit un mardi : le mardi suivant ; « mardi 29 » : date laissée vide plutôt que fausse.
- « annule mon rendez-vous », « j'ai rendez-vous chez le dentiste », « quand prendre rendez-vous ? » : pas de formulaire.
- « emmène-moi à mon rendez-vous à Lyon » reste un itinéraire.
- Garage sans e-mail : bouton Appeler seul ; garage sans téléphone ni e-mail : pas proposé.
- Nom de garage piégé (`<img …>`) : affiché comme du texte.
