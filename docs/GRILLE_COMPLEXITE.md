# Grille de complexité : décompte (H8)

> Critères fixés avant les mesures (`POC_CANVAS.md`, § 8, D70). Décompte fait le 2026-12-04 sur le code de la campagne officielle (commit `c6ebad3`). Les critères 3 et 6 demandent un jugement : les valeurs ci-dessous ont été validées (D82).

**Règle.** H8 est confirmée si D dépasse B sur au moins 4 critères sur 6. A, C et B×10 sont rapportés à titre indicatif.

| Critère | A | B | B×10 | C | D | D dépasse B |
|---|---|---|---|---|---|---|
| 1. Processus à exploiter | 1 | 2 | 11 | 2 | 3 | oui |
| 2. Composants avec état | 1 | 1 | 1 | 2 | 2 | oui |
| 3. Modes de panne propres | 0 | 0 | 0 | 1 | 3 | oui |
| 4. Paramètres à régler | 1 | 5 | 5 | 6 | 9 | oui |
| 5. Code propre (lignes) | 17 | 123 | 123 | 166 | 248 | oui |
| 6. Réglages d'exploitation | – | 2 | 2 | 3 | 4 | oui |

**Verdict H8 : confirmée** (6 critères sur 6). Le verdict ne dépend pas des deux critères de jugement : D dépasse déjà B sur les 4 critères mesurés directement.

## Détail

**1. Processus à exploiter** : conteneurs applicatifs du profil Compose, mock-mail exclu.
- A : api. B : api, outbox-worker. B×10 : api et 10 outbox-worker. C : api, bull-worker. D : api, relay, bull-worker.

**2. Composants avec état** : PostgreSQL pour tous ; Redis en plus pour C et D.

**3. Modes de panne propres** : expériences E02 à E06 dont le résultat (pertes, doublons ou rattrapage) dépend d'un composant que la configuration ajoute. E02 (tiers) et E03 (API) touchent des composants communs.
- C : E04 (Redis). D : E04 (Redis), E05 (relay arrêté), E06 (crash du relay).

**4. Paramètres à régler** : variables d'environnement lues par le chemin de livraison. `DELIVERY_MODE`, les URL et `METRICS_PORT` (communs) ne sont pas comptés.
- A : `MAIL_TIMEOUT_MS`.
- B : `MAIL_TIMEOUT_MS`, `OUTBOX_POLL_INTERVAL_MS`, `OUTBOX_BATCH_SIZE`, `RETRY_MAX_ATTEMPTS`, `RETRY_BACKOFF_BASE_MS`. B×10 : les mêmes, plus le nombre de répliques (réglage de déploiement, non compté).
- C : `MAIL_TIMEOUT_MS`, `RETRY_MAX_ATTEMPTS`, `RETRY_BACKOFF_BASE_MS`, `BULL_CONCURRENCY`, `BULL_KEEP_JOBS`, `REDIS_URL`.
- D : ceux de C, plus `RELAY_POLL_INTERVAL_MS`, `RELAY_BATCH_SIZE`, `IDEMPOTENCY`.

**5. Code propre** : lignes hors commentaires et lignes vides des fichiers de `src/delivery/`, `src/worker/`, `src/relay/` et `src/queue.ts` utilisés par la configuration (instrumentation D77 comprise).
- A : `delivery/fire-and-forget.ts` (17).
- B : `delivery/outbox.ts` (18), `worker/outbox-worker.ts` (98), `worker/retry.ts` (7).
- C : `delivery/bullmq.ts` (30), `worker/bull-worker.ts` (84), `queue.ts` (52).
- D : `delivery/outbox-relay-bullmq.ts` (6), `delivery/outbox.ts` (18), `relay/relay.ts` (88), `worker/bull-worker.ts` (84), `queue.ts` (52).

**6. Réglages d'exploitation** requis pour tenir l'invariant.
- B : surveiller le retard de l'outbox ; rejouer les lignes `failed`.
- C : persistance Redis ; surveiller la file ; rejouer les jobs `failed`. Même ainsi, C ne tient pas l'invariant (pertes au `queue.add`, C10).
- D : persistance Redis (D72) ; surveiller le retard ; détecter les lignes `published` orphelines (faille H2, I35) et les remettre en `pending` à la main ; rejouer les lignes `failed`.
- A : sans objet (aucune reprise possible).
