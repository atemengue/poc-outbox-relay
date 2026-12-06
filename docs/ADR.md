# ADR-001 : Livraison du courriel de confirmation après un paiement

- **Statut** : acceptée, 2026-12-04
- **Décideur** : responsable du projet (D83)
- **Preuves** : campagne officielle, 132 runs (`RESULTATS.md`), protocole figé avant les mesures (`POC_CANVAS.md`), grille de complexité (`GRILLE_COMPLEXITE.md`)

## Contexte

Une plateforme e-learning tourne sur **un seul VPS** (supposé de 2 Go), exploitée par un développeur seul ou une petite équipe, sans SRE. Quand un webhook de paiement arrive, l'achat est enregistré, l'accès au cours est ouvert, puis un **courriel contenant le lien d'accès** part vers un fournisseur tiers. Si ce courriel se perd, le client a payé sans rien recevoir, et l'équipe ne l'apprend que par sa plainte (`SCENARIO_MOTIVATION.md`).

Invariant non négociable : **aucun paiement commité ne perd son courriel sans trace** (`INVARIANTS.md`).

La question n'est pas « Outbox ou BullMQ », car l'Outbox résout déjà le problème, mais : **qu'apporte la combinaison Outbox + relay + BullMQ (D) par rapport à l'Outbox seule (B), et à quel coût ?**

## Critères de décision

1. **Fiabilité** : tenir l'invariant dans les pannes plausibles (tiers, crash de l'API, Redis, relay).
2. **Débit et rattrapage** : suivre la charge, résorber un retard après une panne.
3. **Coût sur le VPS** : mémoire, écritures PostgreSQL.
4. **Complexité d'exploitation** pour une équipe sans SRE.

## Options considérées

### A. Appel direct après le commit (fire-and-forget)

- Perd **tous** les courriels pendant une panne du tiers (25 sur 25 en E02) et celui du paiement commité juste avant un crash de l'API (E03).
- Ne permet même pas de **voir** ses pertes : aucune métrique d'envoi (D78).
- **Écartée** : viole l'invariant.

### B. Outbox seule (1 worker en polling)

- **Tient l'invariant** : 0 perte de E02 à E06 sur 3 répétitions (H1).
- Latence nominale + 400 à 660 ms par rapport à un envoi immédiat (H5), p95 ≤ 1,3 s.
- Débit limité à son unique worker : 5 msg/s avec un tiers lent, environ 40 avec un tiers rapide (H6a) ; au-delà, le retard grossit (non rattrapé en 600 s à 125 %).
- La plus simple : 2 processus, PostgreSQL seul, 123 lignes de code propre (H8).

### B×N. Outbox avec N workers

- Même code et même schéma que B ; seul le nombre de workers change.
- À N = 10 : **même débit que D** (écart 0 à 2 %, H6b), **même rattrapage** (7,8 à 8,2 s contre 7,6 à 8,0 s, E02), latence nominale plus basse que D (p50 234 ms contre 460 ms, tiers lent).
- Coût : environ 300 Mio à charge modérée, mais **1,9 Gio à 560 req/s**, au-delà d'un VPS de 2 Go.
- Sous saturation durable (125 %, tiers qui renvoie des 429), **1 227 messages abandonnés** (`failed`) dans une répétition sur trois (C14).
- Capacité ≈ nombre d'envois simultanés / latence du tiers (C06) : N se règle d'après le débit visé.

### C. BullMQ seul (enqueue après le commit)

- **Viole l'invariant** : perd le paiement commité avant un crash de l'API (E03) et **165 à 187 courriels** pendant une coupure de Redis de 5 s, avec ou sans AOF, car l'écriture dans Redis ne fait pas partie de la transaction (C10).
- **Écartée.**

### D. Outbox + relay + BullMQ

- **Tient l'invariant** dans les pannes testées (H1), y compris sans persistance Redis à la charge testée : la faille attendue (H2) n'apparaît pas, car les jobs présents au kill sont en cours, pas en attente (C15). Elle reste possible quand des jobs attendent dans Redis.
- Débit : 4,5 à 5,3 fois celui de B (H6a), **égal à B×10** (H6b). Rattrapage plus rapide que B (22 %), égal à B×10 (H4).
- Coût supérieur à B partout (H7) : mémoire +75 à +258 %, WAL par message +27 à +92 % ; surcoût au-delà de 200 Mio à 125 % de la charge. Mais **3,5 fois moins de mémoire que B×10 à 560 req/s** (523 à 551 Mio contre 1,9 Gio), et aucun message abandonné sous saturation.
- La plus complexe : 3 processus, Redis à protéger, 248 lignes de code propre, 9 paramètres, persistance Redis et surveillance des lignes orphelines à assurer (H8, 6 critères sur 6).
- Son idempotence n'a empêché **aucun** doublon dans le banc : les doublons viennent des réponses perdues du tiers, qu'elle ne couvre pas (H3).

