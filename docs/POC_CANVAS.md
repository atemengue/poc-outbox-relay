# POC Canvas : protocole figé

> **Statut : figé le 2026-12-04, avant le premier run officiel (D76), après l'observabilité (D77 à D80). Suppositions A1 à A9 validées au gel.** Ce document fixe la question, les suppositions, les hypothèses, les critères de verdict, les paramètres et la grille de complexité de la campagne officielle. **On ne le modifie plus après le début de la campagne.** Un écart découvert en cours de campagne est consigné à part (constat C… dans `DECISIONS_DE_CONCEPTION.md`) et discuté dans l'ADR ; il ne change pas les critères.
>
> Origine de chaque valeur : décisions D… (`DECISIONS_DE_CONCEPTION.md`) et calibrage (`CALIBRAGE.md`). Les chiffres de calibrage ne sont **pas** des résultats.

## 1. Question

Plateforme e-learning sur un seul VPS : après un webhook de paiement, un courriel de confirmation part vers un service tiers. **Qu'apporte la combinaison Outbox + Relay + BullMQ (D) par rapport à l'Outbox seule (B), et à quel coût ?** A (fire-and-forget) et C (BullMQ seul) sont des points de comparaison, fragiles par construction.

Le POC réussit si chaque hypothèse est **confirmée ou réfutée** par les runs officiels, quel que soit le sens du verdict.

## 2. Configurations

| Config | `DELIVERY_MODE` | Rôle |
|---|---|---|
| A | `fire_and_forget` | Baseline : aucun retry |
| B | `outbox` (1 worker) | Outbox seule, telle que conçue |
| B×10 | `outbox`, `OUTBOX_WORKERS=10` | Outbox à parallélisme égal à D (D38, D39) |
| C | `bullmq` | BullMQ seul, écriture hors transaction |
| D | `outbox_relay_bullmq` | Outbox + relay + BullMQ, idempotence `IDEMPOTENCY=on` sauf variante d'E06 |

Un seul code applicatif ; seul le mécanisme de livraison change (et le nombre de workers pour B×10).

## 3. Suppositions (non testées)

| ID | Supposition |
|---|---|
| A1 | Un seul VPS de **2 Go** de mémoire, exploité sans SRE (D67) |
| A2 | La VM Docker Desktop sur macOS suffit pour **comparer** les configurations ; les valeurs absolues ne se transposent pas |
| A3 | Le mock-mail représente un fournisseur réaliste : latence log-normale à deux niveaux (D28), limite de débit par seau à jetons (429), 503 immédiat pendant une panne ; réponses perdues seulement dans la variante d'E06 (D54) |
| A4 | Un doublon de courriel est moins grave qu'une perte (« au moins une fois ») |
| A5 | Réseau local fiable ; seuls les composants testés tombent en panne |
| A6 | PostgreSQL et le mock partagent l'horloge de la même machine |
| A7 | Une charge k6 à débit constant, paiements tous différents, représente le trafic de webhooks |
| A8 | Une panne à la fois suffit (E08, composite, est hors campagne : D55) |
| A9 | Les paramètres de retry, polling, lot, concurrence et rétention sont alignés entre B, C et D. **Limite connue** : les écarts de capacité reflètent le parallélisme réglé (C06), d'où B×10 |

## 4. Hypothèses

« Reformulée après calibrage » : l'énoncé a été écrit en connaissant le comportement du banc. Dans l'ADR, son verdict est présenté comme un **constat confirmé**, pas comme une prédiction vérifiée.

