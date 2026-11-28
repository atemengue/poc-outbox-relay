# Méthodologie de travail

Ce document décrit comment le POC Outbox + Relay + BullMQ est construit, vérifié et mesuré. La spécification (configurations, schéma, expériences) est dans `CLAUDE.md`. Ce document n'en reprend que ce qui sert à la démarche.

## 1. Principes

- **Une seule variable.** Un seul code applicatif. Entre les configurations A, B, C et D, seul le mécanisme de livraison change (`DELIVERY_MODE`).
- **Faiblesses voulues.** A (fire-and-forget) et C (BullMQ seul) sont fragiles par construction. On ne les corrige pas : ce sont les points de comparaison.
- **Une source de vérité.** La livraison se mesure côté mock-mail, qui journalise chaque réception, doublons compris. Les statuts en base ou dans Redis ne servent qu'au diagnostic.
- **Rien d'inventé.** Aucun résultat, seuil ou volume n'est supposé. Une valeur non fixée s'écrit « à calibrer ».
- **Critères figés avant de mesurer.** Les hypothèses chiffrées et la grille de complexité sont écrites avant le premier run officiel, pour ne pas ajuster les critères aux résultats.

## 2. Construction incrémentale

On suit l'« Ordre de construction » de `CLAUDE.md`, **une étape à la fois**. On ne commence pas une étape tant que la précédente n'est pas terminée.

| # | Étape | Preuve attendue |
|---|---|---|
| 1 | Compose et migration | Conteneurs `healthy`, tables créées, limites appliquées |
| 2 | `config.ts`, `db.ts`, mock-mail | Le mock reçoit et journalise, `admin/chaos` et `admin/reset` répondent |
| 3 | Config A et réconciliation | Le banc **détecte** les pertes de A pendant une panne du tiers (`infra/check-step3.sh`) |
| 4 | Config B | 0 perte après une panne du tiers (2 workers, 0 doublon) ; passage à `failed` quand la panne dépasse les tentatives (`infra/check-step4.sh`) |
| 5 | Config C | 0 perte après une panne du tiers ; **perte** de chaque paiement reçu pendant une coupure de Redis ; `failed` après les tentatives (`infra/check-step5.sh`) |
| 6 | Config D (relay et worker idempotent) | 0 perte après une panne du tiers **et** une coupure de Redis ; crash du relay sans perte ni doublon ; doublon présent sans idempotence, absent avec ; `failed` (`infra/check-step6.sh`) |
| 7 | Observabilité et scripts de panne | |
| 8 | k6, campagne, analyse, ADR | |

La preuve attendue des étapes 4 à 8 est à écrire au début de chaque étape.

L'étape 3 sert de garde-fou : si le banc ne voit pas les pertes de la baseline, aucune mesure suivante n'est fiable.

### Une étape est terminée quand

1. `npm run typecheck` passe.
2. Un test manuel montre la preuve attendue. Les commandes utilisées sont notées.
3. `docs/` explique ce qui a été compris pendant l'étape.
4. La section « État actuel du dépôt » de `CLAUDE.md` est à jour.
5. L'étape fait l'objet d'un commit.

## 3. Décisions

1. Un point de « Décisions ouvertes » (`CLAUDE.md`) n'est jamais tranché implicitement dans le code.
2. Les options sont présentées avec leurs conséquences sur la mesure.
3. Le choix est fait par le responsable du projet.
4. La décision est consignée : dans `CLAUDE.md` (points de vigilance) si elle touche l'implémentation, dans `docs/ADR.md` si elle touche l'architecture.

### Décisions prises

