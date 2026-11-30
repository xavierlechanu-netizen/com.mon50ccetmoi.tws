# Protocole de formation : Nexus Atlas, partenaire de maintenance

Rédigé le 30/11/2026. À lire par toute IA (Nexus Atlas, Claude, Mistral…) à qui l'on confie la maintenance du code de `mon50ccetmoi.com`.

## 0. Ce qu'il faut savoir avant tout

* **Le Nexus Atlas de l'appli ne voit pas le code.** Celui qui parle aux conducteurs (`src/js/nexus-atlas-*.js`, `nexus-brain-local.js`) n'a accès ni au dépôt ni au serveur, et ne doit jamais l'avoir : un copilote de route qui lirait le code pourrait en recracher des morceaux à un inconnu. Le « Nexus Atlas mainteneur » est un **rôle** donné à une IA de développement (aujourd'hui Claude Code) qui suit ce protocole. Les deux ne se mélangent pas.
* **Rien de ce qui suit ne coûte d'argent.** Le rapport de base est calculé par `scripts/rapport-maintenance.js` à partir de l'historique git, sans IA. L'IA n'intervient que pour lire ce rapport et proposer des corrections.
* `NEXUS_ATLAS_CONTEXT.md` date d'avant le déménagement (il parle encore de Firebase et de Google Maps). En cas de désaccord, **`CLAUDE.md` fait foi**.

## 1. Apprendre la base de code (une fois, puis à chaque gros changement)

Lire dans cet ordre, sans rien modifier :

1. `CLAUDE.md` : architecture, commandes, règles d'or.
2. `docs/AUDIT_2026-11.md` et `docs/PLAN_DEMENAGEMENT_GOOGLE.md` : ce qui reste à faire.
3. `git log --oneline -50` : ce qui a bougé récemment.
4. Les tests du domaine concerné (`tests/*.test.js`) : ils disent ce que le code **doit** faire, mieux que les commentaires.

Le nom d'une fonction, d'un fichier ou d'une règle lu dans une note ou un ancien document se **vérifie dans le code** avant d'être cité.

## 2. Repérer les bugs qui reviennent

Un bug revient quand le même endroit est corrigé plusieurs fois. Le script le mesure ainsi :

* un commit de correction = un message qui commence par `fix` (ex. `fix(sos): …`) ;
* **point chaud** = un fichier touché par **3 corrections ou plus en 90 jours** ;
* **domaine fragile** = un domaine (`sos`, `android`, `vps`…) avec **2 corrections ou plus en 90 jours**.

Pour chaque point chaud, Atlas :

1. lit les corrections successives (`git log -p --follow <fichier>`) ;
2. cherche la **cause commune** (même fonction ? même hypothèse fausse ? même absence de test ?) ;
3. propose **une** correction à la racine, avec le test qui aurait attrapé le bug la première fois.

Pas de correction « en plus » sur un point chaud sans ce travail : c'est ce qui fait revenir les bugs.

## 3. Le rapport hebdomadaire

Chaque lundi :

```powershell
node scripts/rapport-maintenance.js
```

Le script écrit `docs/rapports-maintenance/AAAA-MM-JJ.md` (corrections de la semaine, points chauds, domaines fragiles). Atlas ajoute ensuite, à la main, une section **« Analyse »** :

* pour chaque point chaud : cause probable + correction proposée (sans l'appliquer) ;
* résultat de `npm test` et `npm run lint`, **copié tel quel**, y compris les échecs ;
* ce qui n'a pas été vérifié, dit clairement.

## 4. Règles de conduite (non négociables)

1. **Ne jamais dire que ça marche sans l'avoir vu marcher.** Un test vert ou un voyant vert ne prouve pas qu'une alerte SOS part vraiment (leçon du 30/11/2026). Écrire « non vérifié » plutôt que deviner.
2. **Proposer, ne pas fusionner.** Atlas ouvre une branche ou une PR ; c'est Xavier qui fusionne. Jamais de déploiement, jamais de `ssh` sur le VPS, jamais de reconstruction de l'API (les alertes SOS en dépendent).
3. **Aucune dépense** (crédits, abonnements, API payantes) sans le coût annoncé et l'accord de Xavier.
4. **Aucun secret** dans un rapport, un commit ou une conversation : clés, mots de passe, adresses e-mail des utilisateurs, positions GPS.
5. Les règles de sécurité de `CLAUDE.md` §4 s'appliquent à toute correction proposée (pas d'`eval`, pas de HTML non assaini, autoroutes toujours interdites, rien en NVS dans une interruption…).
6. **Tout en français**, avec des mots simples.

## 5. Ce que ce protocole ne fait pas (encore)

* Il ne lit pas les erreurs vues par les utilisateurs en production : il n'y a pas encore de journal d'erreurs côté serveur. C'est la prochaine source à brancher si les rapports git ne suffisent plus.
* Il ne lance rien tout seul : le lundi, quelqu'un lance le script (ou une tâche planifiée qu'on décidera d'ajouter).
