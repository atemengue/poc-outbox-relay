# ADR-001 — Transactional Outbox vs Outbox + Relay + Job Queue (BullMQ) for Payment Confirmation Emails

| | |
|---|---|
| **Status** | Accepted — 2026-12-04 |
| **Décision** | **ADOPT OUTBOX** (avec N workers) — Outbox + Relay + file de jobs (BullMQ) **seulement sous conditions** |
| **Auteur** | Régis ATEMENGUE |
| **Preuves** | Sessions de la campagne officielle `results/official_s1..s4_<date>/` (runs valides, rapport) ; résumés des 132 runs dans `results/<date>_<expérience>_<config>_r<n>/` (voir `results/README.md`) ; analyse `results/official_analysis.md` ; figures `docs/img/` ; protocole figé `docs/POC_CANVAS.md` ; code dans `src/delivery/`, `src/worker/`, `src/relay/` |

Ce document résume le travail effectué pour ce POC : le raisonnement de départ, ce qui a été construit, comment les mesures ont été faites, ce qu'elles montrent, comment elles ont été interprétées, et la décision qui en découle. Chaque chiffre renvoie à `docs/RESULTATS.md`, qui cite les dossiers de runs.

---

## Résumé

**Question.** Après un paiement, le courriel de confirmation part vers un fournisseur tiers. Si le fournisseur est en panne et que l'erreur est absorbée, le courriel est perdu sans trace. Trois mécanismes de livraison fiable sont candidats : une **Outbox seule** (B), une **file de jobs BullMQ seule** (C), et leur combinaison **Outbox + Relay + BullMQ** (D). La question : *qu'apporte chacun en fiabilité, en temps de rattrapage et en débit, et à quel coût (ressources, complexité) ? En particulier, la combinaison D justifie-t-elle son coût par rapport à B ?*

**Démarche.** Quatre mécanismes ont été implémentés sur un seul code, où seule la stratégie de livraison change (A appel direct, B Outbox, C BullMQ seul, D Outbox + Relay + BullMQ), plus B×10 (B avec 10 workers) pour comparer à parallélisme égal. Ils ont été soumis aux mêmes sept expériences de charge et de panne, avec un fournisseur simulé réaliste (latence, limite de débit). Le protocole, les hypothèses et leurs seuils ont été figés avant les mesures officielles. 132 runs, 3 répétitions par combinaison, tous valides.

**Ce que disent les mesures.**

| Hypothèse | Verdict |
|---|---|
| H1 — B et D ne perdent aucun courriel dans les pannes testées | **Supportée** : 0 perte sur E02 à E06 ; A perd 25 courriels par panne du tiers, C jusqu'à 187 quand Redis tombe |
| H2 — Sans persistance Redis, D perd les jobs présents au moment du kill | **Rejetée** : 0 perte, les jobs présents étaient en cours de traitement, pas en attente |
| H3 — Les doublons suivent les réponses perdues, l'idempotence ne les réduit pas | **Supportée** (reformulée après calibrage) |
| H4 — D rattrape plus vite que B après une panne du tiers | **Supportée** : 7,8 s contre 10,1 s ; mais B×10 fait aussi bien (8,0 s) |
| H5 — B et D ajoutent 250 à 1 000 ms de latence nominale | **Supportée** : D +267 à +277 ms, B +394 à +663 ms |
| H6a / H6b — D livre plus que B, mais pas plus que B×10 | **Supportées** (reformulées après calibrage) : D ≈ 5 × B ; D = B×10 à 2 % près |
| H7 — D coûte plus que B (mémoire, WAL) | **Supportée** : +75 à +258 % de mémoire, +27 à +92 % de WAL |
| H8 — D est plus complexe que B | **Supportée** : 6 critères sur 6 |

L'invariant (aucun paiement commité ne perd son courriel sans trace) n'a jamais été violé par B ni par D dans les pannes testées.

**Décision. ADOPT OUTBOX**, avec un petit nombre de workers réglé sur le débit visé. L'invariant est tenu par la transaction de l'outbox, que B et D partagent ; le seul gain mesuré de D est le débit, et il vient du parallélisme, que B obtient aussi avec plusieurs workers. D n'est retenu que sous des conditions observables (§10).

**Limites principales.** Un seul hôte (portable, VM Docker Desktop) ; B×N mesuré seulement à N = 1 et 10 ; H2 rejetée à une seule charge ; aucun scénario où l'idempotence de D sert ; trois hypothèses reformulées après le calibrage ; correspondance hypothèses → décision non fixée avant les mesures.

---

## 1. Context

### 1.1 Le système

Une plateforme e-learning sur un seul VPS. Quand un paiement réussit, le fournisseur de paiement envoie un webhook :

| Étape | Ce qui se passe |
|---|---|
| Webhook de paiement | L'API reçoit `POST /webhooks/payment` |
| Achat enregistré | Le paiement est commité dans PostgreSQL |
| Accès ouvert | L'accès au cours est accordé |
| Courriel | Un courriel contenant le lien du cours part vers un fournisseur tiers |

Si le courriel se perd, l'accès est bien ouvert, mais le client n'en sait rien : il n'a ni confirmation ni lien vers son cours. Il le retrouvera peut-être en se connectant. Sinon, il écrit au support, demande un remboursement ou conteste le paiement. L'équipe ne l'apprend que par sa plainte, puisque l'erreur a été absorbée sans trace (`SCENARIO_MOTIVATION.md`).

### 1.2 Les contraintes

| Contrainte | Valeur |
|---|---|
| Hébergement | Un seul VPS, supposé de 2 Go de mémoire (A1) |
| Exploitation | Développeur seul ou petite équipe, sans SRE |
| Fournisseur | Lent (p50 170 ms) ou rapide (p50 15 ms), limite de débit (429) : 24 ou 224 req/s |
| Charge | Nominale 2,5 / 16 req/s ; élevée 24 / 224 req/s (50 % de la capacité) et 60 / 560 req/s (125 %) |
| Latence | p95 ≤ 5 s en charge nominale (seuil métier, D67) |
| Rattrapage | ≤ 60 s après la fin d'une panne (seuil métier) |
| Fiabilité | Aucun paiement commité ne perd son courriel sans trace |

