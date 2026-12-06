# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

# POC Outbox + Relay + BullMQ

## Règles de travail

- Démarche détaillée (définition de « terminé », décisions, protocole de run) : `docs/METHODOLOGIE.md`.
- Présentation du projet et guide de lecture : `README.md` ; termes et identifiants : `docs/GLOSSAIRE.md`.
- Tactiques de résilience et scénarios d'attributs de qualité E01 à E07 : `docs/TACTIQUES_RESILIENCE.md`.
- Calibrage (bilan de la première campagne, recalibrage en trois phases, ce qu'il faut livrer au gel) : `docs/CALIBRAGE.md`.
- Scénario de motivation (« journée de lancement » : accès au cours, pic, tiers lent qui limite le débit) : `docs/SCENARIO_MOTIVATION.md`.
- **Décision d'architecture : `docs/ADR.md`** (B par défaut, D sous conditions, D83). **Résultats de la campagne officielle : `docs/RESULTATS.md`.** Grille de complexité H8, décompte : `docs/GRILLE_COMPLEXITE.md`.
- **Protocole figé de la campagne officielle (ne plus modifier) : `docs/POC_CANVAS.md`.** Brouillon de travail : `docs/HYPOTHESES_ASSUMPTIONS.md`.
- Invariants à préserver (dont l'invariant non négociable : aucun paiement commité ne perd son courriel sans trace) : `docs/INVARIANTS.md`.
- Registre des décisions de conception (avec les options écartées) : `docs/DECISIONS_DE_CONCEPTION.md`. Toute nouvelle décision ou tout nouveau choix d'implémentation y est ajouté.
- Inspecte d'abord le dépôt. Ce fichier décrit la cible, pas forcément ce qui existe déjà (voir « État actuel »).
- Je monte le projet moi-même, en local, avec Docker Compose. Explique les commandes et les choix.
- Avance **une étape à la fois** (voir « Ordre de construction »), puis vérifie avec `npm run typecheck` et un test manuel.
- Documente la compréhension du POC (dans `docs/`) au fil de l'implémentation.
- Ne tranche pas seul un point de « Décisions ouvertes » : propose les options et demande.
- N'invente aucun résultat ni seuil. Une valeur non fixée s'écrit « à calibrer ».

## État actuel du dépôt

Étapes 1 à 6 faites (les 4 configurations existent). Étape 7 en cours : conteneurs, script de run, pannes E02 à E06 et collecte faits ; reste l'éventuel `prom-client` :
- `docker-compose.yml` (PostgreSQL 16, Redis 7 en `noeviction`, limites CPU/mémoire, healthchecks) et `migrations/001_init.sql`.
- `src/config.ts` (validation, arrêt avec message clair), `src/db.ts` (pool + `withTransaction`), `src/http.ts` (helpers `node:http`), `src/mock-mail/server.ts` (tiers réaliste : `src/mock-mail/behavior.ts`, latence, seau à jetons, échecs aléatoires).
- `src/main.ts` : tous les rôles sont branchés (`mock-mail`, `api`, `reconcile`, `outbox-worker`, `bull-worker`, `relay`).
- Config A : `src/api/server.ts`, `src/domain/payment.ts`, `src/delivery/fire-and-forget.ts`, `src/mail/client.ts`, `src/analysis/reconcile.ts`.
- Config B : `src/delivery/outbox.ts` (`insertOutbox`, réutilisé en D), `src/worker/outbox-worker.ts`, `src/worker/retry.ts` (politique commune B/C/D), `migrations/002_outbox_next_attempt.sql`.
- Config C : `src/queue.ts` (file `mail`, connexions ioredis, options des jobs), `src/delivery/bullmq.ts`, `src/worker/bull-worker.ts`.
- Config D : `src/delivery/outbox-relay-bullmq.ts` (comme B côté API), `src/relay/relay.ts`, idempotence et marquage de l'outbox dans `src/worker/bull-worker.ts`.
- Conteneurs : `Dockerfile` (multi-étapes, JS précompilé), `tsconfig.build.json`, `.dockerignore`, services applicatifs et profils dans `docker-compose.yml`.
- Scripts de preuve : `infra/check-step{1,3,4,5,6}.sh` (pilotent les conteneurs)
- Observabilité (D77, étape 1 sur 3 faite) : `src/metrics.ts` et `src/metrics-sources.ts` (`prom-client`). `GET /metrics` sur l'API (3000) et le mock (4000) ; workers et relay sur `METRICS_PORT` (défaut 9464, sans port hôte : `docker compose exec relay wget -qO- 127.0.0.1:9464/metrics`). A n'a pas de métrique d'envoi (D78). Prometheus et Grafana : profil `observability` (I36). `run.sh` les arrête au début d'un run, sauf `KEEP_OBSERVABILITY=1` pour regarder un run dans Grafana, et ne les échantillonne jamais (I37). Coût de `/metrics` : C13, accepté (D79).
- Runs d'expérience : `infra/run.sh` (charge k6, panne programmée, échantillonnage, collecte dans `results/<run>/`), `load/webhook.js`, `src/fault.ts` (pannes E03 et E06 armées par SIGUSR2), fonctions communes dans `infra/lib.sh`.

Architecture de la livraison : `recordPayment()` (domain) écrit `payments` dans une transaction et appelle une `DeliveryStrategy` à deux points d'extension, `inTransaction(client, payment)` (B, D : insert outbox) et `afterCommit(payment)` (A : appel direct ; C : `queue.add`), plus `start()`/`stop()` facultatifs appelés par l'API au démarrage et à l'arrêt (C : ouvrir la connexion Redis). Une nouvelle config = une nouvelle stratégie dans `src/delivery/`, enregistrée dans `getDeliveryStrategy()`.

Mets cette section à jour à chaque étape terminée.

Ports hôtes configurables par `POSTGRES_PORT` / `REDIS_PORT` (défauts 5432 / 6379). Sur le poste de dev, un PostgreSQL local occupe 5432 : le `.env` local utilise 5433. Garder `DATABASE_URL` aligné sur `POSTGRES_PORT`.

Versions installées : `bullmq` 6.x (décision : on reste en 6.x), `ioredis` 6.x, `typescript` 7.x, Node 24.

## Problème

Plateforme e-learning sur un seul VPS. Un webhook de paiement enregistre l'achat et ouvre l'accès au cours, puis un courriel de confirmation part vers un service tiers. Si le tiers est en panne et que l'erreur est absorbée, le courriel est perdu sans trace.

Contraintes : instance unique, ressources limitées, développeur solo ou petite équipe, pas de rôle SRE.

## Objectif

Mesurer, selon le mécanisme de livraison : la fiabilité, le temps de récupération, la consommation de ressources (CPU, mémoire, stockage, charge PostgreSQL) et la complexité (critères figés **avant** l'expérience).

Angle : opposer Outbox et BullMQ serait mal poser la question, car l'Outbox résout déjà le problème. L'intérêt est la **combinaison** Outbox + BullMQ (config D) : qu'apporte-t-elle, et à quel coût ?

## Les 4 configurations (`DELIVERY_MODE`)

| Config | Valeur | Flux |
|---|---|---|
| A (baseline) | `fire_and_forget` | Commit, puis appel direct au tiers. Aucun retry, échec silencieux. |
| B | `outbox` | `payments` + `outbox` dans **la même transaction**. Un worker en polling (`FOR UPDATE SKIP LOCKED`) envoie, puis `sent` ou `attempts + 1`. |
| C | `bullmq` | Commit, puis `queue.add()` avec retry et backoff. Redis indisponible à ce moment = perte. |
| D | `outbox_relay_bullmq` | Même transaction que B. Le relay lit les `pending`, fait `queue.add(..., { jobId: outbox.id })`, marque `published`. Le worker envoie, puis marque `sent`. |

Un seul code applicatif. **Seul le mécanisme de livraison change** entre les configs (stratégie choisie dans `src/delivery/`). Les faiblesses de A et C sont voulues : ne les corrige pas.

Exception explicite (D38, D39) : B est aussi mesuré en **B×10**, avec 10 workers (`OUTBOX_WORKERS=10`), pour comparer B et D à parallélisme égal. Aucun code ne change.

## Stack

Node.js + TypeScript (ESM, `strict`). Sur l'hôte, exécuté avec `tsx` (dev, réconciliation). Dans les conteneurs, précompilé en JavaScript (`npm run build` → `dist/`) : la mémoire mesurée ne contient pas le compilateur. PostgreSQL, Redis 7, BullMQ 6, `ioredis`, `pg`, `prom-client`, Docker Compose, k6. Aucun framework HTTP prévu (en ajouter un se discute).

Imports relatifs avec l'extension `.js` (`import { db } from './db.js'`), exigé par `module: nodenext`.

## Commandes

- `./poc help` : **ligne de commande du POC** (D84). `./poc up A|B|Bx10|C|D [--obs]`, `status`, `check`, `tiers lent|rapide`, `chaos <s>`, `fault stop|start|kill <service>`, `pay --n N`, `reconcile`, `reset`, `load`, `logs`, `down` ; mesures : `run <E0x> --config X` (paramètres du protocole figé), `campaign <1-4>`, `analyse`, `figures`, `prove <N>`. Elle pilote Compose et le mock ; les mesures officielles restent dans `infra/`.
- `npm start` : `tsx src/main.ts` (le rôle est choisi par `ROLE`, voir « Lancer »)
- `npm run typecheck` : `tsc --noEmit`, seule vérification automatique
- `npm run build` : `tsc -p tsconfig.build.json`, compile `src/` en `dist/` (fait dans le Dockerfile ; `dist/` est ignoré par git)
- Pas de tests automatisés : `npm test` est le placeholder npm et échoue toujours.
- `ROLE=reconcile npx tsx src/main.ts [--json]` : réconciliation base ↔ mock-mail (créés, livrés, perdus, doublons, délais). Tourne sur l'hôte et nécessite le mock-mail lancé.
- `./infra/check-step3.sh [N]` : preuve que le banc détecte les pertes de A (lance mock + API, panne au milieu). **Vide les tables et le journal du mock.**
- `./infra/check-step4.sh [N]` : preuve de B (rattrapage sans perte avec 2 workers, passage à `failed`). **Vide aussi les tables.**
- `./infra/check-step5.sh [N]` : preuve de C (rattrapage d'une panne du tiers, **perte** quand Redis est coupé au `queue.add`, `failed`). **Vide les tables et Redis, arrête puis redémarre le conteneur Redis.**
- `./infra/check-step6.sh [N]` : preuve de D (panne du tiers, coupure de Redis sans perte, crash du relay, doublon avec et sans idempotence, `failed`). **Mêmes effets que check-step5.**
- `infra/run.sh [répétition]` : un run d'expérience. Les variables sont décrites en tête du script. Exemple :
  `EXPERIMENT=E02 DELIVERY_MODE=outbox RATE=10 DURATION=30s FAULT_AT_S=5 DOWN_S=10 SETTLE_TIMEOUT_S=120 ./infra/run.sh`
  Il produit `results/<date>_<E>_<config>_r<n>/` : `context.json`, `events.jsonl`, `stats.jsonl`, `redis.jsonl`, `backlog.jsonl` (retard pendant le run), `pg_before/after.json`, `receptions.json`, `outbox.csv`, `payments.csv`, `reconcile.json`, `k6-summary.json`, `logs/` et `summary.txt`. **Vide les tables et Redis.**
- `./infra/phase1-capacity.sh` : recalibrage, phase 1 (capacité de B, B×10 `outbox@10`, C et D aux deux niveaux de latence, `docs/CALIBRAGE.md`). Variables en tête du script (`LEVELS`, `MODES`, `START_RATE`, `RATES`). Environ 25 à 50 min par niveau. Produit `results/phase1_<date>/report.md`. **Vide les tables et Redis.**
- `SESSION=1|2|2b|3 ./infra/phase2.sh` : recalibrage, phase 2 (1 : E01 et E02, 45 runs ; 2 : E03 à E06, 15 runs ; 2b : rejeu d'E04 et E06 « réponse perdue », 6 runs ; 3 : E07, 32 runs). `DRY_RUN=1` liste les runs. Produit `results/phase2_s<N>_<date>/report.md`. **Vide les tables et Redis.**
- Les scripts de session (`phase1-capacity.sh`, `phase2.sh`) se relancent sous `caffeinate` (pas de veille du Mac) ; lancer quand même sur secteur, capot ouvert. Un run dont deux relevés du retard sont séparés de plus de `MAX_SAMPLE_GAP_S` (défaut 5 s) est marqué **INVALIDE** et doit être refait (D73).
- `SESSION=1|2|3|4 ./infra/campaign.sh` : **campagne officielle** (132 runs, protocole de `docs/POC_CANVAS.md`). Refuse de démarrer si le canvas n'est pas commité ou si le dépôt a des modifications locales. `DRY_RUN=1` liste les runs. Produit `results/official_s<N>_<date>/`. **Vide les tables et Redis.**
- `node infra/official-analysis.mjs results/official_s*/runs.txt > analyse.md` : verdicts des hypothèses selon le canvas figé et D81 (I39).
- `node infra/adr-figures.mjs results/official_s*/runs.txt` : régénère les figures SVG de l'ADR dans `docs/img/` (I40).
- `./infra/check-step1.sh` : vérifie la stack (healthy, limites, schéma, config Redis, ports hôtes). Sortie non nulle en cas d'échec.
- `COMPOSE_PROFILES=$DELIVERY_MODE,observability docker compose up -d` : ajoute Prometheus (http://localhost:9090) et Grafana (http://localhost:3001, tableau « POC Outbox : livraison du courriel », accès anonyme). Hors mesures : les arrêter pendant les runs (`docker compose stop prometheus grafana`).
- `docker compose --profile tools up -d` : ajoute Adminer (http://localhost:8080, serveur `postgres`, `poc`/`poc`/`poc`). Hors mesures : l'arrêter pendant les runs (`docker compose stop adminer`).

## Arborescence cible

```
poc-outbox-relay/
├── docker-compose.yml
├── .env.example
├── package.json
├── tsconfig.json
├── migrations/            # SQL, monté dans /docker-entrypoint-initdb.d
├── src/
│   ├── main.ts            # démarre le processus selon ROLE
│   ├── config.ts          # variables d'environnement validées
│   ├── db.ts
│   ├── api/               # POST /webhooks/payment
│   ├── domain/            # transaction métier
│   ├── delivery/          # stratégie selon DELIVERY_MODE
│   ├── relay/             # config D
│   ├── worker/            # workers outbox et BullMQ
│   ├── mail/              # client HTTP vers le tiers
│   ├── mock-mail/         # faux service tiers
│   └── analysis/          # réconciliation et rapports
├── load/webhook.js        # k6 (RATE, DURATION)
├── infra/
├── docs/                  # POC_CANVAS.md, EXPERIMENTS.md, ADR.md
└── results/               # un dossier par run
```

## Modèle de données

```sql
CREATE TABLE payments (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL,
  course_id UUID NOT NULL,
  amount_cents INT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE outbox (
  id UUID PRIMARY KEY,
  aggregate_id UUID NOT NULL,              -- payments.id
  type TEXT NOT NULL,                      -- 'payment_confirmation_email'
  payload JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',  -- pending | published | sent | failed
  attempts INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT now(),
  published_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ
);
CREATE INDEX ON outbox (status, created_at);

-- 002 : backoff en B (prochaine tentative au plus tôt)
ALTER TABLE outbox ADD COLUMN next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now();
CREATE INDEX ON outbox (status, next_attempt_at);

CREATE TABLE processed_messages (
  message_id UUID PRIMARY KEY,
  processed_at TIMESTAMPTZ DEFAULT now()
);
```

Les migrations ne s'appliquent qu'à la première initialisation : `docker compose down -v && docker compose up -d`. Pour appliquer une nouvelle migration sur une base existante : `docker compose exec -T postgres psql -U poc -d poc < migrations/<fichier>.sql`.

`outbox.attempts` compte les **échecs**. Une ligne passe `failed` après `RETRY_MAX_ATTEMPTS` échecs ; une ligne `failed` compte comme perdue.

## Environnement

Voir `.env.example` :

```
DELIVERY_MODE=outbox_relay_bullmq
DATABASE_URL=postgres://poc:poc@localhost:5432/poc
REDIS_URL=redis://localhost:6379
MAIL_URL=http://localhost:4000
MAIL_TIMEOUT_MS=2000          # provisoire, à calibrer
PORT=3000
OUTBOX_POLL_INTERVAL_MS=500   # worker B, provisoire
OUTBOX_BATCH_SIZE=10          # worker B, provisoire
RETRY_MAX_ATTEMPTS=10         # B, C, D, provisoire
RETRY_BACKOFF_BASE_MS=1000    # B, C, D : base, 2×base, 4×base…, provisoire
BULL_CONCURRENCY=10           # worker BullMQ (C, D), provisoire
BULL_KEEP_JOBS=1000           # jobs terminés/échoués gardés dans Redis, 0 = supprimés, provisoire
RELAY_POLL_INTERVAL_MS=500    # relay D, provisoire
RELAY_BATCH_SIZE=10           # relay D, provisoire
IDEMPOTENCY=on                # worker D : processed_messages, on | off (E06)
```

Limites des conteneurs : PostgreSQL 1 CPU / 512 Mo ; Redis 0,5 CPU / 256 Mo. La persistance Redis se règle par `REDIS_ARGS`. Par défaut, **aucune** persistance (`--appendonly no --save ""`, D24) ; avec AOF : `REDIS_ARGS=--appendonly yes`.

## Lancer

Les processus Node tournent dans des conteneurs (une image `Dockerfile`, un service par `ROLE`), pour que `docker stats` mesure chacun. Un profil Compose par configuration, nommé comme `DELIVERY_MODE` :

| Profil (`COMPOSE_PROFILES`) | Services lancés en plus de PostgreSQL et Redis |
|---|---|
| `fire_and_forget` | mock-mail, api |
| `outbox` | mock-mail, api, outbox-worker |
| `bullmq` | mock-mail, api, bull-worker |
| `outbox_relay_bullmq` | mock-mail, api, relay, bull-worker |

```bash
export $(grep -v '^#' .env | sed 's/ *#.*//' | xargs)        # pour reconcile et curl depuis l'hôte
export DELIVERY_MODE=outbox                                  # le mode ET le profil doivent correspondre
COMPOSE_PROFILES=$DELIVERY_MODE docker compose up -d --build --wait
docker compose logs -f api                                   # journaux d'un service
docker stats $(docker compose ps -q)                         # CPU / mémoire par conteneur
ROLE=reconcile npx tsx src/main.ts                           # rapport de fin de run (sur l'hôte)
COMPOSE_PROFILES=$DELIVERY_MODE docker compose stop          # arrêt
```

- Dans les conteneurs, les URL sont celles du réseau Compose (`postgres:5432`, `redis:6379`, `mock-mail:4000`), fixées dans `docker-compose.yml`. Les autres variables viennent du `.env`, et le **shell l'emporte** sur le `.env`. C'est ainsi que les scripts de preuve raccourcissent les délais.
- **Le code est compilé dans l'image** (Dockerfile multi-étapes : `tsc`, puis `node dist/main.js` avec les seules dépendances de production) : après une modification de `src/`, relancer avec `--build`. Les scripts de preuve reconstruisent l'image à chaque lancement.
- Pas de limites de ressources sur les conteneurs applicatifs (décision : on observe). Pas de redémarrage automatique : un crash reste visible.
- `GET /health` (api, mock-mail) sert aux healthchecks.
- On peut encore lancer un processus sur l'hôte pour déboguer (`ROLE=api npx tsx src/main.ts`, avec les URL `localhost` du `.env`), mais pas en même temps que son conteneur, car les ports 3000 et 4000 seraient déjà pris.

L'API répond 200 `{"status":"recorded"}` dès que le paiement est commité (même si le courriel échoue en A), 400 si le body est invalide, 409 si le `paymentId` existe déjà.

## Interfaces attendues

```bash
curl -X POST localhost:3000/webhooks/payment -H 'content-type: application/json' \
  -d '{"paymentId":"'$(uuidgen)'","userId":"'$(uuidgen)'","courseId":"'$(uuidgen)'","amountCents":7900}'

# Envoi (contrat mailClient → mock) : 202 si accepté, 503 immédiat pendant une panne
curl -X POST localhost:4000/send -H 'content-type: application/json' \
  -d '{"messageId":"'$(uuidgen)'","paymentId":"'$(uuidgen)'","type":"payment_confirmation_email","payload":{}}'

curl localhost:4000/admin/receptions                            # {count, rejected, down, receptions[]}
curl -X POST localhost:4000/admin/chaos -d '{"downForS":60}'   # panne du tiers (0 = fin de panne)
curl -X POST localhost:4000/admin/reset
curl localhost:4000/admin/stats                                 # compteurs seuls, sans le journal
curl localhost:4000/admin/behavior                              # réglages du tiers réaliste (MOCK_*)
curl -X POST localhost:4000/admin/behavior -d '{"latencyP50Ms":170,"latencyP99Ms":450}'   # à chaud, champs partiels
k6 run -e RATE=50 -e DURATION=60s load/webhook.js              # valeurs d'exemple
```

Remise à zéro entre deux runs :

```bash
curl -X POST localhost:4000/admin/reset
docker compose exec postgres psql -U poc -d poc -c 'TRUNCATE payments, outbox, processed_messages'
docker compose exec redis redis-cli FLUSHALL
```

## Mesures

Le **mock-mail est la source de vérité** de la livraison : il journalise chaque réception avec l'id du message, doublons compris (il ne déduplique pas). Le journal est en mémoire : ne pas redémarrer le mock pendant un run.

La réconciliation compte par **`paymentId`** (un paiement = un courriel attendu, identique dans les 4 configs). Les UUID sont comparés en minuscules.

Par run : messages créés, livrés, perdus, dupliqués ; délai de bout en bout (p50/p95/p99) ; temps de rattrapage après panne ; CPU, mémoire, stockage, écritures PostgreSQL, mémoire Redis.

## Expériences

| ID | Scénario | Configs |
|---|---|---|
| E01 | Charge nominale sans panne | A, B, C, D |
| E02 | Panne du tiers | A, B, C, D |
| E03 | Crash de l'API entre commit et envoi | A, B, C, D |
| E04 | Arrêt ou redémarrage de Redis | C, D |
| E05 | Arrêt puis reprise du relay | D |
| E06 | Crash du relay entre enqueue et marquage | D, avec et sans idempotence |
| E07 | Charge élevée | B, C, D |
| E08 | Journée de lancement : pic + tiers lent qui limite le débit (composite, D26) | à confirmer |

Toutes les expériences tournent avec un tiers réaliste (D27) : latence log-normale à 2 niveaux (D28), limite de débit par seau à jetons, 429 traité comme un échec (D29), échecs aléatoires à 0 par défaut (D30). Réglé par les variables `MOCK_*` (voir `.env.example`, tout à 0 = mock instantané) ou à chaud par `POST /admin/behavior`. Niveaux de latence retenus : rapide p50 15 / p99 100 ms, lent p50 170 / p99 450 ms (bornes de la plage publiée). Valeurs retenues (D41 à D44) : E01 à 2,5 / 16 req/s, E07 à 24 et 60 / 224 et 560 req/s, seau à 24 / 224 req/s (tiers lent / rapide), tiers lent pour E02 à E06.

Volume, durées, répétitions, hypothèses chiffrées et grille de complexité : figés dans `docs/POC_CANVAS.md` (D76). 132 runs officiels, 3 répétitions par combinaison.

## Ordre de construction

1. Compose (PostgreSQL, Redis) et migration.
2. `config.ts`, `db.ts`, puis mock-mail.
3. Config A et réconciliation : prouver que le banc détecte les pertes.
4. Config B.
5. Config C.
6. Config D (relay et worker idempotent).
7. Observabilité et scripts de panne.
8. k6, campagne, analyse, ADR.

## Points de vigilance

- La déduplication par `jobId` ne vaut que tant que le job existe dans Redis (attention à `removeOnComplete`). Elle ne remplace pas l'idempotence du worker.
- Un crash entre l'envoi et l'insertion dans `processed_messages` peut encore produire un doublon : livraison **au moins une fois**, à mesurer.
- En D, une ligne `published` dont le job disparaît de Redis ne sera pas reprise si le relay ne lit que `pending`.
- Workers BullMQ : `maxRetriesPerRequest: null` sur la connexion ; Redis en `noeviction`.
- Décision : pas de `--maxmemory` sur Redis. `noeviction` reste donc inactif, et à 256 Mo le conteneur est tué par Docker (OOM kill) au lieu de refuser les écritures. Ce cas est mesuré comme un crash de Redis (pertinent pour E07).
- Redis coupé : `ioredis` peut mettre les commandes en attente au lieu d'échouer. Rendre ce comportement explicite (surtout en C).
- Mettre un timeout sur l'appel au tiers, en particulier quand une ligne est verrouillée (B).
- En B, un lot est une seule transaction : un crash du worker avant le COMMIT renvoie toutes les lignes déjà envoyées du lot (jusqu'à `OUTBOX_BATCH_SIZE` doublons). À mesurer (E03-like côté worker).
- `ROLE=outbox-worker` refuse de démarrer hors `DELIVERY_MODE=outbox` : en D, c'est le relay qui lit les `pending`.
- Connexion Redis du producteur (`src/queue.ts`) : `enableOfflineQueue: false`, donc elle doit être **prête avant le premier `add()`**. Sinon l'initialisation de BullMQ échoue et tous les `add()` suivants aussi. L'API en C attend Redis au démarrage et s'arrête s'il est injoignable.
- C : `queue.add()` en échec est loggé (`queue.add échoué, courriel perdu`) et le webhook répond quand même 200. Voulu.
- `openMailQueue()` renvoie un handle dont `close()` ferme la file **et** la connexion : BullMQ ne ferme pas une connexion ioredis fournie, et le processus ne s'arrêterait jamais.
- D, crash du relay entre `queue.add()` et COMMIT : le worker qui a déjà envoyé attend le verrou de la ligne, puis la marque `sent` après le ROLLBACK. Le relay ne la republie donc pas. Un doublon n'apparaît que si une ligne repasse `pending` alors que son job a quitté Redis (rétention). C'est ce cas que `IDEMPOTENCY` couvre.
- D : le relay ne lit que `pending` (décision). Une ligne `published` dont le job a disparu de Redis n'est pas reprise : E04 se joue avec et sans AOF (`REDIS_ARGS`).
- E06 a deux variantes (`E06_FAULT=crash|lost`, D54). Le crash du relay ne produit aucun doublon, même avec `BULL_KEEP_JOBS=0` (C09) ; la réponse perdue du tiers en produit même avec idempotence, car `processed_messages` n'est écrit qu'après un envoi réussi.
- `infra/run.sh` supprime le volume Redis avant chaque run (I33) : sinon Redis recharge au redémarrage (E04) les données d'un run précédent.
- Métriques : les jauges qui lisent PostgreSQL ou Redis sont calculées à la collecte ; une source injoignable garde la dernière valeur et incrémente `poc_metrics_collect_errors_total`. Ne pas instrumenter `src/mail/client.ts` lui-même (A doit rester sans trace, D78) : utiliser `sendMailObserved` dans les workers.
- `FAULT_RELAY_CRASH_AFTER_ADD=1` (test seulement, hors `config.ts`) : le relay s'arrête net après les `add()` du premier lot, avant le COMMIT. Sert à E06.
- Idempotence : la vérification `processed_messages` précède l'envoi. Deux jobs du même message traités en parallèle peuvent encore passer tous les deux : au moins une fois.
- Formule du backoff BullMQ 6 vérifiée dans `node_modules` : `2^(attemptsMade - 1) × delay`, identique à `backoffDelayMs` (B).

## Décisions ouvertes

- Valeurs du relay (intervalle, lot) et de la rétention (`BULL_KEEP_JOBS`) : le principe est tranché.
- Valeurs de la politique de retry (le principe est tranché : voir `docs/DECISIONS_DE_CONCEPTION.md`, D05).
- Gel du protocole en cours (D55 à D71) : périmètre E01 à E07, 3 répétitions, graine variable, marges D63, seuils métier D67, H3 et H6 reformulées, grille de complexité D70 ; disjoncteur et contraintes de schéma hors POC (D71). Calibrage terminé, protocole figé (D76), campagne officielle faite le 2026-12-04 (132 runs valides, `RESULTATS.md`), ADR écrit (`ADR.md`, D83). Étape 8 terminée.
- Branche suivante : E08 (journée de lancement, H9) et l'idempotence (variantes `jobId`, rejeu manuel, clé côté tiers, E04 renforcé).
