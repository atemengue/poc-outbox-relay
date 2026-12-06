# Décisions de conception

Registre des choix faits pendant la construction du POC. Chaque entrée garde les options envisagées, pour pouvoir justifier le choix dans `docs/ADR.md`.

- **Décisions (D…)** : points tranchés par le responsable du projet, souvent issus des « Décisions ouvertes » de `CLAUDE.md`.
- **Choix d'implémentation (I…)** : choix techniques faits pendant le développement, sans arbitrage explicite. Ils peuvent être remis en question.
- **Constats (C…)** : comportements observés pendant les tests et qui influencent les expériences.

Toutes les valeurs marquées « provisoire » sont **à calibrer** et à figer dans `docs/POC_CANVAS.md` avant le premier run officiel.

## Sommaire

| ID | Thème | Décision |
|---|---|---|
| D01 | Banc | Contrat mail : `POST /send`, ids dans le body, réponse 202 |
| D02 | Banc | Panne du tiers : 503 immédiat |
| D03 | Banc | Réconciliation par `paymentId` |
| D04 | Banc | Pas de `--maxmemory` sur Redis |
| D05 | Retry | Nombre maximal de tentatives, puis `failed` ; paramètres communs à B, C et D |
| D06 | Retry | `MAIL_TIMEOUT_MS` obligatoire, provisoire 2000 ms |
| D07 | A | L'API attend l'appel au tiers avant de répondre |
| D08 | B | Backoff par une colonne `outbox.next_attempt_at` |
| D09 | B | Verrou conservé pendant l'envoi |
| D10 | B | Polling : intervalle et lot obligatoires, provisoires |
| D11 | C, D | BullMQ 6.x |
| D12 | C | `enableOfflineQueue: false` côté producteur |
| D13 | C, D | `BULL_CONCURRENCY` obligatoire, provisoire 10 |
| D14 | C, D | Rétention des N derniers jobs |
| D15 | D | Idempotence `processed_messages` + `jobId`, désactivable |
| D16 | D | Relay en polling |
| D17 | D | Pas de republication des lignes `published` ; AOF en paramètre de run |
| D18 | Mesure | Processus Node dans des conteneurs |
| D19 | Mesure | Pas de limites sur les conteneurs applicatifs |
| D20 | Mesure | JavaScript précompilé dans les conteneurs |
| D21 | Mesure | Collecte externe des ressources (docker stats, PostgreSQL, Redis), pas de prom-client pour l'instant |
| D22 | Mesure | Échantillonnage `SAMPLE_INTERVAL_S`, provisoire 1 s |
| D23 | Mesure | Dossiers de run `results/<date>_<E>_<config>_r<n>/` |
| D24 | E04 | Redis sans aucune persistance par défaut ; panne `REDIS_FAULT=stop\|kill` |
| D25 | Scénario | Récit « journée de lancement » : accès au cours, pic de paiements, limite de débit du tiers |
| D26 | Scénario | E01 à E07 restent des pannes isolées ; ajout d'une expérience composite E08 |
| D27 | Banc | Tiers réaliste (latence, limite de débit 429) comme base de toutes les expériences |
| D28 | Banc | Latence log-normale avec graine, en facteur à 2 niveaux (rapide, lent) |
| D29 | Banc | Limite de débit du mock par seau à jetons ; 429 traité comme tout échec |
| D30 | Banc | Échecs aléatoires (503 isolés, « accepté mais réponse perdue ») disponibles, à 0 par défaut |
| D31 | Calibrage | Recalibrage par phases : capacité, puis E01 à E07, puis E08 |
| D32 | Calibrage | Débits de charge déduits de la capacité mesurée |
| D33 | Calibrage | 3 répétitions sur un sous-ensemble (E01, E02, E07), 1 ailleurs |
| D34 | Calibrage | Capacité : critère composé (débit livré, retard borné, retard résorbé) |
| D35 | Calibrage | Paliers de débit géométriques (×2), puis affinage autour de la rupture |
| D36 | Calibrage | Paliers de 60 s en phase 1 |
| D37 | Calibrage | Pas de mesure de capacité pour A ; A est vérifié au débit d'E01 |
| D38 | Équité | B comparé deux fois : tel que conçu (1 worker) et à parallélisme égal à D |
| D39 | Équité | Parallélisme égal pour B : 10 workers (`OUTBOX_WORKERS=10`), sans code nouveau |
| D40 | Calibrage | Marges strictes du critère de capacité : ratio ≥ 0,98, pente ≤ 2 % du débit, résorption ≤ 5 s |
| D41 | Point de décision 1 | E01 à 50 % de la capacité de B : 2,5 req/s (tiers lent), 16 req/s (tiers rapide) |
| D42 | Point de décision 1 | E07 à deux débits : environ 50 % et 125 % de la capacité des configs parallèles (lent 24 et 60, rapide 224 et 560) |
| D43 | Point de décision 1 | Seau à jetons à environ 50 % de la capacité des configs parallèles (lent 24/s, rapide 224/s), rafale d'1 s |
| D44 | Point de décision 1 | Tiers lent pour les expériences à un seul niveau (E02 à E06) |
| D45 | E06 | Deux variantes : crash seul (rétention normale) et rétention courte (`BULL_KEEP_JOBS=0`), chacune avec et sans idempotence |
| D46 | Phase 2 | B×10 mesuré dans E01, E02 et E07 |
| D47 | Phase 2 | Pas d'échecs aléatoires du tiers en phase 2 ; décision reportée à E08 (phase 3) |
| D48 | Phase 2 | Charge 60 s, panne à 20 s ; 10 s (E02, E05), 5 s (E04), redémarrage après 3 s (E03, E06) |
| D49 | Phase 2 | Attente de résorption plafonnée à 180 s ; au-delà, « non livrés à la fin » |
| D50 | Phase 2 | E07 : 3 répétitions à 50 %, 1 seule à 125 % |
| D51 | Phase 2 | Trois sessions : E01 et E02 ; E03 à E06 ; E07 |
| D52 | E04 | E04 joué à 24 req/s (au lieu du débit nominal), pour avoir des jobs dans Redis au moment du kill |

---

## Banc de mesure

### D01 : Contrat entre `mailClient` et le mock-mail

- **Contexte.** Le mock-mail est la source de vérité de la livraison. Il doit journaliser de quoi réconcilier.
- **Options.**
  1. `POST /send` avec `messageId` et `paymentId` dans le body.
  2. `POST /send` avec l'id dans un en-tête `Idempotency-Key`, plus proche d'une API réelle.
- **Choix.** Option 1 : `{messageId, paymentId, type, payload}`, réponse `202 {"status":"accepted"}`.
- **Conséquences.** Tous les ids sont visibles dans le journal du mock. Le mock ne déduplique pas.

### D02 : Comportement du mock pendant une panne

- **Options.**
  1. 503 immédiat.
  2. Aucune réponse (la requête reste pendante).
  3. Mode choisi à chaque appel de `/admin/chaos`.
- **Choix.** 503 immédiat.
- **Conséquences.** Échec rapide et déterministe. **Le timeout de `mailClient` n'est pas exercé** par la panne : il faut le tester à part s'il compte pour une expérience (notamment le verrou de ligne en B).

### D03 : Clé de réconciliation

- **Options.**
  1. `paymentId`.
  2. `messageId`.