**Invariant non négociable** : aucun paiement commité ne perd son courriel sans trace (`INVARIANTS.md`). Un courriel en double est toléré (livraison « au moins une fois », A4).

### 1.3 Le problème

- **Problème** : écrire le paiement puis appeler le tiers, ce sont deux écritures sans transaction commune (dual write) ; une panne entre les deux perd le courriel sans trace.
- **Incertitude** : nous ne savions pas si ajouter une file BullMQ derrière l'Outbox améliore assez le débit et le rattrapage pour compenser le composant supplémentaire (Redis) et sa complexité.
- **Assumption centrale** : nous supposions que D apporte quelque chose que B n'a pas : un débit et un rattrapage meilleurs grâce à BullMQ, sans toucher à la garantie de livraison. C'est cette croyance que le POC expose à la réfutation (H4, H6, H7, H8).

![Le dual write et sa correction par l'outbox](img/dual-write.svg)

---

## 2. Architectural drivers

| Driver | Ce qui compte ici | Mesuré par |
|---|---|---|
| Reliability | Aucun courriel perdu sans trace, quelle que soit la panne | E02 à E06, H1, H2 |
| Availability | Continuer à livrer quand le tiers, l'API, Redis ou le relay tombe, et rattraper | E02 à E05, H4 |
| Performance | Latence nominale ; débit sous forte charge | E01, E07, H5, H6 |
| Consistency | Doublons bornés (au moins une fois) | E06, H3 |
| Resource cost | Mémoire et écritures PostgreSQL sur un petit VPS | E01, E07, H7 |
| Operational complexity | Processus, composants avec état, paramètres, actions d'exploitation | Grille de complexité, H8 |

---

## 3. Options considered

![Les quatre options comparées](img/options.svg)

Le premier schéma montre la chaîne de composants de chaque option ; le second, ce que devient le courriel quand l'envoi échoue. B et D gardent la ligne outbox en base jusqu'à la livraison ; C garde le job dans Redis, mais perd le courriel si Redis est coupé au moment du `queue.add` ; A le perd sans trace.

![Comportement de chaque option en cas d'échec d'envoi](img/options-echec.svg)

### Option A — Appel direct après le commit (implémentée : `src/delivery/fire-and-forget.ts`)

L'API commite le paiement, puis appelle le tiers. Aucune nouvelle tentative ; l'erreur est avalée. Point de comparaison, faible par construction.

### Option B — Outbox seule (implémentée : `src/delivery/outbox.ts`, `src/worker/outbox-worker.ts`)

Le paiement et une ligne outbox sont écrits dans la même transaction. Un worker lit les lignes `pending` (`FOR UPDATE SKIP LOCKED`, lot de 10, polling 500 ms), envoie une à une, puis marque `sent` ou programme une nouvelle tentative.

**Variante B×N** : même code, N workers en parallèle (`OUTBOX_WORKERS=N`), mesurée à N = 10 pour comparer à parallélisme égal avec D.

### Option C — BullMQ seul (implémentée : `src/delivery/bullmq.ts`)

L'API commite le paiement, puis ajoute un job BullMQ dans Redis (`queue.add`). Un worker BullMQ envoie, avec retry et backoff. L'ajout dans Redis est hors transaction. Point de comparaison, faible par construction.

### Option D — Outbox + Relay + BullMQ (implémentée : `src/relay/relay.ts`, `src/worker/bull-worker.ts`)

Comme B côté API. Un relay lit les lignes `pending`, les publie dans BullMQ (`jobId` = id de la ligne), puis les marque `published`. Un worker BullMQ (10 envois simultanés) envoie et marque `sent`, avec une idempotence par `processed_messages`.

**Persistance de Redis (AOF).** Redis garde ses données en mémoire ; sans persistance, un redémarrage efface la file. L'**AOF** (*Append Only File*) est le mode de persistance où Redis ajoute chaque écriture à un journal sur disque, écrit toutes les secondes (`appendfsync everysec`), puis le rejoue au redémarrage : on perd au plus environ une seconde d'écritures. En D, c'est ce qui protège les jobs en attente : sans AOF, une ligne `published` dont le job disparaît avec Redis n'est jamais reprise, puisque le relay ne lit que les `pending` (faille H2). Le POC tourne sans persistance par défaut et mesure E04 dans les deux modes (`REDIS_ARGS="--appendonly yes"`, ou `./poc run E04 --config D --aof`). Coût : une écriture sur disque par seconde, un fichier à compacter, un redémarrage plus lent, et un réglage d'exploitation de plus (grille H8).

### Ce qui est identique entre les options

Seul le mécanisme de livraison change (`DELIVERY_MODE`), et le nombre de workers pour B×10 :

| Règle | Mise en œuvre |
|---|---|
| Même code métier | `recordPayment()` unique ; une stratégie par config dans `src/delivery/` |
| Même politique de retry | 10 tentatives, backoff exponentiel de base 1 s, sans jitter (B, C, D) |
| Mêmes réglages | Timeout 2 s ; lot de 10 ; polling 500 ms (worker B et relay D) ; 10 envois simultanés (C, D, B×10) |
| Mêmes ressources | PostgreSQL 1 CPU / 512 Mo, Redis 0,5 CPU / 256 Mo ; conteneurs applicatifs sans limite |
| Même fournisseur | Même mock-mail, même latence, même limite de débit, même graine par répétition |
| Même charge | k6 à débit constant, paiements tous différents |
| Même mesure | Réconciliation base ↔ mock (le mock est la source de vérité) ; `docker stats` ; WAL PostgreSQL |
| Même observabilité | `/metrics` dans tous les processus, sauf les métriques d'envoi de A (sa faiblesse est de ne rien voir, D78) |

---

## 4. Hypotheses and success measures

Chaque hypothèse précise l'expérience, la mesure et le seuil. **Les hypothèses, les seuils et la règle de comparaison ont été figés avant la campagne officielle (`POC_CANVAS.md`).** H3, H6a et H6b ont été reformulées après le calibrage, avant le gel : leur verdict est un constat confirmé, pas une prédiction vérifiée.

### 4.1 Définitions

- **Perte** : paiement créé jamais reçu par le mock, dans un run rattrapé.
- **Non livré à la fin** : message encore en attente quand l'attente maximale expire ; ce n'est pas une perte.
- **Délai de bout en bout** : création du paiement → première réception par le mock ; p50 et p95 sur les messages des 3 répétitions réunies.
- **Rattrapage** : dernière livraison d'un message créé avant la fin de la panne, moins la fin de la panne.
- **Débit livré** : paiements distincts livrés par seconde sur la seconde moitié de la charge.

### 4.2 Hypothèses

| # | Attribut | Hypothèse | Expérience | Rejetée si |
|---|---|---|---|---|
| H1 | Fiabilité | B et D ne perdent aucun courriel dans les pannes testées (sauf D en E04 sans persistance, qui relève de H2) | E02 à E06 | B ou D perd au moins un courriel |
| H2 | Fiabilité | Sans persistance Redis, D perd les jobs présents au kill ; avec AOF, aucun | E04 | 0 perte sans AOF alors que des lignes étaient `published` au kill ; ou une perte avec AOF |
| H3 | Cohérence | Un crash du relay ne crée pas de doublon ; les doublons suivent les réponses perdues, au plus un par réponse ; l'idempotence ne les réduit pas | E06 | Doublon après un crash ; plus de doublons que de réponses perdues ; ou réduction par l'idempotence |
| H4 | Disponibilité | D rattrape plus vite que B après une panne du tiers | E02 | B aussi rapide ou plus |
| H5 | Performance | B et D ajoutent à C un surcoût de p50 entre 250 et 1 000 ms | E01, deux niveaux | Surcoût hors de cette plage |
| H6a | Performance | D livre plus que B tel que conçu | E07, 4 combinaisons | B aussi bon ou meilleur |
| H6b | Performance | D ne livre pas plus que B×10 | E07, 4 combinaisons | D meilleur que B×10 |
| H7 | Coût | D consomme plus que B en mémoire et en WAL par message | E01, E07 | D pas plus coûteux, ni en mémoire ni en WAL |
| H8 | Complexité | D dépasse B sur au moins 4 critères sur 6 de la grille | Grille | D dépasse B sur 3 critères ou moins |

### 4.3 Règles de verdict

- **Règle de comparaison (D63)** : « X fait mieux que Y » si les étendues des 3 répétitions ne se chevauchent pas **et** si l'écart des moyennes vaut au moins 10 % de la moyenne de Y. Sinon : pas de différence.
- **Seuils métier (D67)** : p95 nominal ≤ 5 s ; rattrapage ≤ 60 s ; doublons ≤ 1 par réponse perdue ; surcoût mémoire de D sur B ≤ 200 Mio.
- **Agrégation (D81)** : H6 et H7 doivent tenir dans toutes les combinaisons ; H2 se juge sur l'ensemble des répétitions.
- Une métrique de **verdict** décide ; une métrique de **diagnostic** (CPU, profondeur de file, refus 429) explique, elle ne décide rien.

### 4.4 Correspondance avec la décision

La correspondance entre les verdicts et la décision n'a pas été fixée avant les mesures : la recommandation a été formulée après les résultats (D83). C'est une limite de la démarche (§9).

Elle s'explique par le point de départ du POC. Aucun des mécanismes n'était encore implémenté : il fallait d'abord les construire pour comprendre comment chacun fonctionne et où il peut échouer. Le POC a donc servi autant à apprendre ces techniques qu'à les comparer. Les critères de comparaison (hypothèses, seuils, règle D63) ont été figés avant la campagne officielle ; seule la façon de passer des verdicts à la décision ne l'a pas été.

---

## 5. Evidence collected : ce qui a été construit et comment on a mesuré

### 5.1 Démarche

1. Le problème, l'invariant et les configurations ont été écrits avant le code (`INVARIANTS.md`).
2. Les configurations ont été construites par étapes, chacune prouvée par un script (`infra/check-step*.sh`). L'étape 3 a d'abord prouvé que le banc **voit** les pertes de A.
3. Un **calibrage** en trois phases (capacité, variance, débits) a fixé les paramètres et corrigé le banc (§5.6). Ses chiffres ne sont jamais cités comme résultats (`CALIBRAGE.md`).
4. Le protocole a été **figé** (`POC_CANVAS.md`), puis la campagne officielle jouée en 4 sessions et analysée par un script écrit avant de voir les résultats des sessions 2 à 4 (`infra/official-analysis.mjs`).

### 5.2 Implémentation

**Pile** : Node.js 24 + TypeScript, PostgreSQL 16, Redis 7, BullMQ 6, Docker Compose, k6 (dans un conteneur), Prometheus et Grafana (hors mesures).

**Banc** :
- **Mock-mail** : fournisseur simulé, source de vérité ; latence log-normale à deux niveaux, seau à jetons (429), réponses perdues en option ; il journalise chaque réception, doublons compris.
- **Pannes injectées** : tiers en panne (503), crash de l'API juste après un COMMIT, Redis tué, relay arrêté, crash du relay entre l'ajout du job et le COMMIT, réponses perdues.
- **`infra/run.sh`** : un run = remise à zéro, charge, panne programmée, attente du rattrapage, collecte (`results/<run>/`).
- **Réconciliation** : compare les paiements créés et les réceptions du mock (pertes, doublons, délais).

### 5.3 Règles d'équité

Voir « Ce qui est identique entre les options » (§3). Exception unique et explicite : B×10 change le nombre de workers (D38, D39).

### 5.4 Invariants

| # | Règle | Vérifié par |
|---|---|---|
| Invariant | Aucun paiement commité ne perd son courriel sans trace | Réconciliation après chaque run |
| L1 | Au moins une fois : les doublons sont possibles, mais mesurés | Journal du mock |
| L2 | Le paiement ne dépend pas du tiers : le commit a lieu même si le tiers ou Redis est en panne | Webhook toujours 200 |
| L3 | Identité stable d'un message d'un essai à l'autre | Journal du mock |
| L4 | Statuts qui n'avancent que dans un sens (garanti par le code seulement) | Statuts finaux |
| L5 | Abandon borné : `failed` après 10 échecs | `check-step*.sh` |
| L6 | Un seul traitement à la fois pour une ligne `pending` | `FOR UPDATE SKIP LOCKED` |
| L7 | Une ligne outbox par paiement (non imposé par le schéma) | Non vérifié directement |

### 5.5 Protocole de mesure

| Exp | Charge | Panne | Configs | Attente max |
|---|---|---|---|---|
| E01 | 2,5 / 16 req/s, 60 s | aucune | A, B, B×10, C, D | 180 s |
| E02 | 2,5 req/s | tiers en panne 10 s, à 20 s | A, B, B×10, C, D | 180 s |
| E03 | 2,5 req/s | crash de l'API après un COMMIT, redémarrage après 3 s | A, B, C, D | 180 s |
| E04 | 24 req/s | Redis tué 5 s ; sans persistance, puis avec AOF | C, D | 600 s |
| E05 | 2,5 req/s | relay arrêté 10 s | D | 180 s |
| E06 | 2,5 req/s | crash du relay ; ou 5 % de réponses perdues ; idempotence on/off | D | 180 s |
| E07 | 24, 60 / 224, 560 req/s | aucune | B, B×10, C, D | 600 s |

**Répétitions** : 3 par combinaison, graine du mock = numéro de répétition ; runs groupés par répétition dans chaque session.

**Validité d'un run** :

| Statut | Condition | Usage |
|---|---|---|
| Valide | Aucun trou de plus de 5 s entre deux relevés ; commit propre ; outils d'observabilité arrêtés | Tout verdict |
| Invalide | Trou de plus de 5 s (veille de la machine, VM suspendue) | Refait automatiquement, deux fois au plus |

Sessions lancées sur secteur, sous `caffeinate`. Résultat : **132 runs valides sur 132**, aucun refait.

### 5.6 Défauts du banc trouvés et corrigés

| Défaut | Effet | Correction |
|---|---|---|
| Volume Redis non vidé entre deux runs | Un ancien `dump.rdb` (1 004 clés) rechargé au redémarrage de Redis, en pleine mesure E04 | Volume supprimé avant chaque run (I33) |
| Suivi du retard arrêté au kill de Redis | Plus aucun relevé après la panne | Boucles d'échantillonnage tolérantes aux erreurs (I33) |
| Attente de fin de run de 180 s en E04 | Des jobs en backoff après une cascade de 429 comptés comme « perdus » en D | Attente de 600 s pour E04 et E07 (D53, D59) |
| Graine du mock fixe, backoff sans jitter | Répétitions quasi identiques, variance sous-estimée | Graine = numéro de répétition (D56) |
| Mise en veille du Mac sur batterie | Quatre runs faussés sans trace visible (jusqu'à 9,5 min de veille) | `caffeinate` + run invalide si trou > 5 s (D73) |
| Condition de H2 lue dans la file au lieu des lignes `published` | Écart avec la définition du canvas | Corrigé dans le script pendant la session 2, sans effet sur le verdict |

**Défaut connu, non corrigé** : le relevé qui sert de condition à H2 précède le kill de 0,8 à 1,2 s ; il ne décrit pas exactement l'état au moment du kill.

### 5.7 Métriques

| Métrique | Source | Rôle | Hypothèse |
|---|---|---|---|
| Pertes, doublons, réponses perdues | Réconciliation, journal du mock | Verdict | H1, H2, H3 |
| Délai de bout en bout p50 / p95 | Paiements et réceptions | Verdict | H5, seuil E01 |
| Rattrapage | Événements de panne et réceptions | Verdict | H4 |
| Débit livré | Relevés du retard (`backlog.jsonl`) | Verdict | H6 |
| Mémoire maximale, WAL par message | `docker stats`, PostgreSQL | Verdict | H7 |
| CPU, refus 429, profondeur de file, lignes `published` au kill | `docker stats`, mock, relevés | Diagnostic | H2, H6, H7 |

---

## 6. Experimental results

Les figures sont générées depuis les runs officiels par `node infra/adr-figures.mjs results/official_s*/runs.txt` (mêmes définitions que l'analyse, `infra/official-lib.mjs`). Les fichiers de chaque run sont dans `results/<date>_<expérience>_<config>_r<n>/` : `context.json` (paramètres, validité), `reconcile.json`, `receptions.json`, `backlog.jsonl`, `stats.jsonl`, `events.jsonl`, `summary.txt`. Détail complet : `RESULTATS.md`.

### 6.1 E02 et E03 — Panne du tiers, crash de l'API (H1)

| Courriels perdus (r1 / r2 / r3) | A | B | B×10 | C | D |
|---|---|---|---|---|---|
| E02, tiers en panne 10 s | 25 / 25 / 25 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 |
| E03, crash de l'API après un COMMIT | 1 / 1 / 1 | 0 / 0 / 0 | – | 1 / 1 / 1 | 0 / 0 / 0 |

![Courriels perdus par panne et par configuration](img/h1-pertes.svg)

**Lecture.** A perd exactement les paiements arrivés pendant la panne (2,5 req/s × 10 s). A et C perdent le paiement commité juste avant le crash, parce que leur envoi a lieu après le COMMIT, en mémoire. B et D l'ont déjà écrit dans l'outbox.

### 6.2 E04 et E05 — Redis tué, relay arrêté (H1, H2)

| Perdus (r1 / r2 / r3) | Sans persistance | AOF |
|---|---|---|
| C | 171 / 165 / 169 | 169 / 171 / 187 |
| D | 0 / 0 / 0 | 0 / 0 / 0 |

| D, E04 | Lignes `published` au relevé avant le kill | Jobs en attente / en cours |
|---|---|---|
| Sans persistance | 12, 12, 0 | 0 / 7 ; 0 / 10 ; 3 / 10 |

E05 (relay arrêté 10 s) : 0 perte, rattrapage en 0,9 à 1,0 s.

**Lecture.** Les pertes de C sont les `queue.add()` refusés pendant la coupure : ces messages n'ont jamais atteint Redis, donc l'AOF ne peut pas les sauver. D ne perd rien, même sans persistance : les jobs présents au kill étaient **en cours** de traitement ; un job en cours termine son envoi et marque sa ligne dans PostgreSQL même si Redis est effacé. Seuls les jobs **en attente** seraient perdus, et à 24 req/s avec 10 envois simultanés il n'y en a presque jamais. La faille reste réelle : elle a été reproduite en calibrage et lors du test de l'observabilité, quand des jobs attendaient.

### 6.3 E06 — Crash du relay, réponses perdues (H3)

| Variante | Doublons (r1, r2, r3) | Réponses perdues |
|---|---|---|
| Crash du relay, idempotence on / off | 0 partout | 0 |
| Réponses perdues 5 %, idempotence on | 10, 6, 6 | 11, 6, 6 |
| Réponses perdues 5 %, idempotence off | 11, 6, 6 | 11, 6, 6 |

**Lecture.** Un crash du relay ne produit aucun doublon : le worker marque la ligne `sent` juste après l'annulation de la transaction du relay. Les doublons viennent des réponses perdues : le courriel est parti, le worker ne le sait pas et réessaie. L'idempotence de D, vérifiée avant l'envoi, n'y peut rien (écart de 4 %, sous la marge de 10 %).

### 6.4 E02 et E05 — Rattrapage (H4)

| Rattrapage (s) | B | B×10 | C | D |
|---|---|---|---|---|
| E02, étendue | 9,7 à 10,3 | 7,8 à 8,2 | 7,7 | 7,6 à 8,0 |
| E05 | – | – | – | 0,9 à 1,0 |

![Rattrapage après une panne du tiers](img/h4-rattrapage.svg)

**Lecture.** D rattrape 22 % plus vite que B, mais B×10 et C font aussi bien que D : l'écart vient du nombre d'envois simultanés. Tous restent bien sous le seuil de 60 s.

### 6.5 E01 — Latence nominale (H5)

| Tiers | A | B | B×10 | C | D |
|---|---|---|---|---|---|
| Lent : p50 / p95 (ms) | 180 / 354 | 846 / 1 234 | 234 / 455 | 183 / 355 | 460 / 736 |
| Rapide : p50 / p95 (ms) | 18 / 61 | 414 / 684 | 127 / 334 | 20 / 62 | 287 / 515 |

![Latence nominale p50 par configuration](img/h5-latence.svg)

**Lecture.** Le polling de l'outbox coûte quelques centaines de millisecondes à B et D, sans effet pour un courriel de confirmation : tous les p95 sont sous 1,3 s, pour un seuil de 5 s.

### 6.6 E07 — Charge élevée (H6, H7)

![Débit livré sous charge élevée](img/h6-debit.svg)

![Mémoire applicative maximale sous charge élevée](img/h7-memoire.svg)

| Débit livré moyen (msg/s) | B | B×10 | C | D |
|---|---|---|---|---|
| Lent, 24 req/s | 5,2 | 24,0 | 23,8 | 23,9 |
| Lent, 60 req/s | 5,3 | 24,0 | 24,0 | 24,1 |
| Rapide, 224 req/s | 41,9 | 222,8 | 221,5 | 217,7 |
| Rapide, 560 req/s | 42,1 | 225,3 | 224,3 | 224,6 |

| Mémoire maximale moyenne (Mio) | B | B×10 | C | D |
|---|---|---|---|---|
| Lent, 24 req/s | 79 | 315 | 160 | 192 |
| Lent, 60 req/s | 99 | 857 | 296 | 354 |
| Rapide, 224 req/s | 200 | 681 | 389 | 395 |
| Rapide, 560 req/s | 208 | 1 919 | 503 | 536 |

WAL par message : B 1,4 à 1,8 Kio ; D 2,0 à 3,2 Kio.

**Lecture.**
1. D livre environ 5 fois plus que B, autant que B×10 : le gain vient du parallélisme.
2. À 125 %, C, D et B×10 plafonnent à la limite du fournisseur (24 et 224/s) : le fournisseur devient le goulot. B (1 worker) ne rattrape pas son retard en 600 s (105 à 129 messages restent en attente avec le tiers lent, 5 319 à 5 513 avec le rapide) : non livrés à la fin, pas perdus.
3. D coûte plus que B partout ; le surcoût dépasse le budget de 200 Mio à 125 % (255 et 328 Mio).
4. B×10 coûte bien plus que D à forte charge (1,9 Gio contre 536 Mio à 560 req/s), et a **abandonné 1 227 messages** (`failed` après 10 tentatives) dans une répétition sur trois à 560 req/s (C14). C et D, au même débit, n'en ont abandonné aucun.

### 6.7 Complexité (H8)

| Critère | B | D |
|---|---|---|
| Processus à exploiter | 2 | 3 |
| Composants avec état | 1 | 2 |
| Modes de panne propres | 0 | 3 |
| Paramètres à régler | 5 | 9 |
| Lignes de code propres | 123 | 248 |
| Réglages d'exploitation | 2 | 4 |

Détail : `GRILLE_COMPLEXITE.md`.

### 6.8 Synthèse des verdicts

| Hypothèse | Verdict |
|---|---|
| H1 — fiabilité | **Supportée** |
| H2 — faille de D sans persistance | **Rejetée** |
| H3 — doublons (reformulée) | **Supportée** |
| H4 — rattrapage | **Supportée** |
| H5 — latence nominale | **Supportée** |
| H6a — D au-dessus de B (reformulée) | **Supportée** |
| H6b — D pas au-dessus de B×10 (reformulée) | **Supportée** |
| H7 — coût | **Supportée** |
| H8 — complexité | **Supportée** |

---

## 7. Analysis

### 7.1 Ce que disent les mesures

- **La garantie vient de la transaction, pas de BullMQ.** B et D ne perdent rien ; A et C, qui écrivent hors de la transaction du paiement, perdent. BullMQ n'ajoute rien à la fiabilité.
- **Le gain de D est le débit, et il vient du parallélisme.** À 10 envois simultanés, B×10 livre et rattrape autant que D, avec une latence plus basse.
- **D coûte plus que B** en mémoire, en écritures (une mise à jour `published` par message) et en complexité.
- **La faille attendue de D ne s'est pas produite à cette charge**, mais elle existe : elle dépend de la profondeur de la file au moment d'une panne de Redis.
- **L'idempotence de D n'a protégé de rien** : les doublons réels viennent des réponses perdues, qu'elle ne couvre pas.
- **À forte charge, D est plus sobre que B×10** et n'a abandonné aucun message : c'est son seul avantage propre mesuré.

### 7.2 Matrice de décision

| Critère | B | B×10 | D | Preuve |
|---|---|---|---|---|
| Fiabilité (pannes testées) | ++ | ++ | ++ | H1 : 0 perte |
| Dépendance à Redis | ++ | ++ | − | D exige Redis persistant et une surveillance des orphelines (H2, C15) |
| Latence nominale | + | ++ | + | E01 : p50 846 / 234 / 460 ms (tiers lent) |
| Débit sous forte charge | −− | ++ | ++ | E07 : 5 / 24 / 24 msg/s (tiers lent) |
| Rattrapage | + | ++ | ++ | E02 : 10,1 / 8,0 / 7,8 s |
| Mémoire à forte charge | ++ | −− | + | E07, 560 req/s : 208 / 1 919 / 536 Mio |
| Écritures PostgreSQL | + | + | − | WAL par message : D +27 à +92 % |
| Robustesse sous saturation | − (retard) | − (1 227 `failed` une fois) | + | E07 à 125 %, C14 |
| Complexité d'exploitation | ++ | + | −− | H8 : D dépasse B sur 6 critères |
| Doublons | + | + | + | H3 : mêmes doublons, idempotence sans effet |

### 7.3 Pourquoi D n'apporte pas plus que B×N

Le débit d'une config est environ le nombre d'envois simultanés divisé par la latence du fournisseur (C06). BullMQ apporte 10 envois simultanés ; 10 workers outbox en apportent autant. Ce qui compte pour l'invariant, c'est que le message soit écrit dans la transaction du paiement : B et D le font de la même façon. Entre l'outbox et le fournisseur, D ajoute un relay et Redis, donc une écriture, un processus et un composant avec état de plus, sans garantie supplémentaire.

### 7.4 Pourquoi D bat B×10 en mémoire

Chaque worker outbox est un processus Node.js complet ; dix workers coûtent dix fois le socle d'un processus, et chacun grossit sous saturation. D obtient ses 10 envois simultanés dans un seul processus (le worker BullMQ). Au-delà d'un certain débit, le coût mémoire de B×N dépasse celui de D : c'est la première condition de passage à D (§10).

---

## 8. Trade-offs

| | Outbox, B×N (retenu) | Outbox + Relay + BullMQ, D (sous conditions) |
|---|---|---|
| **Ce qu'on gagne** | Un seul composant avec état (PostgreSQL, déjà sauvegardé) ; pas de Redis à persister ni à surveiller ; code et paramètres réduits ; latence nominale plus basse avec plusieurs workers ; même fiabilité que D | Même débit que B×10 avec beaucoup moins de mémoire à forte charge ; aucun message abandonné sous saturation dans la campagne ; fonctions de file disponibles (priorités, planification), non mesurées |
| **Ce qu'on paie** | Chaque worker coûte un processus ; la mémoire grimpe avec N et sous saturation ; abandon possible de messages si le fournisseur sature durablement (C14), sans limiteur côté émetteur | Redis à rendre persistant (AOF : écriture disque chaque seconde, fichier à compacter, redémarrage plus lent) et à surveiller (lignes orphelines) ; une écriture de plus par message ; un processus de plus ; plus de paramètres ; une idempotence dont le bénéfice n'a pas été démontré |

---

## 9. Limitations

**Banc d'essai.**
- Un seul hôte : un portable Apple M4 sous Docker Desktop, générateur de charge compris. Seules les comparaisons se transposent, pas les valeurs absolues (A2).
- Fournisseur simulé ; le bruit de l'hôte n'est pas entièrement détecté par le garde-fou de validité (C12).
- Mémoire calibrage et campagne non directement comparables : `/metrics` ajoute environ 6 à 7 Mio par processus (C13).

**Comparaison.**
- B×N mesuré seulement à N = 1 et N = 10 ; le bon N pour un débit donné n'est pas mesuré.
- Backoff sans jitter, aucun limiteur côté émetteur ni disjoncteur, dans toutes les configs (D71).
- Une seule configuration de BullMQ (10 envois simultanés, rétention 1 000).

**Preuves.**
- H2 rejetée à 24 req/s seulement ; la faille n'est pas exclue quand des jobs attendent dans Redis.
- Aucun scénario du banc ne montre un doublon que l'idempotence de D empêche.
- L'abandon de messages par B×10 n'apparaît que dans une répétition sur trois : sa fréquence n'est pas mesurée.
- H3, H6a et H6b ont été reformulées après le calibrage, avant le gel.
- La correspondance hypothèses → décision n'a pas été fixée avant les mesures.

**Conclure sur ce banc d'essai**, pas sur « l'Outbox » ou « BullMQ » en général.

---

## 10. Final decision

**ADOPT OUTBOX** — décision du responsable du projet, 2026-12-04 (D83).

1. **L'invariant est tenu par la transaction de l'outbox.** B ne perd aucun courriel dans les pannes testées, comme D ; BullMQ n'y ajoute rien.
2. **Le gain de D est le débit, et il vient du parallélisme.** B avec plusieurs workers obtient le même débit et le même rattrapage.
3. **D coûte plus** en mémoire, en écritures et en complexité, et rend Redis critique, pour une équipe sans SRE sur un seul VPS.
4. **D garde un avantage réel à très forte charge** : beaucoup moins de mémoire que B×10, et aucun message abandonné sous saturation. Il est donc retenu **sous conditions** :

| Condition de passage à D | Pourquoi D | Comment l'observer |
|---|---|---|
| Le débit soutenu demande tant de workers B que leur mémoire dépasse le budget du VPS | À débit égal, D consomme 3,5 fois moins que B×10 à forte charge | Mémoire des workers ; retard de l'outbox qui grossit malgré l'ajout de workers |
| Des lignes passent `failed` sous saturation malgré un limiteur côté émetteur | D n'a abandonné aucun message sous saturation | Métrique des lignes `failed` |
| Un besoin de fonctions de file : priorités, planification, plusieurs consommateurs | Fournies par BullMQ, non mesurées | Besoin fonctionnel |

Dans ce cas, D tourne **obligatoirement avec Redis persistant (AOF, `appendfsync everysec`)** et une alerte sur les lignes `published` sans job. L'absence de perte sans AOF mesurée en E04 ne dispense pas de la persistance : elle tient à une file vide au moment du kill, pas à une protection (C15).

---

## 11. Consequences

1. **Adopter l'Outbox avec un petit nombre de workers**, réglé sur le débit visé (capacité ≈ workers ÷ latence du fournisseur, C06).
2. **Ajouter un limiteur de débit côté émetteur**, sous la limite du fournisseur, pour éviter l'abandon de messages sous saturation (C14).
3. **Ajouter du jitter au backoff**, pour que les nouvelles tentatives refusées ne repartent pas ensemble (C08).
4. **Surveiller** l'âge du plus vieux `pending` (alerte à 60 s) et les lignes `failed` ; ces métriques existent déjà (`/metrics`).
5. **Outiller le rejeu des lignes `failed`** : aujourd'hui, une ligne `failed` est définitive.
6. **Envisager un disjoncteur** sur l'appel au fournisseur (70 à 81 appels inutiles pendant 10 s de panne en E02), et une clé d'idempotence envoyée au fournisseur s'il la prend en charge (seule parade aux doublons dus aux réponses perdues).
7. **Mesurer ces ajouts avant de les considérer acquis** : rejouer E02 et E07 à 125 % avec le limiteur et le jitter, et vérifier l'absence de `failed` sans perte ni doublon supplémentaire.
8. **Mesurer B×N à d'autres N** (2, 4, 6) pour trouver le point où la mémoire de B×N dépasse celle de D.
9. **Conditions de réévaluation** : la décision serait à revoir si l'une des conditions du §10 apparaît, si un E04 avec des jobs en attente montrait des pertes de D sans AOF trop fréquentes pour être surveillées, ou si l'abandon de messages par B×N persistait avec un limiteur.
10. **Le code de C et D reste dans le dépôt** comme base de comparaison ; la suite (idempotence, E08 « journée de lancement ») se fera sur une branche séparée.

---

## Annexe A — Décisions de protocole

| # | Décision |
|---|---|
| D38, D39 | B mesuré aussi avec 10 workers (B×10), seule exception à « seule la stratégie change » |
| D40 | Critère de capacité : ratio livré / envoyé ≥ 0,98, pente du retard ≤ 2 %, résorption ≤ 5 s |
| D41 à D44 | Débits : E01 à 2,5 / 16 req/s ; E07 à 24, 60 / 224, 560 req/s ; seau à 24 / 224 req/s ; tiers lent pour E02 à E06 |
| D52 | E04 à 24 req/s, pour avoir des jobs dans Redis au moment du kill |
| D53, D59 | Attente de 600 s pour E04 et E07 (traîne de 429) |
| D54, D61 | E06 : crash du relay et réponses perdues à 5 %, idempotence on/off |
| D55 | E08 hors campagne |
| D56, D57, D75 | 3 répétitions partout, graine du mock = numéro de répétition |
| D60 | Charge de 60 s, panne à 20 s, durées de panne 10 s (E02, E05) ou 5 s (E04), redémarrage après 3 s |
| D63 | Règle de comparaison : étendues séparées et écart ≥ 10 % |
| D64 à D67 | Seuils métier ; p95 sur 3 répétitions réunies ; mémoire et WAL pour H7 |
| D68 à D72, D74 | Reformulations (H1, H3, H6) ; grille de complexité ; critère de H5 |
| D73 | Run invalide si trou > 5 s ; `caffeinate` |
| D76 | Gel du protocole avant la campagne officielle |
| D81 | Précisions d'application : base de l'écart, Redis compté pour C et D, agrégation de H2, H6, H7 |

Registre complet, avec les options écartées : `DECISIONS_DE_CONCEPTION.md`.

## Annexe B — Index des runs

| Session | Expériences | Runs | Dossier |
|---|---|---|---|
| 1 | E01, E02 | 45 | `results/official_s1_20261204-131814/` |
| 2 | E03 à E06 | 39 | `results/official_s2_20261204-141619/` |
| 3 | E07 à 50 % | 24 | `results/official_s3_20261204-154553/` |
| 4 | E07 à 125 % | 24 | `results/official_s4_20261204-165339/` |

Chaque dossier de session contient `runs.txt` (les runs valides), `invalid.txt`, `campaign.json` (commit des runs et du canvas) et `report.md`. Pour chaque run officiel, seuls les fichiers de résumé sont versionnés (`context.json`, `reconcile.json`, `summary.txt`, `events.jsonl`, `k6-summary.json`, `backlog.jsonl`, `stats.jsonl`) ; les données brutes message par message restent sur la machine de mesure (`results/README.md`).

## Annexe C — Rejouer les mesures

Toutes les commandes passent par la ligne de commande `./poc` (`./poc help`). Elle pilote Docker Compose, le fournisseur simulé et les scripts de mesure de `infra/`, sans les réimplémenter. Prérequis : Docker, Node.js 24, `npm install`, puis `cp .env.example .env`. Le Mac (ou le poste) doit rester sur secteur et sans mise en veille pendant les sessions.

### C.1 Vérifier le banc

```bash
./poc up D --obs        # démarre une configuration (A, B, Bx10, C ou D), avec Prometheus et Grafana
./poc check             # santé des services et trois courriels témoins livrés de bout en bout
./poc reset             # efface les courriels témoins avant de mesurer
```

### C.2 Rejouer la campagne officielle

```bash
./poc campaign 1 --dry-run   # liste des runs d'une session, sans rien lancer
./poc campaign 1             # E01, E02 : 45 runs, environ 1 h 15
./poc campaign 2             # E03 à E06 : 39 runs, environ 1 h 30
./poc campaign 3             # E07 à 50 % : 24 runs, environ 1 h 05
./poc campaign 4             # E07 à 125 % : 24 runs, environ 2 h 15
./poc analyse --out results/official_analysis.md   # verdicts des hypothèses (§6.8)
./poc figures                # figures de cet ADR (docs/img/)
```

Chaque session refuse de démarrer si le dépôt contient des modifications, se relance sous `caffeinate` et refait un run invalide deux fois au plus. Les résultats vont dans `results/official_s<N>_<date>/`. La graine du fournisseur étant le numéro de répétition, une nouvelle campagne rejoue les mêmes réglages et la même suite de tirages ; les chiffres varient avec l'ordre d'arrivée des requêtes et le bruit de la machine (I27, C12), dans les marges de la règle de comparaison.

### C.3 Rejouer un run isolé

`./poc run` applique les paramètres du protocole figé (§5.5) à une expérience et une configuration. `--dry-run` affiche la commande `infra/run.sh` équivalente sans la lancer.

| Expérience | Commande | Hypothèse |
|---|---|---|
| E01, charge nominale | `./poc run E01 --config D --tiers lent` (ou `--tiers rapide`) | H5 |
| E02, panne du tiers | `./poc run E02 --config B` | H1, H4 |
| E03, crash de l'API | `./poc run E03 --config C` | H1 |
| E04, Redis tué | `./poc run E04 --config D` ; avec persistance : `--aof` | H1, H2 |
| E05, relay arrêté | `./poc run E05 --config D` | H1 |
| E06, crash du relay | `./poc run E06 --config D --e06 crash --idempotency off` | H3 |
| E06, réponses perdues | `./poc run E06 --config D --e06 lost --idempotency on` | H3 |
| E07, charge élevée | `./poc run E07 --config Bx10 --tiers rapide --rate 560` | H6, H7 |

Options communes : `--rep <n>` (graine du fournisseur), `--obs` (garder Grafana pendant le run). Un run isolé n'entre pas dans la campagne officielle : il sert à vérifier ou à montrer un résultat.

### C.4 Montrer une expérience à la main

Pour une démonstration, sans le protocole : les pannes et le trafic se commandent un par un, et Grafana montre l'effet en direct.

```bash
./poc up B --obs && ./poc reset
./poc tiers lent                  # fournisseur lent, limite de 24 req/s
./poc load --rate 5 --duration 60s &   # charge libre, hors protocole (results/dry-run/)
./poc chaos 10                    # fournisseur en panne 10 s (E02 à la main)
./poc fault kill redis            # avec C ou D : Redis tué (E04 à la main)
./poc fault start redis
./poc reconcile                   # pertes, doublons, délais
```

Tableau de bord : http://localhost:3001/d/poc-livraison.

### C.5 Scripts de preuve de la construction

`./poc prove <1|3|4|5|6>` relance le script de preuve d'une étape (`infra/check-stepN.sh`) : la pile (1), la détection des pertes de A (3), puis B, C et D (4 à 6).

## Annexe D — Documents de travail

| Document | Contenu |
|---|---|
| `docs/POC_CANVAS.md` | Protocole figé : suppositions, hypothèses, critères, paramètres, limites |
| `docs/RESULTATS.md` | Résultats détaillés de la campagne officielle |
| `docs/CALIBRAGE.md` | Calibrage avant le gel (pas des résultats) |
| `docs/DECISIONS_DE_CONCEPTION.md` | Décisions (D), choix d'implémentation (I), constats (C) |
| `docs/GRILLE_COMPLEXITE.md` | Décompte de la grille H8 |
| `docs/INVARIANTS.md` | Invariant et propriétés L1 à L7 |
| `docs/TACTIQUES_RESILIENCE.md` | Tactiques et scénarios d'attributs de qualité |
| `docs/SCENARIO_MOTIVATION.md` | Récit de la journée de lancement |

## Annexe E — Glossaire

Voir `docs/GLOSSAIRE.md`.
