# Tactiques de résilience

Le POC compare **des combinaisons de tactiques de résilience** appliquées à un même point fragile : l'envoi du courriel de confirmation après le paiement.

Les tactiques suivent le catalogue des tactiques de disponibilité de Bass, Clements et Kazman (*Software Architecture in Practice*), complété par des patrons de messagerie. Les noms sont à adapter au référentiel du cours si besoin.

## 1. Tactiques présentes dans le POC

### Détecter les pannes

| Tactique | Dans le POC | Configs | Référence |
|---|---|---|---|
| **Timeout** | `MAIL_TIMEOUT_MS` sur l'appel au tiers | toutes | D06, `src/mail/client.ts` |
| **Détection d'exception** | `MailError` sur un 503, une erreur réseau ou un timeout | toutes | `src/mail/client.ts` |
| **Ping/echo, surveillance** | Healthchecks Compose (`/health`, `pg_isready`, `redis-cli ping`) | infra | I17, `docker-compose.yml` |
| **Surveillance d'état** | La réconciliation compare ce qui devait partir et ce qui est arrivé (banc). Côté système, des métriques Prometheus (D77) : âge de la plus vieille ligne `pending`, lignes `published` dont le job a disparu de Redis (faille H2), lignes `failed`, jobs BullMQ par état, envois au tiers par résultat. A n'en a aucune (D78) | banc ; B, C, D | `src/analysis/reconcile.ts`, `src/metrics*.ts` |

### Prévenir les pannes

| Tactique | Dans le POC | Configs | Référence |
|---|---|---|---|
| **Transactions** | Paiement et ligne outbox dans **la même transaction**. C'est le cœur de l'outbox et de l'invariant non négociable | B, D | `src/domain/payment.ts`, `INVARIANTS.md` |
| **Retrait du service** | Un processus refuse de démarrer dans un état incohérent : `outbox-worker` hors mode B, `relay` hors mode D, l'API en C sans Redis | B, C, D | I09, I12 |

### Se remettre des pannes

| Tactique | Dans le POC | Configs | Référence |
|---|---|---|---|
| **Retry** avec backoff exponentiel | `RETRY_MAX_ATTEMPTS`, `RETRY_BACKOFF_BASE_MS`, la même politique pour les trois | B, C, D | D05, `src/worker/retry.ts`, `src/queue.ts` |
| **Rollback** | Le relay annule son lot si Redis est coupé, et les lignes restent `pending` | D | `src/relay/relay.ts` |
| **Ignorer le comportement fautif / mise à l'écart** | Statut `failed` après N tentatives, l'équivalent d'une *dead-letter queue* | B, C, D | D05 |
| **Resynchronisation d'état / checkpoint** | Persistance AOF de Redis, en paramètre de E04 | C, D | D24 |
| **Arrêt propre** | Le SIGTERM est géré : les lots et les jobs en cours se terminent | toutes | I16 |

### Tactiques venant des patrons de messagerie

| Tactique | Dans le POC | Configs | Référence |
|---|---|---|---|
| **Store-and-forward**, file durable | L'outbox (PostgreSQL) et la file BullMQ (Redis) | B, C, D | `POURQUOI_OUTBOX.md` |
| **Producteur idempotent** | `jobId = outbox.id` : BullMQ ignore un job déjà présent | D | D14, `src/relay/relay.ts` |
| **Récepteur idempotent** | `processed_messages`, désactivable | D | D15, `src/worker/bull-worker.ts` |

## 2. Ce que chaque configuration combine

| Config | Combinaison de tactiques | Ce qui manque |
|---|---|---|
| A | Timeout et détection d'exception seulement | **Aucune reprise** : l'erreur est avalée |
| B | Transaction, store-and-forward, retry, mise à l'écart | Le parallélisme |
| C | Store-and-forward et retry **après** le commit | **Aucune transaction** entre le paiement et la file |
| D | Tout ce que fait B, plus le parallélisme BullMQ, le producteur idempotent et le récepteur idempotent | Un composant de plus (Redis), dont la persistance devient critique |