| ID | Hypothèse | Expériences | Réfutée si… |
|---|---|---|---|
| H1 | **Fiabilité.** B et D ne perdent aucun message dans les pannes testées, sauf D en E04 sans persistance Redis, qui relève de H2 (D72). A perd en E02 et E03, C perd en E03 et E04 | E02 à E06 | B perd au moins un message ; ou D perd au moins un message hors E04 sans persistance |
| H2 | **Faille de D.** Sans persistance Redis, D perd les jobs `published` présents dans Redis au moment du kill ; avec AOF, il n'en perd aucun | E04 | Aucune perte sans AOF alors qu'il y avait des jobs dans Redis au moment du kill ; ou au moins une perte avec AOF |
| H3 | **Doublons : limite du « au moins une fois ».** En D, un crash du relay ne produit pas de doublon ; les doublons viennent des réponses perdues du tiers, au plus un par réponse perdue, et l'idempotence ne les réduit pas. *Reformulée après calibrage (D68).* | E06 | Un doublon après un crash du relay ; plus de doublons que de réponses perdues ; ou l'idempotence réduit les doublons selon la règle de comparaison (§ 5) |
| H4 | **Rattrapage.** Après une panne du tiers, D rattrape plus vite que B | E02 (B×10, C et E05 rapportés) | B rattrape aussi vite que D, ou plus vite, selon la règle de comparaison |
| H5 | **Latence nominale.** Sans panne, B et D ajoutent à la latence de C un surcoût de l'ordre de l'intervalle de polling (500 ms) | E01, deux niveaux de latence | Le surcoût de p50 de B ou de D par rapport à C sort de **[250 ms ; 1 000 ms]** (0,5 à 2 fois le polling, D74) |
| H6a | **Charge élevée, B tel que conçu.** D tient un débit de livraison plus élevé que B. *Reformulée après calibrage (D69).* | E07, deux niveaux | B fait aussi bien que D, ou mieux, selon la règle de comparaison |
| H6b | **Charge élevée, parallélisme égal.** D ne tient pas un débit plus élevé que B×10. *Reformulée après calibrage (D69).* | E07, deux niveaux | D fait mieux que B×10 selon la règle de comparaison |
| H7 | **Coût.** D consomme plus que B en mémoire applicative maximale (Redis compris) et en WAL par message | E01, E07 | D ne coûte pas plus que B, selon la règle de comparaison, sur la mémoire **et** sur le WAL |
| H8 | **Complexité.** D est plus complexe que B | Grille (§ 8) | D dépasse B sur 3 critères ou moins, sur 6 |

H9 (journée de lancement) et E08 sont hors campagne (D55).

## 5. Critères de verdict

**Règle de comparaison (D63).** « X fait mieux que Y » si :
1. les étendues des 3 répétitions ne se chevauchent pas (le pire run de X bat le meilleur run de Y) ;
2. **et** l'écart entre les moyennes vaut au moins 10 %.

Sinon : « pas de différence ». La règle a été fixée avant de connaître la variance de la session 3.

**Seuils métier (D67)**, choisis d'après le scénario, pas d'après les mesures :

| Mesure | Seuil |
|---|---|
| Pertes (B, D) | 0. C'est l'invariant non négociable, pas un seuil choisi |
| Latence E01 | p95 ≤ 5 s, calculé sur les messages des 3 répétitions réunies (D65) |
| Rattrapage E02, E05 | ≤ 60 s après la fin de la panne |
| Doublons | 0 sans réponse perdue ; au plus 1 par réponse perdue |
| Surcoût mémoire de D sur B | ≤ 10 % d'un VPS de 2 Go, soit environ 200 Mio |

**Indicateurs.**

| Mesure | Définition | Usage |
|---|---|---|
| Perte | paiement créé jamais reçu par le mock, dans un run **rattrapé** | H1, H2 |
| Non livré à la fin | paiement encore en attente (`pending`, `published` ou en file) quand l'attente de fin de run expire | Rapporté ; ce n'est pas une perte. Un run d'E02, E03, E05 ou E06 non rattrapé est une anomalie à analyser |
| Doublon | paiement reçu plus d'une fois par le mock, rapporté aux `lostResponses` du mock | H3 |
| Latence | délai création → première réception ; p50 et p95 sur les 3 répétitions réunies ; délai moyen rapporté | H5, seuil E01 |
| Rattrapage | dernière première réception d'un paiement créé avant la fin de la panne, moins la fin de la panne | H4, seuil |
| Débit livré | paiements distincts livrés par seconde pendant la charge (seconde moitié de la fenêtre) | H6 |
| Mémoire | maximum de la somme des conteneurs applicatifs, Redis compris (mock-mail exclu) | H7, seuil |
| WAL par message | octets de WAL du run / paiements créés | H7 |
| CPU | moyenne et maximum par conteneur | Rapporté **sans verdict** (D66) |
| Jobs dans Redis au kill | dernier relevé de `backlog.jsonl` avant la panne (D : `published` ; C : file) | Condition de H2 |

## 6. Paramètres de la campagne

**Paramètres applicatifs (identiques pour toutes les configs, `.env`).**

