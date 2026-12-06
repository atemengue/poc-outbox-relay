# Glossaire

Termes et identifiants employés dans les documents du POC. Chaque entrée renvoie au document qui la détaille.

## Configurations et composants

| Terme | Définition | Voir |
|---|---|---|
| **A, B, C, D** | Les quatre mécanismes de livraison comparés : A appel direct (`fire_and_forget`), B Outbox seule (`outbox`), C BullMQ seul (`bullmq`), D Outbox + relay + BullMQ (`outbox_relay_bullmq`) | `README.md`, `CLAUDE.md` |
| **B×N, B×10** | B avec N workers outbox en parallèle (`OUTBOX_WORKERS=N`) ; mesuré à N = 10 pour comparer B et D à parallélisme égal | D38, D39 |
| **Outbox** | Table PostgreSQL où l'API écrit le message à envoyer, dans la même transaction que le paiement ; un processus le lit et l'envoie ensuite | `POURQUOI_OUTBOX.md` |
| **Ligne outbox** | Une ligne de la table `outbox` : un message, son statut (`pending`, `published`, `sent`, `failed`) et son nombre d'échecs | `CLAUDE.md` (Modèle de données) |
| **Worker** | Processus qui exécute les envois en arrière-plan. En B, le worker outbox lit la table ; en C et D, le bull-worker consomme la file BullMQ | `src/worker/` |
| **Relay** | Processus de D qui lit les lignes `pending` de l'outbox, les publie dans BullMQ (`queue.add`) et les marque `published` | `src/relay/relay.ts` |
| **BullMQ** | Bibliothèque Node.js de files de tâches stockées dans Redis : retry, backoff, concurrence, déduplication par `jobId` | `src/queue.ts` |
| **Job** | Une tâche dans la file BullMQ ; ici, l'envoi d'un courriel. États : `wait`, `active`, `delayed`, `completed`, `failed` | `src/queue.ts` |
| **Redis** | Base clé-valeur en mémoire qui stocke la file BullMQ (C, D). Sans persistance, un redémarrage efface ses données | D24 |
| **Mock-mail** | Faux fournisseur de courriel du banc ; source de vérité de la livraison : il journalise chaque réception, doublons compris | `src/mock-mail/` |
| **Tiers, fournisseur** | Le service externe qui envoie le courriel ; simulé par le mock-mail | `SCENARIO_MOTIVATION.md` |
| **Tiers réaliste** | Réglages du mock : latence log-normale (lent p50 170 ms, rapide p50 15 ms), limite de débit (429), réponses perdues en option | D27 à D30 |

## Garanties et patrons

| Terme | Définition | Voir |
|---|---|---|
| **Invariant** | Règle non négociable : aucun paiement commité ne perd son courriel sans trace | `INVARIANTS.md` |
| **Dual write** | Deux écritures dans deux systèmes sans transaction commune (base, puis appel au tiers) ; une panne entre les deux perd le courriel | `POURQUOI_OUTBOX.md` |
| **Transaction, COMMIT** | Ensemble d'écritures appliquées toutes ou aucune ; le COMMIT les rend définitives | – |
| **Au moins une fois** | Garantie de livraison : chaque courriel part, mais parfois deux fois ; préférée à la perte (A4) | H3, `INVARIANTS.md` |
| **Doublon** | Courriel reçu plus d'une fois par le mock pour un même paiement | `RESULTATS.md` |
| **Réponse perdue** | Le fournisseur envoie le courriel, mais sa réponse n'arrive pas ; le worker croit à un échec et renvoie : source des doublons | D54, C11 |
| **Idempotence** | Propriété d'une opération qu'on peut rejouer sans effet en plus. En D : producteur idempotent (`jobId`) et récepteur idempotent (`processed_messages`) | D14, D15, H3 |
| **`jobId`** | Identifiant du job BullMQ ; en D, l'id de la ligne outbox, pour qu'un message republié ne crée pas un second job | D14 |
| **Ligne orpheline** | En D, ligne `published` dont le job a disparu de Redis ; le relay ne la relit jamais (faille H2) | C15, I35 |

## Mécanismes de reprise et pannes

