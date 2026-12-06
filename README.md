# POC : Outbox + Relay + BullMQ

Preuve de concept sur la livraison d'un courriel de confirmation après un paiement : **qu'apporte la combinaison Outbox + relay + BullMQ par rapport à l'Outbox seule, et à quel coût ?**

## La réponse en bref

- **L'Outbox seule garantit déjà le courriel** : aucune perte mesurée dans les pannes testées, parce que le message est écrit dans la même transaction que le paiement.
- **BullMQ n'ajoute que du débit**, et ce débit vient du parallélisme : l'Outbox avec 10 workers livre autant.
- **La combinaison coûte plus** en mémoire, en écritures PostgreSQL et en complexité. Son seul avantage propre mesuré est une mémoire bien plus basse que 10 workers Outbox à très forte charge.
- **Décision (ADR-001)** : l'Outbox par défaut, avec quelques workers ; Outbox + relay + BullMQ seulement sous conditions observables.

Campagne officielle du 2026-12-04 : 132 runs, protocole figé avant les mesures. Détail : [`docs/RESULTATS.md`](docs/RESULTATS.md), décision : [`docs/ADR.md`](docs/ADR.md).

## Les configurations comparées

![Comportement de chaque configuration en cas d'échec d'envoi](docs/img/options-echec.svg)

| Config | `DELIVERY_MODE` | Fonctionnement | Résultat |
|---|---|---|---|
| A | `fire_and_forget` | Appel direct au tiers après le COMMIT, erreur avalée | Perd tout pendant une panne du tiers |
| B | `outbox` | Paiement + ligne outbox dans la même transaction ; un worker lit l'outbox et envoie | Aucune perte ; débit limité à un worker |
| B×N | `outbox`, `OUTBOX_WORKERS=N` | B avec N workers | Débit de D à N = 10 ; mémoire élevée à forte charge |
| C | `bullmq` | `queue.add()` dans Redis après le COMMIT | Perd les courriels quand Redis tombe |
| D | `outbox_relay_bullmq` | Comme B côté API ; un relay publie l'outbox dans BullMQ ; un worker BullMQ envoie | Aucune perte ; même débit que B×10 ; plus coûteux et plus complexe que B |

Un seul code applicatif : seule la stratégie de livraison change (`src/delivery/`).

## Lire la documentation

Du plus court au plus détaillé :

1. [`docs/ADR.md`](docs/ADR.md) : la décision, les options comparées, les conséquences.
2. [`docs/RESULTATS.md`](docs/RESULTATS.md) : verdicts des hypothèses et chiffres de la campagne officielle.
3. [`docs/POC_CANVAS.md`](docs/POC_CANVAS.md) : le protocole figé (hypothèses, critères, paramètres, limites).
4. [`docs/GLOSSAIRE.md`](docs/GLOSSAIRE.md) : les termes et les identifiants employés partout.

Pour aller plus loin :

| Document | Contenu |
|---|---|
| [`SCENARIO_MOTIVATION.md`](docs/SCENARIO_MOTIVATION.md) | Le récit : journée de lancement, coût d'une perte |
| [`POURQUOI_OUTBOX.md`](docs/POURQUOI_OUTBOX.md) | Le problème du dual write et le patron Outbox |
| [`INVARIANTS.md`](docs/INVARIANTS.md) | L'invariant non négociable et les propriétés à préserver |
| [`TACTIQUES_RESILIENCE.md`](docs/TACTIQUES_RESILIENCE.md) | Tactiques de disponibilité et scénarios d'attributs de qualité (E01 à E08) |
| [`HYPOTHESES_ASSUMPTIONS.md`](docs/HYPOTHESES_ASSUMPTIONS.md) | Brouillon de travail des hypothèses (la version figée est le canvas) |
| [`METHODOLOGIE.md`](docs/METHODOLOGIE.md) | Démarche : étapes, décisions, protocole de run |
| [`CALIBRAGE.md`](docs/CALIBRAGE.md) | Calibrage avant le gel (ce ne sont pas des résultats) |
| [`GRILLE_COMPLEXITE.md`](docs/GRILLE_COMPLEXITE.md) | Décompte de la grille de complexité (H8) |
| [`DECISIONS_DE_CONCEPTION.md`](docs/DECISIONS_DE_CONCEPTION.md) | Registre complet : décisions (D), choix d'implémentation (I), constats (C) |

`CLAUDE.md` contient les consignes de travail de l'agent de développement ; il décrit aussi les commandes en détail.

## La ligne de commande `./poc`

```bash
./poc up D --obs        # démarrer une configuration (A, B, Bx10, C ou D), avec Grafana
./poc check             # santé des services et trois courriels témoins livrés
./poc tiers lent        # fournisseur lent (p50 170 ms, limite 24/s)
./poc chaos 10          # fournisseur en panne 10 s
./poc pay --n 20        # envoyer 20 paiements
./poc reconcile         # pertes, doublons, délais
./poc down              # tout arrêter
```

`./poc help` liste toutes les commandes. Pour rejouer les mesures : `./poc run <E01…E07> --config <X>` (un run avec les paramètres du protocole), `./poc campaign 1…4` (campagne officielle), `./poc analyse` et `./poc figures` ; détail dans l'annexe C de [`docs/ADR.md`](docs/ADR.md).

## Lancer le banc

Prérequis : Docker (Docker Desktop sur macOS), Node.js 24, `npm`. La charge (k6) tourne dans un conteneur.

```bash
npm install
cp .env.example .env                      # ajuster POSTGRES_PORT / DATABASE_URL si 5432 est pris
export DELIVERY_MODE=outbox               # fire_and_forget | outbox | bullmq | outbox_relay_bullmq
COMPOSE_PROFILES=$DELIVERY_MODE docker compose up -d --build --wait
```

Un run d'expérience (il **vide les tables et Redis**) :

```bash
EXPERIMENT=E02 DELIVERY_MODE=outbox RATE=2.5 DURATION=60s \
  FAULT_AT_S=20 DOWN_S=10 SETTLE_TIMEOUT_S=180 ./infra/run.sh
```

Il produit un dossier `results/<date>_<expérience>_<config>_r<n>/` (contexte, mesures, journaux, `summary.txt`).

Campagne officielle et analyse :

```bash
SESSION=1 ./infra/campaign.sh             # sessions 1 à 4, 132 runs au total ; DRY_RUN=1 pour lister
node infra/official-analysis.mjs results/official_s*/runs.txt > analyse.md
```

Observabilité (hors mesures) : `COMPOSE_PROFILES=$DELIVERY_MODE,observability docker compose up -d`, puis Grafana sur http://localhost:3001 (tableau « POC Outbox : livraison du courriel »).

## Stack

Node.js 24 + TypeScript, PostgreSQL 16, Redis 7, BullMQ 6, Docker Compose, k6, Prometheus et Grafana. Pas de tests automatisés : `npm run typecheck` et les scripts de preuve `infra/check-step*.sh`.