| Variable | Valeur |
|---|---|
| `MAIL_TIMEOUT_MS` | 2000 |
| `RETRY_MAX_ATTEMPTS` / `RETRY_BACKOFF_BASE_MS` | 10 / 1000 (backoff exponentiel, sans jitter) |
| `OUTBOX_POLL_INTERVAL_MS` / `OUTBOX_BATCH_SIZE` | 500 / 10 |
| `RELAY_POLL_INTERVAL_MS` / `RELAY_BATCH_SIZE` | 500 / 10 |
| `BULL_CONCURRENCY` / `BULL_KEEP_JOBS` | 10 / 1000 |
| `IDEMPOTENCY` | `on` (sauf variante d'E06) |
| Redis | `noeviction`, sans persistance (`--appendonly no --save ""`), sauf variante AOF d'E04 |
| Observabilité | `/metrics` actif dans tous les processus (D77, D79) ; `METRICS_PORT=9464` ; Prometheus et Grafana **arrêtés** pendant les runs (`KEEP_OBSERVABILITY=0`, I37) |

**Tiers réaliste (D28, D43).**

| Niveau | Latence p50 / p99 | Seau à jetons | Débit nominal (E01) |
|---|---|---|---|
| Lent | 170 / 450 ms | 24 req/s | 2,5 req/s |
| Rapide | 15 / 100 ms | 224 req/s | 16 req/s |

Échecs aléatoires à 0 (`MOCK_FAIL_503_P=0`, `MOCK_ACCEPT_LOST_P=0`), sauf la variante « réponse perdue » d'E06 (5 %). **Graine du mock = numéro de répétition** (D56).

**Charge et pannes (D60).** Charge k6 à débit constant pendant 60 s. Panne à 20 s.

| Exp | Scénario | Configs | Variantes | Débit | Panne | Attente max |
|---|---|---|---|---|---|---|
| E01 | Charge nominale | A, B, B×10, C, D | lent, rapide | 2,5 / 16 | – | 180 s |
| E02 | Tiers en panne (503) | A, B, B×10, C, D | lent | 2,5 | 10 s | 180 s |
| E03 | Crash de l'API après un COMMIT | A, B, C, D | lent | 2,5 | redémarrage après 3 s | 180 s |
| E04 | Redis tué | C, D | lent ; sans persistance, AOF | 24 | 5 s | 600 s (D53) |
| E05 | Relay arrêté | D | lent | 2,5 | 10 s | 180 s |
| E06 | Crash du relay ; réponses perdues 5 % | D | lent ; idempotence on, off (D61) | 2,5 | crash : redémarrage après 3 s | 180 s |
| E07 | Charge élevée | B, B×10, C, D | lent : 24, 60 ; rapide : 224, 560 | 50 % et 125 % | – | 600 s (D59) |

**Répétitions : 3 pour chaque combinaison (D57, D75)**, y compris E07 à 125 %.

| Exp | Runs |
|---|---|
| E01 | 10 combinaisons × 3 = 30 |
| E02 | 5 × 3 = 15 |
| E03 | 4 × 3 = 12 |
| E04 | 4 × 3 = 12 |
| E05 | 1 × 3 = 3 |
| E06 | 4 × 3 = 12 |
| E07 | 16 × 3 = 48 |
| **Total** | **132 runs**, environ 6 h |

Lancement : `SESSION=1|2|3|4 ./infra/campaign.sh` (I38). Session 1 : E01 et E02 (45 runs) ; 2 : E03 à E06 (39) ; 3 : E07 à 50 % (24) ; 4 : E07 à 125 % (24). Dans une session, les runs sont groupés par répétition.

## 7. Validité des runs

- Sessions lancées **sur secteur, capot ouvert**, sous `caffeinate` (automatique, D73). Machine peu sollicitée pendant les runs (C12, bruit de l'hôte en session 3).
- Un run est **invalide** si deux relevés du retard sont séparés de plus de 5 s (`MAX_SAMPLE_GAP_S`, D73). Un run invalide est refait, et seul le run refait compte.
- Chaque run part d'un état vide : tables, journal du mock, Redis et son volume (I33).
- Prometheus, Grafana et Adminer sont arrêtés pendant les runs et jamais échantillonnés (I37).
- Tous les runs officiels sont faits sur le même commit, sans modification locale (`git_dirty: false` dans `context.json`) ; `campaign.sh` refuse de démarrer sinon, ou si ce canvas n'est pas commité.
- Un run invalide est refait automatiquement, deux fois au plus ; les runs invalides ou en échec sont listés dans `invalid.txt` et n'entrent pas dans l'analyse.

**Environnement de mesure.** MacBook Apple M4, 16 Go ; Docker Desktop 29.2.0, VM de 10 CPU et 7,65 Gio. Limites des conteneurs : PostgreSQL 1 CPU / 512 Mo, Redis 0,5 CPU / 256 Mo ; conteneurs applicatifs sans limite.

## 8. Grille de complexité (D70)

Six critères comptés pour B et pour D, sans pondération. B×10, A et C sont rapportés à titre indicatif. **H8 confirmée si D dépasse B sur au moins 4 critères sur 6.**

| Critère | Ce qu'on compte |
|---|---|
| Processus à exploiter | conteneurs applicatifs du profil Compose (hors mock-mail) |
| Composants avec état | services qui gardent des données à protéger : PostgreSQL, Redis |
| Modes de panne propres | expériences E02 à E06 dont le résultat (pertes, doublons ou rattrapage) dépend d'un composant propre à la configuration |
| Paramètres à régler | variables d'environnement lues seulement par le chemin de livraison de la configuration |
| Code propre | lignes de code (hors commentaires et lignes vides) des fichiers de `src/delivery/`, `src/worker/`, `src/relay/` et `src/queue.ts` utilisés par la configuration |
| Réglages d'exploitation | actions requises pour tenir l'invariant : persistance Redis, surveillance d'un retard, reprise manuelle de lignes bloquées |

## 8 bis. Signaux d'observabilité par configuration (D80)

Rapportés **sans verdict** ; repris dans l'ADR. Métriques Prometheus exposées par chaque config (D77, D78).

| Signal (ce que voit l'exploitant) | A | B | C | D |
|---|---|---|---|---|
| Webhooks reçus, par code et durée | oui | oui | oui | oui |
| Envois au tiers par résultat (ok, 503, 429, timeout, réseau) | **non** (D78) | oui | oui | oui |
| Retard : outbox par statut, âge du plus vieux `pending` | non | oui | non | oui |
| Retard : jobs BullMQ par état | non | non | oui | oui |
| Messages abandonnés (`failed`) | non | oui | oui (jobs, rétention limitée) | oui |
| Courriels perdus | **non** | sans objet (aucune perte attendue) | oui (`queue.add` en échec) | oui (lignes `published` sans job, faille H2) |
| Relay (lots, débit) | – | – | – | oui |

Coût mesuré (C13) : environ 6 à 7 Mio par processus Node.

## 9. Limites déclarées avant la campagne

1. **Parallélisme.** Les écarts de capacité entre B et D reflètent surtout le parallélisme réglé (1 contre 10 envois simultanés, C06). B×10 sert à séparer cet effet.
2. **H2, signal faible.** À 24 req/s, il n'y a qu'environ un job dans Redis au moment du kill (C10, D62). Un E04 renforcé est reporté.
3. **Idempotence.** Aucun scénario du banc ne montre un doublon que l'idempotence de D empêche (C09, C11). Le rejeu manuel, le `jobId` et la clé d'idempotence côté tiers sont reportés.
4. **Déterminisme partiel.** Backoff sans jitter : les cascades de 429 se répètent presque à l'identique (C08). La graine variable (D56) ne rend aléatoire que le tiers.
5. **p95.** Avec environ 150 messages par run au débit nominal, le p95 d'un run est fragile : il est calculé sur les 3 répétitions réunies (D65).
6. **Observabilité.** `/metrics` ajoute environ 6 à 7 Mio par processus (C13) : les mémoires du calibrage ne sont pas directement comparables à celles de la campagne.
7. **Machine de mesure.** VM Docker Desktop sur un portable (A2) ; le bruit de l'hôte n'est pas entièrement détecté par le garde-fou (C12, session 3).
8. **Hors POC (D71).** Disjoncteur, contraintes de schéma, jitter du backoff, limiteur de débit côté émetteur, clé d'idempotence côté tiers.
9. **Hors campagne (D55).** E08 (journée de lancement) et H9.