## Décision

**Adopter l'Outbox (B), avec un petit nombre de workers réglé sur le débit visé. Ne passer à Outbox + relay + BullMQ (D) que si l'une des conditions suivantes est observée.**

| Condition de passage à D | Pourquoi D | Comment l'observer |
|---|---|---|
| Le débit soutenu demande tant de workers B que leur mémoire dépasse le budget du VPS | À débit égal, D consomme 3,5 fois moins que B×10 à forte charge | Mémoire des workers B ; retard de l'outbox qui grossit malgré l'ajout de workers |
| Des saturations durables du tiers font passer des lignes `failed` malgré un limiteur côté émetteur | D n'a abandonné aucun message sous saturation (C14, une répétition sur trois pour B×10) | Métrique `poc_outbox_rows{status="failed"}` |
| Un besoin de fonctions de file : priorités, planification, plusieurs consommateurs | Fournies par BullMQ ; non mesurées dans ce POC | Besoin fonctionnel |

**Dans ce cas, D doit tourner avec Redis persistant (AOF)** et une alerte sur les lignes `published` sans job (faille H2).

### Justification

- L'invariant est tenu **par la transaction de l'outbox**, que B et D partagent. BullMQ n'y ajoute rien (H1) ; sans transaction, BullMQ seul le viole (C).
- Le seul gain mesuré de D est le **débit**, et il vient du **parallélisme**, que B obtient aussi avec plusieurs workers (H4, H6b).
- D coûte plus en mémoire, en écritures et en complexité (H7, H8), et introduit un composant dont la persistance devient critique.
- Pour une équipe sans SRE sur un seul VPS, la simplicité de B l'emporte tant que le débit ne l'impose pas.

## Conséquences

### Positives

- Un seul composant avec état (PostgreSQL), déjà sauvegardé ; pas de Redis à persister ni à surveiller.
- Code et paramètres réduits (123 lignes et 5 paramètres contre 248 et 9).
- Une panne du tiers est rattrapée en une dizaine de secondes (E02), bien sous le seuil métier de 60 s.

### Négatives et risques

- Débit borné par le nombre de workers ; chaque worker coûte de la mémoire (environ 25 à 30 Mio à charge modérée, beaucoup plus sous saturation).
- Latence nominale de quelques centaines de millisecondes due au polling (H5), sans effet pour un courriel de confirmation (p95 ≤ 1,3 s, seuil 5 s).
- Livraison **au moins une fois** : une réponse perdue du fournisseur produit un doublon (H3), comme dans toutes les options qui réessaient (supposition A4 : un doublon vaut mieux qu'une perte).
- Sous saturation durable d'un tiers qui limite le débit, des messages peuvent passer `failed` après épuisement des tentatives (C14) : perdus avec trace.

### À ajouter en production (non mesuré dans le POC)

| Ajout | Constat qui le justifie |
|---|---|
| **Limiteur de débit côté émetteur**, réglé sous la limite du fournisseur | C14 : abandon de messages sous saturation ; dizaines de milliers de 429 à 125 % (`RESULTATS.md`, § 4) |
| **Jitter sur le backoff** | C08 : les retries refusés repartent ensemble et entretiennent la cascade de 429 |
| **Alerte sur l'âge du plus vieux `pending`** (seuil 60 s) et sur les lignes `failed` | Signaux disponibles (canvas, § 8 bis) ; à 125 %, B accumule un retard que rien d'autre ne signale |
| **Outil de rejeu des lignes `failed`** | Une ligne `failed` est définitive ; aucun outil de rejeu n'existe (`TACTIQUES_RESILIENCE.md`, § 3) |
| **Disjoncteur sur l'appel au tiers** | 70 à 81 appels inutiles pendant 10 s de panne (E02) |
| **Clé d'idempotence envoyée au fournisseur**, s'il la prend en charge | Seule parade aux doublons dus aux réponses perdues (H3, C11) |

## Limites de la preuve

- Mesures sur une VM Docker Desktop (portable Apple M4) : seules les **comparaisons** se transposent, pas les valeurs absolues (A2).
- B×N n'a été mesuré qu'à N = 1 et N = 10.
- H2 est réfutée à la charge testée (24 req/s) ; la faille de D sans persistance reste possible quand des jobs attendent dans Redis.
- L'abandon de messages par B×10 (C14) n'apparaît que dans une répétition sur trois : sa fréquence n'est pas mesurée.
- H3, H6a et H6b ont été reformulées après le calibrage : leurs verdicts sont des constats confirmés, pas des prédictions vérifiées.
- Hors campagne : la journée de lancement composite (E08), un scénario où l'idempotence de D servirait (rejeu, `jobId`), les fonctions de file de BullMQ.