**Lecture.** La tactique décisive contre la perte de messages est la **transaction** : B l'apporte déjà, et C ne l'a pas. D ajoute des tactiques de **performance** (parallélisme) et de **reprise** (idempotence). C'est l'angle du professeur : la question n'est pas « Outbox ou BullMQ », mais « ce que D ajoute à B vaut-il son coût ? ».

## 3. Tactiques absentes

| Tactique | État | Remarque |
|---|---|---|
| **Disjoncteur (circuit breaker)** | absent | Pendant une panne du tiers, les workers continuent de l'appeler : 286 refus 503 en 10 s lors d'un run de calibrage E02. Ce serait une amélioration naturelle. Cité comme amélioration hors POC (D71) |
| **Redémarrage automatique** | désactivé exprès (`restart: "no"`) | Pour que les crashs restent visibles. En production, on ajouterait `restart: unless-stopped` |
| **Redondance** (active ou passive) | absente | Hors contexte : un seul VPS (A1) |
| **Cloisonnement (bulkhead)**, limitation de débit | absents | Pertinent pour E07 et E08 : face aux 429 du tiers, un limiteur côté émetteur (BullMQ en propose un) éviterait des refus. Non prévu |
| **Jitter sur le backoff** | absent | Sans jitter, les retries refusés repartent ensemble. En E04, la cascade de 429 de D se rejoue à l'identique d'un run à l'autre (C08) |
| **Retraitement des `failed`** | absent | Une ligne `failed` est définitive ; il n'y a pas d'outil pour la rejouer |
| **Heartbeat des workers** | absent | Un worker B ou un relay bloqué ne serait pas détecté. BullMQ a son propre mécanisme pour les jobs bloqués (« stalled ») |

## 4. Scénarios d'attributs de qualité

Chaque expérience est un scénario de disponibilité (ou de performance pour E07). Les seuils « à calibrer » viennent de `HYPOTHESES_ASSUMPTIONS.md` et seront figés dans `POC_CANVAS.md`.

### E01 : Charge nominale sans panne

| Élément | Valeur |
|---|---|
| Source | Le fournisseur de paiement (webhooks) |
| Stimulus | `RATE` webhooks par seconde pendant `DURATION` |
| Artefact | La chaîne complète : API, livraison, tiers |
| Environnement | Fonctionnement normal |
| Réponse | Chaque paiement est enregistré et son courriel livré |
| Mesure | 0 perte ; latence p95 ≤ seuil (à calibrer) ; CPU, mémoire et écritures PostgreSQL par message (H5, H7) |
| Configs | A, B, C, D |

### E02 : Panne du tiers

| Élément | Valeur |
|---|---|
| Source | Le fournisseur de courriel |
| Stimulus | Indisponible pendant `DOWN_S` secondes (503 immédiat, D02) |
| Artefact | La livraison du courriel |
| Environnement | Charge nominale |
| Réponse | Les messages sont conservés et retentés, puis livrés au retour du fournisseur |
| Mesure | 0 perte (B, D) ; temps de rattrapage ≤ seuil (à calibrer) ; doublons ≤ seuil (H1, H4) |
| Tactiques mises à l'épreuve | Retry, backoff, store-and-forward ; A n'en a aucune |
| Configs | A, B, C, D |

### E03 : Crash de l'API entre le commit et l'envoi

| Élément | Valeur |
|---|---|
| Source | Interne : le processus de l'API |
| Stimulus | Arrêt brutal juste après le COMMIT d'un paiement (SIGUSR2, I21), redémarrage après `RESTART_AFTER_S` |
| Artefact | L'API et la livraison des paiements déjà commités |
| Environnement | Charge nominale |
| Réponse | Tout paiement commité est livré, même s'il l'a été juste avant le crash |
| Mesure | 0 perte parmi les paiements commités (B, D). Les requêtes reçues pendant l'arrêt échouent sans créer de paiement : elles ne sont pas comptées comme perdues (H1) |
| Tactiques mises à l'épreuve | Transaction ; A et C ne l'ont pas |
| Configs | A, B, C, D |

### E04 : Arrêt ou redémarrage de Redis