| Date | Décision | Conséquence |
|---|---|---|
| 2026-11-28 | Pas de `--maxmemory` sur Redis | `noeviction` reste inactif. À 256 Mo, Redis est tué par Docker (OOM) : ce cas est mesuré comme un crash de Redis (E07). |
| 2026-11-28 | Contrat mail : `POST /send` `{messageId, paymentId, type, payload}`, réponse 202 | Tous les ids sont dans le body, donc visibles dans le journal du mock. |
| 2026-11-28 | Panne du tiers : 503 immédiat | Échec rapide et déterministe. Le timeout de `mailClient` n'est pas exercé par la panne : il faut le tester à part si besoin. |
| 2026-11-28 | Config A : l'API attend l'appel au tiers avant de répondre 200 | Implémentation naïve typique. La latence du tiers (jusqu'au timeout) est incluse dans celle du webhook. |
| 2026-11-28 | `MAIL_TIMEOUT_MS` obligatoire, valeur provisoire 2000 ms | À calibrer, puis à fixer dans `POC_CANVAS.md` avant le premier run officiel. |
| 2026-11-28 | Backoff en B via une colonne `outbox.next_attempt_at` (migration 002) | Même backoff exponentiel que BullMQ en C/D : base, 2×base, 4×base… Schéma modifié. |
| 2026-11-28 | Nombre maximal de tentatives, puis `failed` ; paramètres communs `RETRY_MAX_ATTEMPTS` et `RETRY_BACKOFF_BASE_MS` (provisoires : 10 et 1000 ms) | Une ligne `failed` compte comme perdue. Le nombre de tentatives doit couvrir la plus longue panne prévue : à calibrer. |
| 2026-11-28 | Worker B : verrou conservé pendant l'envoi (`FOR UPDATE SKIP LOCKED` dans la transaction) | Le timeout de `mailClient` borne la durée du verrou. Un crash avant COMMIT renvoie le lot entier : au moins une fois. |
| 2026-11-28 | `OUTBOX_POLL_INTERVAL_MS` et `OUTBOX_BATCH_SIZE` obligatoires (provisoires : 500 ms et 10) | À calibrer. |
| 2026-11-28 | BullMQ : rester en 6.x (installé : 6.7.10) | `CLAUDE.md` corrigé. Mêmes concepts qu'en 5.x (Queue, Worker, jobId, attempts, backoff). |
| 2026-11-28 | C : `enableOfflineQueue: false` sur la connexion producteur | Redis coupé : `queue.add()` échoue tout de suite, le paiement reste commité, le courriel est perdu (faiblesse de C rendue explicite). Le webhook n'attend pas la reconnexion. |
| 2026-11-28 | `BULL_CONCURRENCY` obligatoire (provisoire : 10) | Aligné sur `OUTBOX_BATCH_SIZE`. Différence avec B : B envoie un lot séquentiellement, BullMQ traite 10 jobs en parallèle. À calibrer et à documenter dans la comparaison. |
| 2026-11-28 | Idempotence D : `processed_messages` + `jobId`, désactivable (`IDEMPOTENCY=on\|off`) | Permet E06 avec et sans idempotence. |
| 2026-11-28 | Rétention BullMQ : garder les `BULL_KEEP_JOBS` derniers jobs (provisoire : 1000) | Mémoire Redis bornée ; la déduplication `jobId` ne vaut que dans cette fenêtre. S'applique à C et D. |
| 2026-11-28 | Relay en polling (`RELAY_POLL_INTERVAL_MS`, `RELAY_BATCH_SIZE`, provisoires : 500 ms et 10) | Même principe que le worker B, donc comparable. |
| 2026-11-28 | D : pas de republication des lignes `published` ; AOF en paramètre de run | Une perte éventuelle de D en E04 devient un résultat mesuré. Pas de seuil à inventer. |
| 2026-11-28 | Processus Node dans des conteneurs (une image, un service par rôle, un profil par config) | `docker stats` mesure chaque processus. Les scripts de preuve testent exactement ce qui sera mesuré. Docker Desktop (macOS) : les chiffres sont ceux de la VM Docker, à noter dans chaque run. |
| 2026-11-28 | Pas de limites CPU/mémoire sur les conteneurs applicatifs | On observe la consommation réelle. Seuls PostgreSQL (1 CPU / 512 Mo) et Redis (0,5 CPU / 256 Mo) sont limités. |
| 2026-11-28 | Réconciliation par `paymentId` | Clé commune aux 4 configs. Un renvoi avec un autre `messageId` reste compté comme doublon du même paiement. |

## 4. Protocole expérimental

### Avant le premier run officiel

Dans `docs/POC_CANVAS.md` :

- les hypothèses chiffrées, par expérience et par configuration ;
- la grille de complexité ;
- le volume, les durées de panne et le nombre de répétitions (à calibrer, mais fixés ici avant les mesures).

Le détail des scénarios E01 à E07 va dans `docs/EXPERIMENTS.md`.

### Déroulé d'un run

1. **Remise à zéro** : mock-mail, tables PostgreSQL et Redis (commandes dans `CLAUDE.md`).
2. **Configuration** : choisir `DELIVERY_MODE` et `REDIS_ARGS`, puis lancer les processus nécessaires à la config.
3. **Scénario** : appliquer la charge (k6) et la panne prévue par l'expérience.
4. **Collecte** : réceptions du mock, état de l'outbox, métriques de ressources.
5. **Archivage** : un dossier par run dans `results/`.

### Contenu d'un dossier de run

- Le contexte : commit, `DELIVERY_MODE`, `REDIS_ARGS`, paramètres k6, expérience et répétition.
- Les données brutes : réceptions du mock et état final de l'outbox.
- Les mesures : messages créés, livrés, perdus et dupliqués ; délai de bout en bout (p50/p95/p99) ; temps de rattrapage après panne ; CPU, mémoire, stockage, écritures PostgreSQL et mémoire Redis.

Le format des fichiers et le nommage des dossiers sont à définir à l'étape 8.

## 5. Documentation

| Fichier | Rôle |
|---|---|
| `CLAUDE.md` | Spécification, état actuel, points de vigilance, décisions ouvertes |
| `docs/METHODOLOGIE.md` | Ce document : la démarche |
| `docs/POURQUOI_OUTBOX.md` | Le problème de la double écriture et le rôle de la table `outbox` |
| `docs/POC_CANVAS.md` | Hypothèses, critères et grille de complexité, figés avant les mesures |
| `docs/EXPERIMENTS.md` | Détail des scénarios et journal des runs |
| `docs/ADR.md` | Décisions d'architecture et conclusion sur la config D |