| Terme | Définition | Voir |
|---|---|---|
| **Retry** | Nouvelle tentative après un échec ; 10 tentatives au plus dans le POC, puis statut `failed` | D05 |
| **Backoff exponentiel** | Délai entre tentatives qui double à chaque échec (1 s, 2 s, 4 s…) | D05 |
| **Jitter** | Part aléatoire ajoutée au backoff pour que les retries ne repartent pas tous ensemble ; absent du POC | C08 |
| **429** | Réponse HTTP « trop de requêtes » : le fournisseur limite le débit. Retentée comme un échec | D29 |
| **503** | Réponse HTTP « service indisponible » : le fournisseur est en panne | D02 |
| **Seau à jetons** | Méthode du mock pour limiter le débit : au-delà de N requêtes par seconde, il répond 429 | D43 |
| **`FOR UPDATE SKIP LOCKED`** | Lecture PostgreSQL qui verrouille les lignes prises et saute celles déjà verrouillées, pour que plusieurs workers ne prennent pas les mêmes | `src/worker/outbox-worker.ts` |
| **Polling** | Lecture périodique de l'outbox (toutes les 500 ms quand il n'y a rien) ; source du surcoût de latence de B et D | H5 |
| **AOF** | Persistance de Redis sur disque (Append Only File) ; sans elle, un redémarrage efface la file | D24, H2 |
| **Disjoncteur** | Tactique qui coupe les appels à un service en panne ; cité comme amélioration, non implémenté | D71 |
| **Limiteur côté émetteur** | Limite de débit appliquée par l'application elle-même, sous celle du fournisseur ; cité comme amélioration | C14, ADR |

## Mesures

| Terme | Définition | Voir |
|---|---|---|
| **Perte** | Paiement créé jamais reçu par le mock, dans un run rattrapé | `POC_CANVAS.md` § 5 |
| **Non livré à la fin** | Message encore en attente quand l'attente de fin de run expire ; ce n'est pas une perte | D49 |
| **Rattrapage** | Délai entre la fin d'une panne et la livraison du dernier message qu'elle a retardé | H4 |
| **Run rattrapé** | Run dont tous les messages sont livrés ou abandonnés avant l'attente maximale | `infra/run.sh` |
| **Débit livré** | Messages livrés par seconde pendant la seconde moitié de la charge | H6 |
| **Capacité** | Débit le plus élevé qu'une config tient sans accumuler de retard | D40, C06 |
| **p50, p95** | Délai de bout en bout sous lequel se trouvent 50 % et 95 % des messages ; calculés sur les 3 répétitions réunies | D65 |
| **WAL** | Journal d'écriture de PostgreSQL ; mesure le volume écrit par message | H7 |
| **Mémoire applicative** | Maximum de la somme des conteneurs applicatifs pendant un run (Redis compté pour C et D) | D66, D81 |
| **Règle de comparaison** | « X fait mieux que Y » si les étendues des 3 répétitions ne se chevauchent pas et si l'écart vaut au moins 10 % | D63 |
| **Seuils métier** | Limites fixées d'après le scénario : p95 ≤ 5 s, rattrapage ≤ 60 s, doublons ≤ 1 par réponse perdue, surcoût mémoire ≤ 200 Mio | D67 |
| **Run invalide** | Run où deux relevés sont séparés de plus de 5 s (veille du Mac) ; refait | D73 |

## Démarche

| Terme | Définition | Voir |
|---|---|---|
| **E01 à E08** | Les expériences : E01 charge nominale, E02 panne du tiers, E03 crash de l'API, E04 Redis tué, E05 relay arrêté, E06 crash du relay ou réponses perdues, E07 charge élevée, E08 journée de lancement (hors campagne) | `TACTIQUES_RESILIENCE.md` § 4 |
| **Calibrage** | Runs préparatoires qui ont fixé les paramètres et mesuré la variance ; ce ne sont pas des résultats | `CALIBRAGE.md` |
| **Gel du protocole** | Commit du canvas avant la campagne officielle (`c6ebad3`) : critères et paramètres ne changent plus | D76 |
| **Campagne officielle** | Les 132 runs qui produisent les résultats, en 4 sessions, 3 répétitions par combinaison | `RESULTATS.md` |
| **Répétition** | Une exécution d'une même combinaison ; la graine du mock change à chaque répétition | D56, D57 |
| **Grille de complexité** | Six critères comptés pour juger H8 (processus, composants avec état, pannes propres, paramètres, code, exploitation) | `GRILLE_COMPLEXITE.md` |
| **ADR** | Architecture Decision Record : document qui consigne une décision d'architecture, ses options et ses conséquences | `ADR.md` |

## Identifiants

| Préfixe | Sens | Où |
|---|---|---|
| **A1 à A9** | Suppositions, acceptées sans les tester | `POC_CANVAS.md` § 3 |
| **H1 à H9** | Hypothèses, confirmées ou réfutées par les runs | `POC_CANVAS.md` § 4 |
| **D01…** | Décisions de conception, avec les options écartées | `DECISIONS_DE_CONCEPTION.md` |
| **I01…** | Choix d'implémentation | `DECISIONS_DE_CONCEPTION.md` |
| **C01…** | Constats faits pendant le travail | `DECISIONS_DE_CONCEPTION.md` |
| **L1…** | Propriétés à préserver | `INVARIANTS.md` |