- **Choix.** `paymentId` : un paiement correspond à un courriel attendu.
- **Conséquences.** La clé est identique dans les 4 configs (A et C n'ont pas de ligne outbox). Un renvoi avec un autre `messageId` reste compté comme doublon du même paiement.

### D04 : Mémoire maximale de Redis

- **Contexte.** `noeviction` ne s'applique que si `maxmemory` est défini. Le conteneur Redis est limité à 256 Mo.
- **Options.**
  1. Définir `--maxmemory` sous la limite du conteneur : Redis refuse alors les écritures (erreur OOM).
  2. Ne rien définir.
- **Choix.** Option 2.
- **Conséquences.** À 256 Mo, Docker tue Redis. Ce cas est mesuré comme un **crash de Redis** (pertinent pour E07).

## Politique de retry

### D05 : Tentatives, backoff et passage à `failed`

- **Options.**
  1. Nombre maximal de tentatives, puis `failed`.
  2. Retry illimité, jamais `failed`.
- **Choix.** Option 1, avec des paramètres **communs à B, C et D** :
  - `RETRY_MAX_ATTEMPTS` : tentatives au total, provisoire 10 ;
  - `RETRY_BACKOFF_BASE_MS` : délai `base × 2^(échecs − 1)`, provisoire 1000 ms.
- **Conséquences.**
  - Une ligne ou un job `failed` compte comme **perdu**.
  - Le nombre de tentatives doit couvrir la plus longue panne prévue. Avec les valeurs provisoires, cela fait environ 8,5 min.
  - La formule de BullMQ 6 est vérifiée dans `node_modules` : `2^(attemptsMade − 1) × delay`. Elle est identique à `backoffDelayMs` (B).

### D06 : Timeout de l'appel au tiers

- **Options.**
  1. Variable obligatoire avec une valeur provisoire.
  2. Variable obligatoire avec une valeur fixée par le responsable du projet.
- **Choix.** `MAIL_TIMEOUT_MS` obligatoire, provisoire 2000 ms.

## Configuration A

### D07 : L'API attend-elle le tiers ?

- **Options.**
  1. Oui : commit, appel au tiers, puis réponse 200.
  2. Non : réponse immédiate, l'appel part en arrière-plan.
- **Choix.** Option 1, l'implémentation naïve typique.
- **Conséquences.** La latence du tiers, jusqu'au timeout, est incluse dans celle du webhook. L'erreur est avalée sans trace, ce qui est voulu.

## Configuration B

### D08 : Backoff dans le worker outbox

- **Contexte.** Le schéma initial n'avait aucune colonne de prochaine tentative. Sans elle, une ligne en échec serait retentée à chaque polling.
- **Options.**
  1. Ajouter `next_attempt_at`.
  2. Pas de backoff, schéma inchangé.
- **Choix.** Option 1 (`migrations/002_outbox_next_attempt.sql`), avec l'index `(status, next_attempt_at)`.
- **Conséquences.** B a le même backoff que C et D. Les configurations restent comparables.

### D09 : Verrou pendant l'envoi

- **Options.**
  1. Garder les lignes verrouillées dans la transaction pendant l'appel HTTP.
  2. Réserver les lignes (colonne `locked_until`), puis envoyer hors transaction.
- **Choix.** Option 1 : `BEGIN`, `SELECT … FOR UPDATE SKIP LOCKED`, envois, `UPDATE`, puis `COMMIT`.
- **Conséquences.**
  - Le timeout de `mailClient` borne la durée du verrou.
  - Un crash avant le COMMIT renvoie **tout le lot** : jusqu'à `OUTBOX_BATCH_SIZE` doublons, livraison au moins une fois.

### D10 : Paramètres du polling B

- **Choix.** `OUTBOX_POLL_INTERVAL_MS` (provisoire 500 ms) et `OUTBOX_BATCH_SIZE` (provisoire 10), tous deux obligatoires.
- **Conséquences.** Un lot plein est enchaîné sans pause.

## Configurations C et D (BullMQ)

### D11 : Version de BullMQ

- **Options.**
  1. Rester en 6.x (installé : 6.7.10).
  2. Revenir en 5.x, comme l'indiquait la cible initiale.
- **Choix.** Option 1. `CLAUDE.md` a été corrigé.

### D12 : Redis coupé au moment du `queue.add()` (C)

- **Options.**
  1. Échec immédiat (`enableOfflineQueue: false`).
  2. File d'attente ioredis par défaut : le webhook reste bloqué jusqu'à la reconnexion.
- **Choix.** Échec immédiat.
- **Conséquences.** Le paiement reste commité, le courriel est perdu, l'erreur est loggée, et le webhook répond quand même 200. C'est la faiblesse voulue de C, rendue explicite et mesurable.

### D13 : Concurrence du worker BullMQ

- **Options.** `BULL_CONCURRENCY` provisoire à 10 (aligné sur le lot de B), ou à 1.
- **Choix.** 10.
- **Conséquences.** **Différence à documenter dans la comparaison** : B envoie un lot à la suite, alors que BullMQ traite 10 jobs en parallèle.

### D14 : Rétention des jobs terminés

- **Options.**
  1. Garder les N derniers jobs.
  2. Tout garder (défaut de BullMQ).
  3. Supprimer à la fin du job.
- **Choix.** Option 1 : `BULL_KEEP_JOBS`, provisoire 1000, s'applique aux jobs terminés et aux jobs échoués. 0 signifie suppression immédiate.
- **Conséquences.** La mémoire de Redis est bornée. La déduplication par `jobId` ne vaut **que dans cette fenêtre**.

## Configuration D

### D15 : Idempotence du worker

- **Options.**
  1. `processed_messages` + `jobId`.
  2. `jobId` seul.
- **Choix.** Option 1, désactivable par `IDEMPOTENCY=on|off` pour jouer E06 avec et sans idempotence.
- **Conséquences.** Le worker saute un message déjà présent dans `processed_messages`. Il l'y inscrit dans la même transaction que le passage à `sent`.

### D16 : Détection des lignes `pending` par le relay

- **Options.**
  1. Polling.
  2. `LISTEN/NOTIFY` avec un polling de secours.
- **Choix.** Polling : `RELAY_POLL_INTERVAL_MS` (provisoire 500 ms) et `RELAY_BATCH_SIZE` (provisoire 10).
- **Conséquences.** Le principe est le même que le worker B, ce qui rend les deux configs comparables.

### D17 : Reprise après une perte de données Redis

- **Options.**
  1. Aucune reprise, l'AOF devient un paramètre de run.
  2. Republier les lignes `published` non `sent` au-delà d'un délai.
- **Choix.** Option 1 : le relay ne lit que `pending`.
- **Conséquences.** Une ligne `published` dont le job a disparu n'est pas reprise. E04 se joue sans puis avec AOF (`REDIS_ARGS`), et la perte éventuelle de D devient un **résultat mesuré**. Aucun seuil n'est à inventer.

## Infrastructure de mesure

### D18 : Où tournent les processus Node

- **Choix.** Dans des conteneurs : une image, un service par `ROLE`, et un profil Compose par configuration, nommé comme `DELIVERY_MODE`.
- **Conséquences.**
  - `docker stats` mesure chaque processus.
  - Les scripts de preuve testent exactement ce qui sera mesuré.
  - Sous Docker Desktop (macOS), les chiffres sont ceux de la VM : sa configuration est à noter dans chaque run.

### D19 : Limites des conteneurs applicatifs

- **Options.**
  1. Aucune limite.
  2. Des limites provisoires par variable.
  3. Une enveloppe globale de type VPS.
- **Choix.** Aucune limite : on observe. Seuls PostgreSQL (1 CPU / 512 Mo) et Redis (0,5 CPU / 256 Mo) sont limités.

### D20 : `tsx` ou JavaScript précompilé dans les conteneurs

- **Constat de départ.** Avec `tsx`, chaque processus charge le compilateur. Or D a un processus Node de plus que B.
- **Choix.** Un Dockerfile multi-étapes : `tsc` compile vers `dist/`, puis `node dist/main.js` tourne avec les seules dépendances de production. `tsx` passe en `devDependencies` et reste utilisé sur l'hôte.
- **Conséquences.** Relevé ponctuel à vide, stack D (ce n'est pas une mesure de run) :

  | Conteneur | `tsx` | JS précompilé |
  |---|---|---|
  | api | 72,8 Mo | 41,1 Mo |
  | bull-worker | 68,7 Mo | 39,4 Mo |
  | relay | 70,1 Mo | 39,5 Mo |
  | mock-mail | 46,4 Mo | 18,9 Mo |
  | image | 302 Mo | 278 Mo |

### D21 : Source des métriques de ressources

- **Options.**
  1. Collecte externe : `docker stats` échantillonné, statistiques PostgreSQL avant et après, Redis `INFO`.
  2. Ajouter `prom-client` dans chaque processus (endpoint `/metrics`).
- **Choix.** Option 1. `prom-client` viendra plus tard si un besoin apparaît.
- **Conséquences.** Les mesures de `CLAUDE.md` sont couvertes sans toucher au code applicatif :
  - CPU et mémoire par conteneur ;
  - écritures PostgreSQL (WAL, commits, insertions et mises à jour) ;
  - taille de la base ;
  - mémoire Redis.

  Il n'y a en revanche aucune métrique interne aux processus (heap, délai de la boucle d'événements).

### D22 : Intervalle d'échantillonnage

- **Choix.** `SAMPLE_INTERVAL_S`, provisoire 1 s.
- **Conséquences.** L'intervalle **réel** est plus long, environ 3,2 s (constat C04). Il est consigné dans chaque `summary.txt`.

### D23 : Nommage des dossiers de run

- **Options.**
  1. `<date>_<E>_<config>_r<n>`.
  2. Arborescence `<E>/<config>/r<n>`.
- **Choix.** Option 1, par exemple `results/20261128-042633_E02_outbox_r1/`.
- **Conséquences.** Les dossiers se trient par date. Une nouvelle exécution n'écrase jamais un run existant.

### D24 : Persistance de Redis et type de panne pour E04

- **Contexte.** Même avec `--appendonly no`, Redis garde ses instantanés RDB (`save 3600 1 300 100 60 10000`). Un arrêt propre sauvegarde donc les données, et « sans AOF » ne perdait rien.
- **Options.**
  1. Aucune persistance par défaut, et un type de panne en paramètre.
  2. Garder RDB, avec une panne de type `kill`.
  3. Tout en paramètres.
- **Choix.** Option 1 :
  - `REDIS_ARGS` vaut par défaut `--appendonly no --save ""` ;
  - E04 prend `REDIS_FAULT=stop|kill` ;
  - les runs « avec AOF » passent `REDIS_ARGS=--appendonly yes`.
- **Conséquences.** Sans persistance, tout redémarrage de Redis vide la file.

## Scénario de motivation

Voir `SCENARIO_MOTIVATION.md`.

### D25 : Éléments du récit

- **Contexte.** La campagne de calibrage montre que le scénario initial donne raison à B trop facilement : avec un tiers instantané, H4 et H6 ne sont pas discriminantes.
- **Options.**
  1. Enjeux de la perte : le courriel contient l'accès au cours.
  2. Pic de paiements (lancement, promotion).
  3. Limite de débit du tiers (429).
  4. Redéploiement en pleine charge, et mesure de la détectabilité d'une perte.
- **Choix.** Options 1, 2 et 3.
- **Conséquences.** Le redéploiement et la détectabilité sont mis de côté. Le récit crée des conditions favorables **et** défavorables à D.

### D26 : Intégration du récit aux expériences

- **Options.**
  1. Fil conducteur, plus une expérience composite E08.
  2. Fil conducteur seulement.
  3. Remplacer E07 par le pic.
- **Choix.** Option 1. E01 à E07 restent des pannes isolées (A8). E08 « journée de lancement » combine le pic et le tiers lent qui limite le débit.
- **Conséquences.** A8 admet une exception explicite, E08. Ses résultats sont plus réalistes, mais plus difficiles à attribuer à une cause unique : on les lit à la lumière de E01 à E07.

### D27 : Tiers réaliste

- **Options.**
  1. Partout, comme nouvelle base.
  2. Latence partout, échecs seulement dans des expériences dédiées.
  3. Seulement dans E07 et E08.
- **Choix.** Option 1 : toutes les expériences tournent avec un tiers qui a une latence et une limite de débit. Le tiers est identique pour A, B, C et D, ce qui respecte la règle « seul `DELIVERY_MODE` change ».
- **Conséquences.**
  - E01 n'est plus un cas « sans aucune erreur » si la limite de débit est atteinte.
  - Les chiffres de la campagne de calibrage du 2026-11-28 (mock instantané) ne sont plus comparables ; il faudra recalibrer.
  - La forme et les valeurs de la latence et de la limite sont à calibrer ; le taux d'échec aléatoire n'est pas tranché.

## Tiers réaliste et recalibrage

Décisions du 2026-12-02. Toutes les valeurs chiffrées restent **à calibrer**.

### D28 : Latence du tiers simulé

- **Contexte.** Sources publiques (Knock, mesures de l'acceptation par l'API, consultées le 2026-11-29) : p50 d'environ 15 à 170 ms, p99 d'environ 100 à 500 ms selon le fournisseur, avec une longue traîne. Voir `SCENARIO_MOTIVATION.md`.
- **Options (niveaux).**
  1. Facteur à 2 niveaux.
  2. Valeur unique représentative.
  3. Facteur à 3 niveaux.
- **Options (forme).**
  1. Log-normale avec graine.
  2. Uniforme avec graine.
  3. Fixe.
- **Choix.**
  - Pas de fournisseur de référence : les sources bornent la plage plausible.
  - La latence est un **facteur à 2 niveaux** (« rapide » et « lent ») dans cette plage, au moins pour E01, E07 et E08, et un seul niveau ailleurs.
  - Distribution **log-normale** calée sur une médiane et un p99, avec une graine pour rejouer la même séquence.
- **Conséquences.**
  - Les hypothèses comparatives doivent préciser le niveau de latence où elles s'appliquent.
  - Avec un worker B séquentiel, le débit maximal de B est d'environ 1 / latence : la charge « nominale » d'E01 doit être revue (D32).
- **Valeurs (2026-12-02).** Les deux bornes de la plage publiée : rapide p50 15 ms / p99 100 ms (≈ SendGrid), lent p50 170 ms / p99 450 ms (≈ Amazon SES). Moyennes des tirages : environ 21 ms et 185 ms.

### D29 : Limite de débit du tiers (429)

- **Options (mécanisme).**
  1. Seau à jetons.
  2. Fenêtre fixe par seconde.
  3. Limite de concurrence.
- **Options (réaction des configurations).**
  1. Le 429 est un échec comme un autre.
  2. Le client respecte `Retry-After`.
  3. Le 429 n'incrémente pas `attempts`.
- **Choix.**
  - **Seau à jetons** : un débit soutenu et une rafale tolérée ; une limite à 0 veut dire aucune limite.
  - La limite de concurrence est écartée : elle ne toucherait que D par construction.
  - Le **429 est traité comme un 503** : retry avec le backoff commun en B, C et D, perte en A. Le client le fait déjà (toute réponse hors 2xx lève une `MailError`) ; aucun code de livraison ne change.
- **Conséquences.** Une limitation longue peut mener des lignes à `failed` (D05). Le limiteur côté émetteur reste une tactique absente (`TACTIQUES_RESILIENCE.md`).

### D30 : Échecs aléatoires du tiers

- **Options.**
  1. 503 isolés et « accepté mais réponse perdue », à 0 par défaut.
  2. 503 isolés seulement.
  3. Aucun.
- **Choix.** Option 1. Le mock sait produire les deux, avec une probabilité chacun, désactivés par défaut.
- **Conséquences.** Le cas « accepté mais réponse perdue » permet de tester H3 sur la vraie source de doublons : `processed_messages` ne le couvre pas, car l'envoi précède le marquage. Les expériences où on les active restent à décider.

### D31 : Déroulé du recalibrage

- **Options.**
  1. Par phases.
  2. Une seule campagne.
- **Choix.** Par phases, avec un arrêt entre chaque phase pour fixer les paramètres de la suivante :
  1. capacité (balayage de débit) ;
  2. E01 à E07 aux débits déduits ;
  3. E08.

### D32 : Choix des débits de charge

- **Options.**
  1. Mesurer la capacité d'abord.
  2. Débits « métier » du scénario.
  3. Reprendre 10, 50, 100, 200 et 400 req/s.
- **Choix.** Option 1. La phase 1 mesure le débit maximal soutenable de B, C et D à chaque niveau de latence. E01 est ensuite fixé à une fraction de la capacité de B, et E07 et E08 au-dessus. Les fractions sont à décider après la phase 1.

### D33 : Répétitions pendant le recalibrage

- **Options.**
  1. 3 répétitions sur un sous-ensemble.
  2. 1 partout.
  3. 3 partout.
- **Choix.** 3 répétitions sur E01, E02 et E07, 1 ailleurs. Elles servent à estimer la variance, donc à fixer les marges de réfutation et le nombre de répétitions officielles.

### D34 : Définition de la capacité (phase 1)

- **Options.**
  1. Critère composé.
  2. Débit livré seul.
  3. Latence p95 sous un seuil.
- **Choix.** Option 1. Un palier est **soutenu** si les trois conditions tiennent :
  - le débit livré atteint le débit envoyé, à une marge près ;
  - le retard (messages en attente) ne croît pas sur la seconde moitié du palier ;
  - le retard est résorbé peu après la fin de la charge.
  
  La **capacité** est le plus haut palier soutenu.
- **Conséquences.**
  - Il faut suivre le retard **pendant** le run, pas seulement à la fin.
  - Les marges ne sont pas fixées d'avance : le rapport de phase 1 affiche les trois indicateurs par palier, et les marges sont choisies au point de décision 1, au vu des mesures. Elles sont ensuite consignées.
  - Le seuil de latence (option 3) est écarté, car B et D ont déjà environ 500 ms de polling.

### D35 : Paliers de débit (phase 1)

- **Options.**
  1. Paliers géométriques, puis affinage.
  2. Une liste fixe commune.
  3. Des paliers centrés sur l'estimation théorique.
- **Choix.** Option 1 : des paliers ×2 jusqu'à la rupture, puis 2 ou 3 paliers intermédiaires autour du point de rupture, pour chaque configuration et chaque niveau de latence.
- **Conséquences.** On ne suppose pas la capacité, on la mesure. Le premier palier et l'affinage sont fixés dans le script de phase 1.

### D36 : Durée d'un palier (phase 1)

- **Options.**
  1. 30 s.
  2. 60 s.
  3. 120 s.
- **Choix.** 60 s, soit environ 18 relevés à l'intervalle réel d'environ 3,3 s (C04). La phase 1 dure environ 1 h 30.

### D37 : Config A en phase 1

- **Options.**
  1. Pas de mesure de capacité ; vérification au débit d'E01.
  2. Les mêmes paliers que les autres configurations.
- **Choix.** Option 1. A n'accumule pas de retard : sa « capacité » est celle de l'API qui attend le tiers. Le débit d'E01 est choisi d'après B, puis on vérifie que A le tient (latence du webhook, itérations k6 abandonnées).


## Équité et marges (après la phase 1, tiers lent)

Décisions du 2026-12-02, prises au vu du bilan de `CALIBRAGE.md`, phase 1.

### D38 : Équité du parallélisme entre B et D

- **Contexte.** C06 : avec le tiers lent, le rapport de capacité d'environ 10 entre B et D est celui du parallélisme réglé (1 worker B séquentiel contre `BULL_CONCURRENCY=10`). La supposition A9 ne tient pas telle quelle.
- **Options.**
  1. Les deux.
  2. Parallélisme égal seulement.
  3. Tels que configurés.
- **Choix.** Option 1. B est mesuré deux fois :
  - **B** tel que conçu : 1 worker, envoi séquentiel ;
  - **B×10** : autant d'envois simultanés que D.
- **Conséquences.**
  - On sépare ce que BullMQ apporte « par défaut » de ce qu'il apporte au-delà du parallélisme.
  - H6 doit être reformulée pour préciser la variante de B.
  - Plus de runs : B compte deux fois dans les expériences concernées (lesquelles : à décider pour la phase 2).

### D39 : Parallélisme égal pour B

- **Options.**
  1. 10 workers B.
  2. Envoi du lot en parallèle dans un seul worker.
- **Choix.** Option 1 : `OUTBOX_WORKERS=10`, soit `docker compose --scale outbox-worker=10`. Aucun code modifié ; `FOR UPDATE SKIP LOCKED` répartit déjà les lignes (C02).
- **Conséquences.**
  - Coût réel visible : 10 processus et autant de connexions PostgreSQL (utile pour H7).
  - Chaque worker envoie toujours son lot message par message : la latence par lot reste d'environ 2 s avec le tiers lent.
  - « Seul `DELIVERY_MODE` change » devient « seuls `DELIVERY_MODE` et le nombre de workers B changent », de façon explicite et consignée.

### D40 : Marges du critère de capacité

- **Contexte.** Paliers tenus : ratio de 0,99 à 1,01, pente d'environ 0, résorption de moins de 2 s. Palier 56 de C et D : ratio 0,95, pente de +2,7 à +3 msg/s, résorption de 4 à 5 s.
- **Options.**
  1. Strict.
  2. Tolérant (ratio ≥ 0,95, résorption ≤ 10 s).
  3. Ratio seul ≥ 0,98.
- **Choix.** Option 1. Un palier est tenu si **toutes** les conditions suivantes sont vraies :
  - ratio ≥ 0,98 ;
  - pente du retard ≤ 2 % du débit envoyé ;
  - résorption ≤ 5 s.
- **Conséquences.** Capacités avec le tiers lent : B = 5 req/s, C = 48 req/s, D = 48 req/s. Le rapport de phase 1 peut afficher ce verdict.


## Point de décision 1 (après la phase 1)

Décisions du 2026-12-02, au vu des capacités retenues (D40) : B 5 / 32, B×10, C et D 48 / 448 req/s (tiers lent / rapide). Voir `CALIBRAGE.md`, phase 1.

### D41 : Débit d'E01

- **Options.**
  1. 50 % de la capacité de B.
  2. 80 %.
  3. Le même débit pour les deux niveaux de latence.
- **Choix.** Option 1 : **2,5 req/s** avec le tiers lent, **16 req/s** avec le tiers rapide.
- **Conséquences.**
  - Marge confortable même si un palier limite bascule d'une répétition à l'autre.
  - Le script k6 accepte un débit décimal : 2,5 req/s s'écrit 25 requêtes par tranche de 10 s.
  - A doit tenir ce débit (D37) : à vérifier en phase 2.

### D42 : Débits d'E07

- **Options.**
  1. Deux débits.
  2. Un seul, au-dessus de B.
  3. Un seul, au-dessus de tous.
- **Choix.** Option 1 :
  - **environ 50 %** de la capacité des configs parallèles (lent **24**, rapide **224** req/s) : B est saturé, B×10, C et D tiennent ;
  - **environ 125 %** (lent **60**, rapide **560** req/s) : tout le monde sature ; on compare l'accumulation, la résorption et la dégradation de D avant C (phase 1, tiers rapide).
- **Conséquences.** Avec le seau actif (D43), le premier débit d'E07 tombe exactement à la limite du tiers, et le second la dépasse largement : les configs parallèles recevront des 429. C'est voulu pour H9, mais la capacité effective des configs parallèles devient celle du seau, pas la leur.

### D43 : Limite de débit du tiers

- **Options.**
  1. Environ 50 % de la capacité des configs parallèles.
  2. À la capacité de B.
  3. Désactivée sauf en E08.
- **Choix.** Option 1 : `MOCK_RATE_LIMIT_PER_S` = **24** (tiers lent) ou **224** (tiers rapide), rafale = 1 s de débit (valeur par défaut). Active dans toutes les expériences sauf la phase 1 (capacité, `EXPERIMENT=CAP`).
- **Conséquences.**
  - Au-dessus de la capacité de B : B n'est jamais limité par le tiers. Seules les configs parallèles reçoivent des 429 sous forte charge, ce qui teste directement H9.
  - Le seau est lié au niveau de latence.

### D44 : Niveau de latence des expériences à un seul niveau

- **Options.**
  1. Lent.
  2. Rapide.
  3. Les deux partout.
- **Choix.** Tiers **lent** pour E02 à E06. E01 et E07 restent aux deux niveaux (D28). E08 : à trancher en phase 3.
- **Conséquences.** Les pannes laissent un vrai retard à rattraper (H4), et des jobs attendent dans Redis au moment du kill en E04, condition pour tester H2 (C05). À vérifier en phase 2.


## Préparation de la phase 2

Décisions du 2026-12-02.

### D45 : Façon de jouer E06

- **Contexte.** C01 : avec la rétention normale, un crash du relay seul ne produit pas de doublon. Un doublon n'apparaît que si une ligne repasse `pending` alors que son job a déjà quitté Redis.
- **Options.**
  1. Les deux variantes.
  2. Rétention courte seulement.
  3. Crash seul seulement.
- **Choix.** Option 1 :
  - **crash seul**, rétention normale, `IDEMPOTENCY=on` et `off` : confirme C01 (aucun doublon attendu) ;
  - **rétention courte** (`BULL_KEEP_JOBS=0`), `IDEMPOTENCY=on` et `off` : un doublon est attendu sans idempotence, aucun avec.
- **Conséquences.** E06 compte 4 runs par répétition. Règle la décision ouverte sur E06.

### D46 : B×10 en phase 2

- **Options.**
  1. E01, E02 et E07.
  2. Partout où B apparaît.
  3. E07 seulement.
- **Choix.** Option 1 : là où le parallélisme compte (latence et coût nominaux, rattrapage H4, charge élevée H6 et H9). E03 ne dépend pas du nombre de workers.

### D47 : Échecs aléatoires du tiers en phase 2

- **Options.**
  1. Non en phase 2.
  2. « Réponse perdue » dans une variante d'E06.
  3. Faibles partout.
- **Choix.** Option 1. La phase 2 garde des pannes isolées (A8), avec seulement la latence et le seau. Les échecs aléatoires sont décidés pour E08, en phase 3.

### D48 : Charge et pannes en phase 2

- **Options.**
  1. Charge 60 s, panne à 20 s.
  2. 30 s, panne à 10 s.
  3. 60 s, pannes plus longues.
- **Choix.** Option 1 : charge de 60 s, panne à 20 s, d'une durée de 10 s (E02, E05) ou 5 s (E04, Redis), redémarrage après 3 s (E03, E06). Valeurs provisoires, à figer au point de décision 2.

### D49 : Attente de résorption en phase 2

- **Options.**
  1. Plafond 180 s.
  2. Plafond 600 s.
  3. Résorption complète.
- **Choix.** `SETTLE_TIMEOUT_S=180`. Les messages encore en attente au-delà sont **non livrés à la fin**, pas perdus : ils sont toujours `pending` ou en file. Le rapport de campagne le rappelle.

### D50 : Réduction d'E07

- **Options.**
  1. 1 répétition à 125 %.
  2. B (1 worker) à 50 % seulement.
  3. Les deux réductions.
  4. Ne pas réduire.
- **Choix.** Option 1 : 3 répétitions au débit 50 %, 1 seule au débit 125 %. 32 runs au lieu de 48.

### D51 : Découpage de la phase 2

- **Options.**
  1. Trois sessions.
  2. Une seule session.
  3. Une session par expérience.
- **Choix.** Trois sessions (`SESSION=1|2|3 ./infra/phase2.sh`) :
  1. E01 et E02 (45 runs) ;
  2. E03 à E06 (13 runs) ;
  3. E07 (32 runs).
  
  On regarde les résultats entre deux sessions.

### D52 : Débit d'E04

- **Contexte.** I32 jouait E02 à E06 au débit nominal (2,5 req/s, tiers lent). À ce débit, il n'y a en moyenne qu'environ un job dans Redis : E04 risquait de ne pas tester H2 (C05).
- **Options.**
  1. Garder 2,5 req/s et constater.
  2. Jouer E04 à 24 req/s (débit d'E07 à 50 %).
- **Choix.** Option 2 : environ 5 jobs en cours en permanence, donc des pertes mesurables sans AOF si H2 est juste.
- **Conséquences.**
  - E04 s'écarte de « charge nominale » ; son scénario le précise (`TACTIQUES_RESILIENCE.md`).
  - 24 req/s est exactement la limite du seau du tiers lent (D43) : quelques 429 sont possibles. Ils sont retentés comme les 503 et apparaissent dans la colonne « Refus 429 ».

## Après la session 2 de la phase 2

### D53 : Attente de résorption pour E04

- **Contexte.** En E04, D n'avait rien perdu : ses « perdus » étaient des jobs en backoff après une cascade de 429 au redémarrage de Redis (C08). Les 10 tentatives cumulent jusqu'à environ 511 s de backoff, au-delà du plafond de 180 s de D49.
- **Options.**
  1. 600 s pour E04 seulement.
  2. Garder 180 s, et séparer dans le rapport les jobs encore en file des messages absents de Redis.
  3. Les deux.
- **Choix.** Option 1 : `SETTLE_TIMEOUT_S=600` pour E04. On distingue ainsi une perte réelle (H2) d'un retard. Les autres expériences gardent D49.
- **Conséquence.** E04 est rejoué sur le banc corrigé (I33), dans la session `2b`.

### D54 : Variante d'E06 « réponse perdue »

- **Contexte.** Un crash du relay ne produit aucun doublon, même avec une rétention nulle et sans idempotence (C09). E06 tel que prévu par D45 ne sollicite donc jamais l'idempotence. La vraie source de doublons est la réponse perdue du tiers (D30, I26) : le courriel est parti, mais le worker ne le sait pas et réessaie.
- **Options.**
  - Ajouter une variante « réponse perdue » (révise D47 pour cette seule variante), ou garder E06 tel quel et reformuler H3.
  - Probabilité : 2 %, 5 % ou 10 %.
  - Configs : D seule (idempotence on/off), ou B, C et D.
- **Choix.** Variante ajoutée, `MOCK_ACCEPT_LOST_P=0.05` (environ 7 réponses perdues sur 150 messages), D seule, idempotence on et off, sans crash (`E06_FAULT=lost`). Les autres échecs aléatoires restent à 0 (D47).
- **Attendu, à vérifier.** Des doublons **aussi avec idempotence** : `processed_messages` n'est écrit qu'après un envoi réussi, donc une réponse perdue laisse le message non marqué. On mesure la limite réelle du « au moins une fois ». Test manuel (20 s) : 2 réponses perdues, 2 doublons avec idempotence.

## Gel du protocole : périmètre et répétitions

Contexte : on fige `POC_CANVAS.md` avec le banc actuel ; l'idempotence (variantes `jobId`, rejeu manuel, clé côté tiers) et E08 partent sur une branche suivante.

### D55 : E08 hors de la campagne officielle

- **Options.** Hors campagne, sur la branche suivante ; ou définie maintenant (phase 3 avant le gel).
- **Choix.** Hors campagne. La campagne officielle couvre E01 à E07. E08 et H9 sont reportées ; le récit de motivation reste le fil conducteur.

### D56 : Graine du mock variable par répétition

- **Contexte.** Graine fixe et backoff sans jitter : les répétitions sont quasi identiques (C08, 131,4 s au dixième près), et la variance est sous-estimée.
- **Options.** `MOCK_SEED` = numéro de répétition ; ou graine fixe, déclarée comme limite.
- **Choix.** `MOCK_SEED` = numéro de répétition, à partir de la session 3 et pour la campagne officielle. Les runs restent reproductibles.

### D57 : Trois répétitions officielles

- **Options.** 3 partout ; 5 partout ; 3, et 5 pour E04.
- **Choix.** 3 partout. Limite à déclarer : le signal de H2 repose sur peu de jobs par run.

### D58 : Session 3 complète, graine variable

- **Contexte.** La phase 1 mesurait la capacité sans limite de débit ; E07 tourne à la limite du seau (50 %) et au-delà (125 %), d'où un risque de cascade de 429 comme en E04.
- **Options.** Complète (32 runs) ; ou courte (16 runs, une répétition).
- **Choix.** Complète, avec la graine variable (D56) : on mesure aussi la vraie variance qui servira aux marges.

### D59 : Attente de 600 s pour E07

- **Contexte.** À 125 % (60 et 560 req/s), le seau du tiers (24 et 224/s) laisse un gros retard à la fin de la charge, plus une traîne de 429.
- **Options.** 600 s, comme E04 (D53) ; ou 180 s (D49).
- **Choix.** `SETTLE_TIMEOUT_S=600` pour E07, dès la session 3. On mesure la résorption réelle après le pic, sans confondre un retard avec une perte.

### D60 : Charge et pannes officielles

- **Options.** Reprendre D48 tel quel ; ou une charge de 120 s.
- **Choix.** D48 tel quel : charge de 60 s, panne à 20 s, d'une durée de 10 s (E02, E05) ou 5 s (E04), redémarrage après 3 s (E03, E06). Attente de 180 s (D49), sauf E04 et E07 : 600 s (D53, D59). Limite : environ 150 messages par run au débit nominal, donc un p95 fragile.

### D61 : Variantes d'E06 officielles

- **Options.** Crash avec rétention normale plus réponse perdue (4 variantes) ; les 6 variantes ; réponse perdue seule.
- **Choix.** 4 variantes : crash du relay (`BULL_KEEP_JOBS=1000`) et réponse perdue à 5 % (D54), chacune avec idempotence on et off. La rétention nulle est abandonnée : elle ne change rien (C09).

### D62 : E04 officiel tel quel

- **Options.** Tel quel, avec un signal faible déclaré ; ou renforcé maintenant (jobs en attente au moment du kill).
- **Choix.** Tel quel : 24 req/s, Redis tué 5 s, sans persistance puis avec AOF. Le canvas et l'ADR déclarent que le signal de H2 repose sur environ un job en attente par run. Un E04 renforcé part sur la branche suivante.

### D63 : Règle des marges (hypothèses comparatives)

- **Contexte.** Règle fixée **avant** de voir la variance de la session 3, pour ne pas choisir les marges en connaissant les écarts.
- **Options.** Séparation des étendues plus un écart d'au moins 10 % ; séparation seule ; écart relatif seul.
- **Choix.** « X fait mieux que Y » si (1) les étendues des 3 répétitions ne se chevauchent pas (le pire de X bat le meilleur de Y) **et** (2) l'écart entre les moyennes vaut au moins 10 %. Sinon : « pas de différence ». S'applique à H4, H6 et H7.

### D64 : Seuils absolus fixés par le contexte métier

- **Options.** Seuils métier tirés du scénario ; comparatif seulement ; mixte.
- **Choix.** Les seuils « à calibrer » deviennent des seuils **métier**, déduits du scénario (`SCENARIO_MOTIVATION.md`, A1, A4) et non des mesures. Ce sont des choix du responsable du projet, justifiés et assumés comme tels. Valeurs : décision suivante.

### D65 : Indicateur de latence du verdict

- **Contexte.** Avec environ 150 messages par run, le p95 est le 8ᵉ message le plus lent et saute d'un palier de backoff à l'autre (artefact d'E02).
- **Options.** p95 sur les 3 répétitions réunies ; p50 et délai moyen ; comptage par paliers de délai.
- **Choix.** p50 et p95 calculés sur les messages **des 3 répétitions réunies** (environ 450 par scénario) ; le délai moyen est rapporté en plus.

### D66 : Indicateurs du coût (H7)

- **Options.** Mémoire et WAL, avec le CPU rapporté ; les trois, à la majorité ; chacun séparément.
- **Choix.** Verdict sur la **mémoire applicative maximale** (Redis compris) et le **WAL par message**. Le CPU est rapporté sans verdict : il varie de 10 à 20 % entre répétitions et l'échantillonnage est lent (C04).

### D67 : Valeurs des seuils métier

Choix du responsable du projet, tirés du scénario (D64), pas des mesures :

| Mesure | Seuil | Justification |
|---|---|---|
| Latence E01 | p95 ≤ 5 s (3 répétitions réunies) | Le client vient de payer : le courriel doit arriver pendant qu'il est encore sur la page de confirmation. Calibrage : toutes les configs sous 1,5 s |
| Rattrapage E02, E05 | ≤ 60 s après `fault_end` | Dans la minute qui suit l'incident, les clients touchés ont leur courriel. Calibrage : 8 à 10 s (E02), moins de 1 s (E05) |
| Doublons | 0 sans réponse perdue ; au plus 1 par réponse perdue | Borne du « au moins une fois », liée au mécanisme plutôt qu'à un pourcentage (A4) |
| Mémoire (H7) | surcoût de D sur B ≤ 10 % d'un VPS de 2 Go (≈ 200 Mio) | Petit VPS courant pour une plateforme solo ; précise A1. Calibrage : surcoût d'environ 70 Mio |

Options écartées : latence 30 s ou 1 s ; rattrapage 2 × la panne ou 5 min ; doublons ≤ 1 % ou ≤ 5 % ; VPS de 1 Go, ou pas de budget absolu.

### D68 : H3 reformulée, limite du « au moins une fois »

- **Options.** Limite du « au moins une fois » ; deux volets (avec un volet rejeu non testé) ; constat descriptif plutôt qu'hypothèse.
- **Choix.** H3 : en D, un crash du relay ne produit pas de doublon ; les doublons viennent des réponses perdues, au plus un par réponse perdue, et l'idempotence ne les réduit pas. Déclarée « reformulée après le calibrage » (C09, C11) : dans l'ADR, c'est un constat confirmé, pas une prédiction.

### D69 : H6 en deux volets

- **Options.** Les deux variantes de B ; B×10 seulement ; B tel que conçu seulement.
- **Choix.** H6a : D tient un débit plus élevé que B tel que conçu. H6b : à parallélisme égal, D ne fait pas mieux que B×10. Verdict selon D63, aux deux niveaux de latence. Reformulée après le calibrage (C06, C07).

### D70 : Grille de complexité comptable

- **Options.** Critères comptables sans pondération ; score pondéré ; échelle qualitative.
- **Choix.** Six critères comptés pour B et D (`HYPOTHESES_ASSUMPTIONS.md`, section 5) ; H8 confirmée si D dépasse B sur au moins 4 critères sur 6. Pas de poids : ils seraient arbitraires.

### D71 : Disjoncteur et contraintes de schéma hors POC

- **Options.** Les deux hors POC ; contraintes de schéma maintenant ; les deux maintenant.
- **Choix.** Les deux hors POC. L'ADR les cite comme améliorations, avec le jitter du backoff, la clé d'idempotence côté tiers et le limiteur côté émetteur. Aucun code ne change avant la campagne.

### D72 : Cohérence entre H1 et H2

- **Contexte.** H1 (« B et D ne perdent rien, quelle que soit la panne ») contredisait H2, qui prédit des pertes de D en E04 sans persistance ; le calibrage en a vu une.
- **Options.** H1 exclut E04 sans AOF ; H1 inclut la condition AOF ; H1 gardée telle quelle.
- **Choix.** H1 exclut D en E04 sans persistance, qui relève de H2. L'ADR rappelle que l'invariant de D dépend de la persistance de Redis.

### D73 : Garde-fou contre la veille du Mac

- **Contexte.** Pendant la session 3, le Mac (sur batterie) s'est mis en veille plusieurs fois (C12) : la VM Docker est suspendue, l'horloge continue, et les runs sont faussés sans trace visible.
- **Options.** Prévention et détection ; `caffeinate` seulement ; détection seulement.
- **Choix.** Les deux :
  1. `phase1-capacity.sh` et `phase2.sh` se relancent d'eux-mêmes sous `caffeinate -dimsu` ;
  2. `run.sh` marque un run **INVALIDE** si deux relevés du retard sont séparés de plus de `MAX_SAMPLE_GAP_S` (défaut 5 s), dans `summary.txt`, `context.json` (`validity`) et le rapport de campagne. Un run invalide est à refaire.
- **Seuil.** 5 s plutôt que les 10 s prévus d'abord (options : 3, 5 ou 10 s). Sur 157 runs sains, le plus grand trou est de 2,0 s ; les veilles de la session 3 donnent des trous de 6,0 à 564 s. À 10 s, la veille de 7 s du run 2 passait inaperçue.
- **Limite.** `caffeinate` n'empêche pas la veille capot fermé : lancer les sessions sur secteur, capot ouvert.

### D74 : Critère de H5 (latence nominale)

- **Options.** Surcoût de p50 sur C entre 0,5 et 2 fois le polling ; simple seuil métier ; surcoût ≤ polling + latence du tiers.
- **Choix.** H5 confirmée si le surcoût de p50 de B et de D par rapport à C est compris entre 250 et 1 000 ms, aux deux niveaux de latence. C sert de référence sans polling.

### D75 : Trois répétitions aussi pour E07 à 125 %

- **Options.** 3 répétitions partout ; 1 répétition à 125 % (comme D50 en calibrage).
- **Choix.** 3 répétitions partout, pour que la règle D63 s'applique aussi à 125 %. Campagne officielle : 132 runs, environ 6 h.

### D77 : Observabilité (révise D21)

- **Contexte.** D21 mesurait tout de l'extérieur, sans code applicatif. On ajoute l'observabilité avant la campagne officielle, puisqu'elle change le code mesuré.
- **Options.**
  - Objectif : tactique d'architecture, mesure plus fine, visualisation.
  - Outils : `prom-client` + Prometheus + Grafana ; `prom-client` seul ; journaux structurés.
  - Pendant les runs officiels : active partout ; désactivée ; active avec Prometheus qui collecte.
  - Canvas : figé après l'observabilité ; ou figé avant.
- **Choix.**
  - **Tactique d'architecture et visualisation** : ce qu'un développeur seul surveillerait en production (retard de l'outbox, lignes `published` orphelines, `failed`, file BullMQ, refus du tiers), et des tableaux de bord. Les verdicts restent calculés par le banc.
  - **`prom-client` + Prometheus + Grafana**, en trois étapes : `/metrics` dans chaque processus ; Prometheus et Grafana dans Compose (profil à part) ; intégration au banc.
  - **Active et identique dans toutes les configs pendant la campagne** : `/metrics` existe partout, son coût est inclus ; Prometheus et Grafana sont arrêtés pendant les runs (comme Adminer).
  - **Canvas figé après** l'observabilité.

### D78 : A sans métrique d'envoi

- **Contexte.** A perd son courriel « sans trace » par conception ; le client d'envoi est commun aux 4 configs.
- **Options.** Instrumenter les envois là où B, C et D les gèrent (workers) ; ou instrumenter le client commun (A gagne un compteur de ses échecs).
- **Choix.** Les envois sont instrumentés dans les workers seulement (`sendMailObserved`). A n'expose que les métriques génériques (Node, webhooks) : sa faiblesse reste intacte. C expose `poc_queue_add_failures_total`, qui double le message de journal déjà existant.

### D79 : Coût de `/metrics` accepté

- **Contexte.** Mesuré en E01, tiers lent, contre la session 1 (C13) : environ 6 à 7 Mio par processus Node, +9 à +18 % de mémoire selon la config, +1 à 4 points de CPU, latence inchangée.
- **Options.** Garder tel quel ; retirer les métriques Node par défaut ; les rendre optionnelles (`METRICS_NODE`).
- **Choix.** Garder tel quel : c'est le coût réel d'une observabilité standard, inclus dans chaque config (D77). Déclaré dans le canvas ; les mémoires du calibrage ne sont plus directement comparables à celles de la campagne.

### D80 : Observabilité rapportée sans verdict

- **Options.** Tableau descriptif des signaux par config, grille inchangée ; 7ᵉ critère dans la grille H8 ; nouvelle hypothèse (« D détecte sa propre perte »).
- **Choix.** Tableau descriptif dans le canvas (§ 8 bis), repris dans l'ADR. La grille H8 (D70) et son seuil ne changent pas.

### D81 : Application des critères figés (précisions, sans changer le canvas)

- **Contexte.** En écrivant le script d'analyse officiel, quatre points du canvas demandaient une interprétation. Tranchés après la session 1 officielle ; aucun ne change un verdict déjà calculable à ce moment (H4 : écart de 22 % rapporté à B, 29 % rapporté à D, au-dessus de 10 % dans les deux cas ; H5 n'utilise pas D63).
- **Choix.**
  1. **D63** : l'écart de 10 % est rapporté à la moyenne de la **référence** Y (« X fait mieux que Y »). Option écartée : rapporter à la plus grande moyenne.
  2. **Mémoire (H7)** : Redis est compté **pour C et D seulement**, qui l'utilisent. Option écartée : le compter partout (B paierait un composant qu'il n'a pas).
  3. **Agrégation de H6 et H7** : H6a confirmée seulement si D fait mieux que B dans les 4 combinaisons ; H6b confirmée si D ne fait mieux que B×10 dans aucune ; H7 réfutée dès qu'une combinaison montre D pas plus coûteux que B ni en mémoire ni en WAL. Options écartées : majorité des combinaisons ; verdict par combinaison seulement.
  4. **H2** : jugée sur l'ensemble des répétitions (réfutée si un run AOF perd, ou si aucune perte n'apparaît sur l'ensemble des runs sans persistance qui avaient des jobs au kill). Option écartée : run par run.

### D82 : Critères de jugement de la grille H8

- **Critère 3 (modes de panne propres).** Options : compter les pannes d'un composant que la config ajoute (B 0, C 1, D 3) ; ou seulement celles qui causent une perte (B 0, C 1, D 1). **Choix** : la première.
- **Critère 6 (réglages d'exploitation).** Options : B 2, C 3, D 4 (dont « rejouer les failed ») ; ou sans cette action commune (B 1, C 2, D 3). **Choix** : la première.
- Décompte complet : `docs/GRILLE_COMPLEXITE.md`. H8 confirmée (6 sur 6) ; le verdict ne dépend pas de ces deux choix.

### D83 : Recommandation de l'ADR

- **Options.** B par défaut et D sous conditions ; B seule ; D. Format : MADR (options comparées) ou Nygard (court). Améliorations : dans l'ADR comme conséquences, ou en travaux futurs seulement.
- **Choix.** **B par défaut**, avec un petit nombre de workers réglé sur le débit visé ; **D seulement sous conditions observables** (mémoire des workers B au-delà du budget à haut débit, lignes `failed` sous saturation malgré un limiteur, besoin de fonctions de file), avec Redis persistant et une alerte sur les orphelines. Format MADR. Les améliorations (limiteur côté émetteur, jitter, alertes, rejeu des `failed`, disjoncteur, clé d'idempotence côté tiers) figurent dans l'ADR comme conséquences, marquées non mesurées. Voir `docs/ADR.md`.

### D84 : Ligne de commande `./poc`

- **Contexte.** Le pilotage du banc est éparpillé entre `infra/*.sh`, `infra/*.mjs`, `docker compose` et des appels `curl` au mock.
- **Options.** Portée de la première version : pilotage, tiers et trafic ; tout d'un coup ; relais des scripts seulement. Noms des configurations : A, B, Bx10, C, D ; noms techniques (`DELIVERY_MODE`) ; les deux. Charge libre (`load`) : oui, rangée à part ; non.
- **Choix.** Pilotage, tiers et trafic d'abord (`up`, `down`, `status`, `check`, `logs`, `reset`, `tiers`, `chaos`, `fault`, `pay`, `reconcile`, `load`) ; noms A, B, Bx10, C, D, traduits par la CLI ; `load` gardé, résultats dans `results/dry-run/`, jamais cités. Les relais (`run`, `campaign`, `analyse`, `figures`, `prove`) viendront dans une deuxième étape.
- **Deuxième étape (faite).** Relais `run` (paramètres du protocole figé par expérience, `--dry-run` pour afficher la commande `infra/run.sh`), `campaign`, `analyse`, `figures`, `prove`. Vérifié : les commandes de `run --dry-run` reprennent exactement les paramètres de `campaign.sh` ; `analyse` et `figures` régénèrent à l'identique les fichiers versionnés.
- **Principe.** La CLI pilote Docker Compose, le mock et les scripts existants ; elle ne réimplémente aucune mesure. Les mesures officielles restent `infra/run.sh`, `infra/campaign.sh` et `infra/official-analysis.mjs`.

### D76 : Gel du protocole

`docs/POC_CANVAS.md` est écrit le 2026-12-04. Il est figé (commit) le 2026-12-04, **après l'observabilité** (D77 à D80) et avant le premier run officiel, avec le lanceur `infra/campaign.sh` (I38) ; les suppositions A1 à A9 sont validées à ce moment. Il n'est plus modifié pendant la campagne ; un écart découvert en cours de route devient un constat et est discuté dans l'ADR.

---

## Choix d'implémentation

| ID | Choix | Raison | Où |
|---|---|---|---|
| I01 | `DeliveryStrategy` avec `inTransaction`, `afterCommit`, et `start`/`stop` facultatifs | « Seul le mécanisme de livraison change » : une config correspond à une stratégie | `src/domain/payment.ts`, `src/delivery/` |
| I02 | HTTP avec `node:http`, sans framework | Pas de framework prévu dans `CLAUDE.md` | `src/http.ts` |
| I03 | Port du mock-mail lu dans `MAIL_URL` | Une seule source pour l'URL et le port | `src/config.ts` |
| I04 | UUID normalisés en minuscules (mock et API) | PostgreSQL renvoie des minuscules, `uuidgen` (macOS) des majuscules : sans ça, la réconciliation échoue | `src/mock-mail/server.ts`, `src/domain/payment.ts` |
| I05 | Codes de l'API : 200, 400 (body invalide), 409 (`paymentId` déjà vu), 404 | Comportement explicite pour un webhook rejoué | `src/api/server.ts` |
| I06 | `outbox.attempts` compte les **échecs** | Suit « `sent` ou `attempts + 1` » de `CLAUDE.md` | `src/worker/` |
| I07 | Le corps des requêtes est lu en JSON quel que soit le content-type | `curl -d` envoie du form-urlencoded par défaut | `src/http.ts` |
| I08 | Le mock journalise en mémoire | Simple ; ne pas redémarrer le mock pendant un run | `src/mock-mail/server.ts` |
| I09 | La connexion Redis du producteur s'ouvre **au démarrage** ; l'API en C refuse de démarrer sans Redis | Avec `enableOfflineQueue: false`, une connexion pas encore prête fait échouer l'initialisation de BullMQ **et tous les `add()` suivants** (bug trouvé à l'étape 5) | `src/queue.ts` |
| I10 | `openMailQueue()` renvoie un handle qui ferme la file **et** la connexion | BullMQ ne ferme pas une connexion fournie, et le processus ne s'arrêtait jamais (bug trouvé à l'étape 6) | `src/queue.ts` |
| I11 | Connexion du worker BullMQ avec `maxRetriesPerRequest: null` | Exigé par BullMQ pour ses commandes bloquantes | `src/queue.ts` |
| I12 | `ROLE=outbox-worker` refuse de démarrer hors mode B, `ROLE=relay` hors mode D | Évite que deux processus se disputent les lignes `pending` | `src/worker/`, `src/relay/` |
| I13 | Injection de panne `FAULT_RELAY_CRASH_AFTER_ADD=1`, hors `config.ts` | Crash au moment exact voulu pour E06. Sert uniquement aux tests | `src/relay/relay.ts` |
| I14 | Ports hôtes configurables (`POSTGRES_PORT`, `REDIS_PORT`) | Sur le poste de dev, 5432 est déjà pris | `docker-compose.yml`, `.env` |
| I15 | PostgreSQL 16, Redis 7 (images alpine) | Redis 7 vient de la cible, PostgreSQL 16 est un choix par défaut | `docker-compose.yml` |
| I16 | Node en PID 1 dans les conteneurs (sans `npx`), pas de redémarrage automatique | SIGTERM arrive au processus ; un crash reste visible | `Dockerfile`, `docker-compose.yml` |
| I17 | `GET /health` sur l'API et le mock | Healthchecks Compose | `src/api/`, `src/mock-mail/` |
| I18 | Adminer dans un profil `tools`, désactivé par défaut | Visualisation sans fausser les mesures | `docker-compose.yml` |
| I19 | k6 **dans un conteneur** (`grafana/k6:1.0.0`, profil `load`), sur le réseau Compose | Rien à installer sur l'hôte. Il tourne dans la VM, pèse pareil pour toutes les configs, et sa consommation n'est pas échantillonnée (conteneur ponctuel) | `docker-compose.yml`, `load/webhook.js` |
| I20 | Charge à débit constant (`constant-arrival-rate`), `VUS` = `RATE` par défaut | k6 garde le débit même si l'API ralentit | `load/webhook.js` |
| I21 | Pannes E03 et E06 **armées par SIGUSR2** pendant le run (ou par variable au démarrage) ; le processus s'arrête net avec le code 137 | Choisir le moment exact de la panne sans redémarrer le conteneur | `src/fault.ts` |
| I22 | Le `.env` ne fournit que des valeurs **par défaut** aux scripts ; le shell l'emporte | Bug trouvé au premier run : `DELIVERY_MODE` et tous les paramètres de run étaient écrasés par le `.env` | `infra/lib.sh` |
| I23 | `pg_stat_reset()` au début de chaque run, plus des instantanés PostgreSQL avant et après (WAL, commits, tuples, tailles) | Les écarts mesurés ne contiennent que le run | `infra/run.sh` |
| I24 | Paramètres `MOCK_*` **tous à 0 par défaut** (mock instantané, sans limite ni échec) ; modifiables à chaud par `POST /admin/behavior` ; `POST /admin/reset` restaure les valeurs de départ, la graine et le seau | Les scripts de preuve restent valables ; E08 peut dégrader le tiers en cours de run ; deux runs successifs voient la même séquence aléatoire | `src/mock-mail/behavior.ts`, `src/mock-mail/server.ts` |
| I25 | Ordre de traitement d'un envoi : panne (503 immédiat), seau à jetons (429 immédiat), latence, 503 isolé, réception, réponse perdue | Un vrai fournisseur refuse vite ce qu'il ne peut pas traiter ; un 503 isolé ou une réponse perdue coûte la latence entière | `src/mock-mail/server.ts` |
| I26 | « Réponse perdue » : la réception est journalisée, puis la connexion est coupée sans réponse (`res.destroy()`) ; l'appelant voit une erreur réseau | Reproduit le cas réel « le fournisseur a envoyé, mais on ne le sait pas », source des doublons | `src/mock-mail/server.ts` |
| I27 | Les tirages aléatoires (latence, échecs) sont faits à l'arrivée de la requête, avec mulberry32 ; latence log-normale par Box-Muller, σ = ln(p99/p50) / 2,326 | Reproductible avec la graine. Limite : sous concurrence, l'ordre d'arrivée varie, donc l'attribution des tirages aux messages aussi ; la distribution, elle, est identique | `src/mock-mail/behavior.ts` |
| I28 | Suivi du retard dans `backlog.jsonl`, par une boucle séparée de `docker stats` (`BACKLOG_INTERVAL_S`, défaut 1 s) : lignes outbox par statut, jobs BullMQ par état (C, D), compteurs du mock par `GET /admin/stats` (paiements distincts reçus, sans le journal) ; une source injoignable donne `null`. Retard = `pending` + `published` (B, D) ou jobs dans la file (C) | `docker stats` met environ 3,3 s par relevé (C04), trop lent pour voir la pente du retard sur un palier de 60 s (D34, D36). Coût : trois `exec` par seconde dans la VM Docker, à garder en tête dans la lecture du CPU | `infra/run.sh`, `src/mock-mail/server.ts` |
| I29 | Phase 1 : paliers sous l'étiquette `EXPERIMENT=CAP`. Montée ×2 depuis `START_RATE=4` ; arrêt au premier palier dont le ratio livré / envoyé passe sous `STOP_RATIO=0.9` ; affinage à 1,25, 1,5 et 1,75 fois le dernier palier passé. **`STOP_RATIO` est une heuristique d'arrêt, provisoire, pas le critère de capacité** | Si le ratio est ≥ 0,9 au palier L et < 0,9 au palier 2L, la capacité est entre environ 0,9 L et 1,8 L : l'affinage couvre cet intervalle. Les indicateurs sont calculés sur la seconde moitié de la fenêtre de charge pour exclure la montée | `infra/phase1-capacity.sh`, `infra/capacity-report.mjs` |
| I30 | B×N : `OUTBOX_WORKERS=N` dans `run.sh` (`--scale outbox-worker=N`, mode `outbox` seulement, suffixe `xN` dans le nom du run) ; dans les rapports, le CPU et la mémoire d'un service sont la **somme de ses répliques** à chaque instant. Correctif : le tableau des options `--scale` est développé par `${SCALE[@]+"${SCALE[@]}"}`, car le bash de macOS (3.2) refuse un tableau vide sous `set -u` (les runs C et D échouaient au démarrage) | Comparer le coût réel de B×10 avec D (H7) ; avant, les répliques étaient moyennées ou listées à part | `infra/run.sh`, `infra/campaign-report.mjs`, `infra/phase1-capacity.sh` |
| I31 | Règle d'arrêt de la montée en phase 1 = **le verdict D40 lui-même** (palier non tenu), au lieu du seuil séparé `STOP_RATIO=0.9` de I29 | Avec le tiers rapide, C à 512 req/s avait un ratio de 0,906 : non tenu, mais au-dessus de 0,9. La montée a continué et l'affinage est tombé au-dessus de la capacité ; C a dû être rejoué | `infra/phase1-capacity.sh`, `infra/capacity-report.mjs --held` |
| I33 | Chaque run repart d'un **volume Redis vide** (`docker compose rm -sf redis` puis `docker volume rm` du volume `redisdata`, avant le démarrage) ; les boucles d'échantillonnage en arrière-plan lèvent `set -e` (`set +e` dans le sous-shell) ; E06 prend `E06_FAULT=crash\|lost` (D54) | En E04, Redis rechargeait au redémarrage le `dump.rdb` d'un run précédent (1 004 clés étrangères). Le sous-shell du suivi du retard héritait de `set -e` et mourait au kill de Redis : plus aucun relevé après la panne | `infra/run.sh`, `infra/phase2.sh`, `infra/campaign-report.mjs` |
| I34 | Validité d'un run (D73) : plus grand trou entre deux relevés de `backlog.jsonl`, de `load_start` à la fin. Une source injoignable (PostgreSQL en pause, Redis coupé) donne `null` sans trou ; seul l'arrêt du banc lui-même (veille, VM suspendue) crée un trou. Testé : processus du banc figés 12 s (`pkill -STOP`), run marqué INVALIDE (trou de 12,4 s) | Sur 157 runs sains, le plus grand trou est de 2,0 s ; les 4 runs de la session 3 touchés par une veille ont des trous de 6 à 564 s | `infra/run.sh`, `infra/campaign-report.mjs`, `infra/phase*.sh` |
| I35 | Métriques (D77) : `src/metrics.ts` (registre, `/metrics`, compteurs et histogrammes créés **à la première utilisation** pour que chaque processus n'expose que les siens) et `src/metrics-sources.ts` (jauges lues dans PostgreSQL et Redis **au moment de la collecte** : sans Prometheus, elles ne coûtent rien). API et mock : `/metrics` sur leur port ; workers et relay : serveur dédié sur `METRICS_PORT` (défaut 9464). Étiquette `role` sur toutes les séries. Lignes orphelines de D : au plus les 1000 plus anciennes `published`, `EXISTS` de leur clé de job (connexion Redis dédiée), puis relecture du statut. `MailError` porte la nature de l'échec (`http`, `timeout`, `network`) | Comparer ce que chaque config permet de voir ; ne pas payer de requêtes quand personne ne collecte. Testé : D, 12 jobs publiés, Redis tué sans persistance → `poc_outbox_published_without_job` = 12 | `src/metrics*.ts`, workers, relay, API, mock |
| I36 | Prometheus `v3.1.0` et Grafana `11.5.2` dans Compose, profil `observability` (ports hôtes 9090 et 3001, réglables par `PROMETHEUS_PORT` et `GRAFANA_PORT`). Collecte toutes les 5 s ; cibles découvertes par le DNS de Compose (`dns_sd_configs`), donc les 10 répliques de B×10 aussi. Grafana : accès anonyme en lecture, source de données et **un seul tableau de bord commun** provisionnés depuis `infra/observability/` (« POC Outbox : livraison du courriel », 21 panneaux : alertes de l'exploitant, flux, latences, ressources, vue du tiers). Rétention Prometheus 2 jours | Un tableau commun plutôt qu'un par config : un panneau vide (« pas dans cette config ») montre directement ce qu'une config ne permet pas de voir, A en tête (D78). Testé avec D : 4 cibles `up`, requêtes des panneaux non vides, tableau chargé | `docker-compose.yml`, `infra/observability/` |
| I37 | `run.sh` arrête Prometheus, Grafana et Adminer au début du run, sauf `KEEP_OBSERVABILITY=1` (démonstration), et les exclut toujours de `stats.jsonl` (comme k6) ; la valeur est notée dans `context.json` | Les outils hors mesures ne doivent ni peser sur la VM pendant un run officiel, ni apparaître dans les ressources. Testé dans les deux cas : 6 conteneurs échantillonnés (api, workers, mock, PostgreSQL, Redis) | `infra/run.sh` |
| I38 | Lanceur de la campagne officielle `infra/campaign.sh` (`SESSION=1..4`, `DRY_RUN=1`) : 132 runs du canvas, groupés par répétition ; refuse de démarrer si le canvas n'est pas commité ou si le dépôt a des modifications suivies ; refait un run invalide (D73) deux fois au plus ; `campaign.json` note le commit des runs et celui du canvas ; résultats dans `results/official_s<N>_<date>/` | Tous les runs officiels sur un même commit, protocole figé ; pas de run invalide dans l'analyse | `infra/campaign.sh` |
| I39 | Analyse officielle `infra/official-analysis.mjs <runs.txt>...` : verdict de chaque hypothèse selon le canvas et D81 (règle D63, seuils D67, p50/p95 sur les 3 répétitions réunies, débit livré sur la seconde moitié de la charge, jobs dans Redis au kill d'après le dernier relevé avant la panne, mémoire = maximum dans le temps de la somme des conteneurs) ; « en attente » si les données manquent ; signale les runs invalides et les runs non rattrapés d'E02, E03, E05, E06. H8 (grille) est comptée à part | Les verdicts sortent d'un calcul écrit avant de voir les résultats des sessions 2 à 4 | `infra/official-analysis.mjs` |
| I40 | Figures de l'ADR `infra/adr-figures.mjs <runs.txt>...` → `docs/img/*.svg` (versionnés) ; la lecture des runs est commune à l'analyse et aux figures (`infra/official-lib.mjs`), vérifiée : sortie de l'analyse identique avant et après l'extraction. SVG à fond blanc et couleurs fixes, D en bleu partout | Un chiffre d'une figure est calculé exactement comme le verdict ; lisible sur GitHub (thème sombre) et à l'export PDF | `infra/adr-figures.mjs`, `infra/official-lib.mjs`, `docs/img/` |
| I41 | CLI `./poc` : lanceur shell vers `infra/cli/poc.mjs` (Node 24, `node:util parseArgs`, sans dépendance) et `infra/cli/stack.mjs` (lecture du `.env` sans écraser le shell, `docker compose` avec tous les profils pour atteindre n'importe quel service, conteneurs du projet par leurs étiquettes Compose, config active déduite de `DELIVERY_MODE` de l'API et du nombre de workers B). `up` arrête les services applicatifs de la config précédente, puis démarre la nouvelle avec son profil (et `--scale` pour Bx10) ; `check` envoie trois paiements et attend leur réception par le mock | Une seule entrée pour piloter le banc, sans dupliquer les scripts de mesure. Testé : `up D --obs`, `check`, `tiers`, `pay`, `chaos`, `reconcile`, `reset`, `fault kill/start redis`, `up Bx10`, `status`, `load`, `down` | `poc`, `infra/cli/` |
| I32 | Script de phase 2 : E02 à E06 joués au **débit nominal d'E01 avec le tiers lent** (2,5 req/s), puisque leurs scénarios d'attributs de qualité précisent « charge nominale » ; le rapport de campagne affiche le niveau de latence, la répétition, la rétention (E06) et les refus 429 | Lecture directe de `TACTIQUES_RESILIENCE.md` ; à remettre en cause pour E04 si la file reste vide au moment du kill (C05) | `infra/phase2.sh`, `infra/campaign-report.mjs` |

## Constats

### C01 : Un crash du relay seul ne produit pas de doublon (E06)

Le relay garde les lignes verrouillées jusqu'à son COMMIT. Si le worker a déjà envoyé un job, son `UPDATE … 'sent'` **attend ce verrou**. Au crash du relay, le ROLLBACK libère le verrou, puis l'UPDATE du worker passe. La ligne est donc `sent` avant que le relay redémarre, et il ne la republie pas.

Observé dans `infra/check-step6.sh` : 6 `add()`, crash, puis 6 lignes `sent`, sans aucun doublon.

**Conséquence pour E06.** Un doublon n'apparaît que si une ligne repasse `pending` alors que son job a **déjà quitté Redis** (rétention, D14). C'est ce cas que l'idempotence (D15) couvre : sans elle, N doublons ; avec elle, 0. Il faut choisir comment jouer E06 : soit le crash seul, soit le crash avec une rétention courte.

### C02 : Deux workers B sans doublon

Deux workers B en parallèle ne produisent aucun doublon. Le test ne prouve pas le rôle propre de `SKIP LOCKED`, qui est d'éviter qu'un worker **attende** l'autre, et il ne mesure pas cette attente.

### C04 : L'échantillonnage réel est plus lent que demandé

Un appel `docker stats --no-stream` prend environ 2 à 3 s. Avec `SAMPLE_INTERVAL_S=1`, l'intervalle réel moyen est d'environ 3,2 s dans les runs de calibrage. Les pics plus courts peuvent donc être manqués. Si c'est un problème, il faudra lire directement les statistiques des cgroups, ou passer à `docker stats` en flux continu.

### C05 : E04 D sans perte à faible charge, ce qui n'est pas concluant

Lors d'un run de calibrage (10 req/s, 30 s, Redis tué 5 s, sans persistance), D n'a rien perdu et C a perdu 73 paiements. À ce débit, la file est vide presque en permanence : il n'y a quasiment aucun job dans Redis au moment du kill. La faille de D17 n'a donc pas eu l'occasion de se produire. **Pour la mesurer, il faut des jobs en attente au moment du kill** (panne du tiers simultanée, charge plus forte, ou worker arrêté). C'est à prévoir dans le protocole d'E04.

### C06 : La capacité mesurée reflète le parallélisme réglé (phase 1, tiers lent)

Avec le tiers lent, B plafonne vers 5,3 msg/s, et C et D vers 53 msg/s, soit un rapport d'environ 10. C'est exactement le rapport entre un worker B qui envoie un message à la fois et `BULL_CONCURRENCY=10`. La capacité de chaque config est d'environ (envois simultanés) / (latence moyenne du tiers, environ 185 ms). L'écart mesure donc surtout **le parallélisme choisi par paramètre**, pas une propriété de l'outbox ni de BullMQ : la supposition A9 n'est pas vérifiée telle quelle. **Décision ouverte** : comparer B et D tels que configurés, à parallélisme égal, ou les deux. Voir `CALIBRAGE.md`, phase 1.

### C07 : À parallélisme égal, B×10 rejoint C et D en débit, mais pas en latence ni en coût (phase 1, tiers lent)

Avec le tiers lent, B×10 a la même capacité que C et D selon D40 (48 req/s). Sa latence de bout en bout est plus basse que celle de D à faible charge (328 ms contre 449 ms à 16 req/s), mais environ deux fois plus haute près de la capacité (1 132 ms contre 583 ms à 48 req/s), car chaque worker envoie son lot message par message. Ses 10 processus coûtent environ 249 Mio et 17 % de CPU, contre environ 124 Mio et 11 % pour le worker et le relay de D (plus Redis, environ 13 Mio). H7 pourrait donc s'inverser à parallélisme égal. Voir `CALIBRAGE.md`, phase 1.

### C08 : En E04, D ne perd rien, mais une cascade de 429 crée une longue traîne

Au redémarrage de Redis, le relay republie d'un coup les lignes `pending` accumulées, et les 10 workers BullMQ dépassent la limite du tiers lent (24/s). Les jobs refusés (429) repartent en backoff exponentiel. Session 2 : environ 1 450 refus 429 par run, et 42 et 49 messages non livrés après 180 s. Reproduit sur banc corrigé (I33) : 39 jobs dans `delayed`, chacun après 7 échecs 429, prochaine tentative dans 64 s ; tous livrés quand l'attente est prolongée. C n'a aucun 429 : il n'a pas de rattrapage, puisque ses messages pendant la panne sont perdus.

**Déterminisme (session 2b).** Le backoff de BullMQ n'a pas de jitter, et le mock a une graine fixe. La cascade se rejoue donc à l'identique d'un run à l'autre : 131,4 s de rattrapage pour les 4 runs E04 D, ce qui correspond au palier de 7 échecs (1 + 2 + … + 64 = 127 s, plus l'envoi). Les retries synchronisés entretiennent probablement la cascade ; c'est une piste, pas encore vérifiée. Le jitter est une tactique absente du POC.

**Conséquences.** L'attente d'E04 passe à 600 s (D53). Pour l'ADR, ce rattrapage en rafale contre un tiers limité est un coût propre aux configs qui conservent les messages ; un limiteur côté émetteur (`TACTIQUES_RESILIENCE.md`, section 3) l'éviterait.

### C09 : Même avec une rétention nulle et sans idempotence, un crash du relay ne produit aucun doublon (E06, session 2)

Les 4 variantes de D45 (rétention 1000 ou 0, idempotence on ou off) donnent 0 doublon, alors que la panne a bien eu lieu (crash journalisé). Le mécanisme de C01 joue quelle que soit la rétention : le worker marque la ligne `sent` (UPDATE sans condition sur le statut) juste après le ROLLBACK du relay, et la ligne n'est jamais republiée. Le doublon de `infra/check-step6.sh` venait d'une remise en `pending` **faite par SQL**, pas d'un crash. D45 attendait à tort un doublon sans idempotence. Voir D54.

### C10 : En E04, les pertes de C viennent des `queue.add()` refusés, pas de Redis

Session 2b : 175 pertes sans persistance, 177 avec AOF, et exactement autant de `queue.add échoué, courriel perdu` dans le journal de l'API (`Stream isn't writeable and enableOfflineQueue options is false`). À 24 req/s, C traite deux fois plus vite que la charge : sa file est presque vide au moment du kill, et l'AOF n'a rien à sauver. Pour C, E04 mesure donc l'écriture hors transaction (sa faiblesse voulue), pas la persistance de Redis.

### C11 : L'idempotence de D ne couvre pas les réponses perdues (E06, session 2b)

Avec 5 % de réponses perdues : 11 réponses perdues et 11 doublons, avec comme sans idempotence. `processed_messages` n'est écrit qu'après un envoi réussi : un envoi dont la réponse se perd laisse le message non marqué, et le retry le renvoie. Avec C09, aucun scénario du banc ne montre un doublon que l'idempotence empêche. H3 est à reformuler.

### C12 : Une veille du Mac fausse un run sans trace visible (session 3)

Le 2026-12-03, la session 3 tournait sur batterie : le Mac s'est mis en veille (« Idle Sleep », `pmset -g log`) à six reprises, de 3 s à 11,5 min. Quatre runs sont touchés : B à 224 req/s (r2) a livré 2 639 messages la première minute, 1 085 la deuxième, puis plus rien pendant 8 minutes, d'où 9 241 « non livrés » ; C à 224 req/s (r2) montre 2 doublons et un délai maximal de 75 s, sans doute des timeouts de l'appel au tiers provoqués par la veille. Session arrêtée au run 17 ; à refaire entièrement.

**Sessions précédentes.** Le recoupement du journal `pmset` (27 novembre au 3 décembre) avec les 132 runs de la phase 1 et des sessions 1, 2 et 2b ne montre **aucune** veille pendant une charge ou une attente : leurs résultats restent valables. Garde-fou : D73.

### C13 : Coût de `/metrics` (E01, tiers lent, 2026-12-04)

Un run par config avec `/metrics` (graine 1), comparé aux 3 répétitions de la session 1 :

| | A | B | B×10 | C | D |
|---|---|---|---|---|---|
| Mémoire max, calibrage | 43,7 à 43,8 Mio | 66,3 à 68,4 | 269,5 à 271,8 | 83,4 à 87,8 | 120,1 à 125,4 |
| Mémoire max, avec `/metrics` | 49,9 | 73,4 | 304,3 | 102,0 | 143,2 |
| CPU, calibrage → avec `/metrics` | 2,3–2,6 → 2,9 % | 2,8–3,1 → 4,1 % | 8,1–9,4 → 13,1 % | 2,4–3,6 → 4,7 % | 4,3–4,7 → 6,0 % |

Environ 6 à 7 Mio par processus Node ; C et D un peu plus (connexion Redis supplémentaire pour compter les jobs et repérer les orphelines). Latence p50 inchangée. Une seule répétition, deux jours après la session 1 : ordre de grandeur, pas une mesure fine. Décision : D79.

### C14 : Sous saturation, B×10 abandonne des messages (campagne officielle, E07)

E07 à 560 req/s, tiers rapide, r2 : 1 227 lignes `failed` après 10 échecs (429 en cascade), donc perdues avec trace ; 0 dans les deux autres répétitions, et 0 pour C et D au même débit. L'invariant n'est pas garanti sous saturation durable sans limiteur côté émetteur. Hors du périmètre de H1 (E02 à E06). Voir `RESULTATS.md`, § 4.

### C15 : Le mécanisme réel de la faille H2 (campagne officielle, E04)

Sans persistance, D n'a rien perdu sur 3 répétitions, malgré 12 lignes `published` au relevé précédant le kill : les jobs présents étaient **en cours** (`active`), pas en attente. Un job en cours termine son envoi et marque sa ligne dans PostgreSQL même si Redis est effacé ; seuls les jobs en attente sont perdus. À 24 req/s avec 10 envois simultanés, la file d'attente est presque toujours vide. H2 est réfutée ; la faille reste possible quand des jobs attendent (charge plus forte, tiers lent ou en panne).

### C03 : Idempotence vérifiée avant l'envoi

La vérification dans `processed_messages` précède l'envoi. Deux jobs du même message traités **en même temps** peuvent encore passer tous les deux : la livraison reste au moins une fois.