| Élément | Valeur |
|---|---|
| Source | Infrastructure : Redis |
| Stimulus | Indisponible pendant `DOWN_S` secondes (`REDIS_FAULT=stop\|kill`), sans persistance ou avec AOF (D24) |
| Artefact | La file BullMQ |
| Environnement | Charge plus élevée que la charge nominale (24 req/s avec le tiers lent, D52), pour avoir **des jobs en attente dans Redis** au moment de la panne (sinon le scénario ne teste rien, voir C05) |
| Réponse | C : pertes attendues (faiblesse voulue). D : les lignes `pending` attendent le retour de Redis ; les jobs `published` perdus ne sont pas repris (D17) |
| Mesure | Pertes selon la persistance (H2) ; temps de rattrapage ; refus 429 pendant le rattrapage (C08). Attente de résorption de 600 s (D53) |
| Tactiques mises à l'épreuve | Rollback (relay), checkpoint (AOF) |
| Configs | C, D |

### E05 : Arrêt puis reprise du relay

| Élément | Valeur |
|---|---|
| Source | Interne : le processus relay |
| Stimulus | Arrêté pendant `DOWN_S` secondes |
| Artefact | Le relay et l'outbox |
| Environnement | Charge nominale |
| Réponse | Le retard s'accumule dans l'outbox, puis il est publié au redémarrage du relay |
| Mesure | 0 perte ; temps de rattrapage ≤ seuil (à calibrer) ; nombre maximal de lignes `pending` |
| Tactiques mises à l'épreuve | Store-and-forward (outbox) |
| Configs | D |

### E06 : Crash du relay entre l'enqueue et le marquage

| Élément | Valeur |
|---|---|
| Source | Interne : le processus relay |
| Stimulus | Variante « crash » : arrêt brutal après les `queue.add()` d'un lot, avant le COMMIT (SIGUSR2, I21). Variante « réponse perdue » (D54) : le tiers envoie le courriel mais sa réponse se perd (`MOCK_ACCEPT_LOST_P=0.05`) |
| Artefact | Le relay, la file, le worker |
| Environnement | Charge nominale ; `IDEMPOTENCY=on\|off` ; rétention `BULL_KEEP_JOBS` |
| Réponse | Les lignes non marquées sont republiées avec le même `jobId` ; aucun envoi en double |
| Mesure | 0 perte ; doublons avec et sans idempotence (H3). La variante « crash » ne produit aucun doublon, même avec une rétention nulle (C01, C09). Dans la variante « réponse perdue », des doublons sont attendus même avec idempotence (envoi fait, marquage absent) : c'est la limite du « au moins une fois » |
| Tactiques mises à l'épreuve | Producteur idempotent, récepteur idempotent |
| Configs | D |

### E07 : Charge élevée

| Élément | Valeur |
|---|---|
| Source | Le fournisseur de paiement |
| Stimulus | Un débit de webhooks élevé (à calibrer) |
| Artefact | La chaîne complète |
| Environnement | Surcharge |
| Réponse | Le débit de livraison suit la charge, et le retard reste borné |
| Mesure | Débit soutenu (H6) ; latence p95 ; CPU, mémoire, écritures PostgreSQL (H7) ; mémoire Redis sous 256 Mo sans OOM kill (D04) |
| Tactiques mises à l'épreuve | Parallélisme (D) contre lots séquentiels (B) |
| Configs | B, C, D |

### E08 : Journée de lancement (composite)

Récit : `SCENARIO_MOTIVATION.md`. Seule expérience qui combine plusieurs conditions (exception à A8, D26). Contenu exact à définir.

| Élément | Valeur |
|---|---|
| Source | Le fournisseur de paiement (pic) et le fournisseur de courriel (lenteur, limite de débit) |
| Stimulus | Une charge en rampe jusqu'à un pic (à calibrer) ; le tiers répond lentement et renvoie 429 au-delà d'un débit (à calibrer) |
| Artefact | La chaîne complète |
| Environnement | Surcharge, avec un tiers dégradé |
| Réponse | Aucun paiement ne perd son courriel ; le retard se résorbe après le pic |
| Mesure | Pertes, doublons, refus 429, retard maximal et temps de résorption, ressources (H1, H6, H7, H9) |
| Tactiques mises à l'épreuve | Retry et backoff face à la limite de débit ; parallélisme (D) contre lots séquentiels (B) |
| Configs | A, B, C, D (à confirmer) |
