# Résultats de la campagne officielle

> Campagne du 2026-12-04, protocole figé `docs/POC_CANVAS.md` (commit `c6ebad3`, D76). **132 runs sur 132 valides**, aucun refait. Verdicts calculés par `infra/official-analysis.mjs` (I39) avec les critères du canvas et leurs précisions d'application (D81). Grille de complexité : `docs/GRILLE_COMPLEXITE.md`. Les chiffres de calibrage (`CALIBRAGE.md`) ne sont pas des résultats.

## 1. Cadre

| Session | Expériences | Runs | Début (UTC) | Commit |
|---|---|---|---|---|
| 1 | E01, E02 | 45 | 18:18 | `c6ebad3` |
| 2 | E03 à E06 | 39 | 19:16 | `c6ebad3` |
| 3 | E07 à 50 % | 24 | 20:45 | `b43aa1c` |
| 4 | E07 à 125 % | 24 | 21:53 | `b43aa1c` |

Les sessions 3 et 4 tournent sur `b43aa1c`, qui n'ajoute que le script d'analyse, la grille et des documents : `src/`, `docker-compose.yml`, `Dockerfile` et `load/` sont identiques à `c6ebad3` (vérifié par `git diff`). Mac sur secteur, sous `caffeinate`, Prometheus et Grafana arrêtés. Graine du mock = numéro de répétition. Données brutes : `results/official_s1..4_*/` (non versionnées) ; analyse complète : `results/official_analysis.md`.

## 2. Verdicts

| Hypothèse | Verdict | En une phrase |
|---|---|---|
| H1 Fiabilité | **confirmée** | B et D ne perdent rien de E02 à E06 ; A et C perdent comme prévu |
| H2 Faille de D sans persistance | **réfutée** | Sans AOF, D ne perd rien : les jobs présents au kill étaient en cours, pas en attente |
| H3 Doublons (reformulée après calibrage) | **confirmée** | Le crash du relay ne crée aucun doublon ; les doublons suivent les réponses perdues, l'idempotence ne les réduit pas |
| H4 Rattrapage | **confirmée** | D rattrape plus vite que B (22 %), mais pas plus vite que B×10 |
| H5 Latence nominale | **confirmée** | Surcoût de p50 sur C : D 267 à 277 ms, B 394 à 663 ms |
| H6a D au-dessus de B (reformulée) | **confirmée** | D livre 4,5 à 5,3 fois plus que B, dans les 4 combinaisons |
| H6b D pas au-dessus de B×10 (reformulée) | **confirmée** | Écart de 0 à 2 % |
| H7 Coût | **confirmée** | D coûte plus que B partout, en mémoire et en WAL |
| H8 Complexité | **confirmée** | D dépasse B sur 6 critères sur 6 |

H3, H6a et H6b ont été reformulées après le calibrage : leur verdict est un **constat confirmé**, pas une prédiction vérifiée (canvas, § 4).

## 3. Détail par hypothèse

### H1 : fiabilité (perdus, r1 / r2 / r3)

| Exp | A | B | B×10 | C | D |
|---|---|---|---|---|---|
| E02, tiers en panne 10 s | 25 / 25 / 25 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 |
| E03, crash de l'API après un COMMIT | 1 / 1 / 1 | 0 / 0 / 0 | – | 1 / 1 / 1 | 0 / 0 / 0 |
| E04, Redis tué, sans persistance | – | – | – | 171 / 165 / 169 | 0 / 0 / 0 |
| E04, Redis tué, AOF | – | – | – | 169 / 171 / 187 | 0 / 0 / 0 |
| E05, relay arrêté 10 s | – | – | – | – | 0 / 0 / 0 |
| E06, 4 variantes | – | – | – | – | 0 partout |

Tous les runs d'E02 à E06 sont rattrapés. Les pertes de C en E04 sont les `queue.add()` refusés pendant la coupure (C10) : ces messages n'ont jamais atteint Redis, donc l'AOF ne les évite pas.

**AOF** (*Append Only File*) : mode de persistance de Redis qui ajoute chaque écriture à un journal sur disque, écrit toutes les secondes, et le rejoue au redémarrage (perte d'au plus environ une seconde d'écritures). Sans persistance (réglage par défaut du POC, D24), un redémarrage de Redis efface la file. E04 se joue dans les deux modes.

### H2 : faille de D sans persistance (E04)

| D | Lignes `published` au dernier relevé avant le kill | Jobs en attente / en cours au même relevé | Perdus |
|---|---|---|---|
| Sans persistance | 12, 12, 0 | 0 / 7 ; 0 / 10 ; 3 / 10 | 0, 0, 0 |
| AOF | 3, 2, 12 | 0 / 1 ; 0 / 2 ; 0 / 3 | 0, 0, 0 |

La condition figée (des lignes `published` au kill) est réunie en r1 et r2, sans perte : **H2 est réfutée**. Mécanisme (C15) : un job **en cours** est déjà en mémoire dans le worker ; il termine son envoi et marque sa ligne `sent` dans PostgreSQL même si Redis est effacé. Seuls les jobs **en attente** sont perdus, et à 24 req/s avec 10 envois simultanés il n'y en a presque jamais. La faille existe (reproduite en calibrage, session 2b, et au test de l'observabilité, I35), mais son risque dépend de la profondeur de la file au moment de la panne, donc de la charge. Le relevé précède le kill de 0,8 à 1,2 s : il ne décrit pas exactement l'état au kill (limite 2 du canvas).

### H3 : doublons (E06, D)

| Variante | Doublons (r1, r2, r3) | Réponses perdues (r1, r2, r3) |
|---|---|---|
| Crash du relay, idempotence on | 0, 0, 0 | 0, 0, 0 |
| Crash du relay, idempotence off | 0, 0, 0 | 0, 0, 0 |
| Réponses perdues 5 %, idempotence on | 10, 6, 6 | 11, 6, 6 |
| Réponses perdues 5 %, idempotence off | 11, 6, 6 | 11, 6, 6 |

Écart dû à l'idempotence : 4 %, sous la marge de 10 % (D63). Aucun doublon en B, B×10 ou D hors E06.

### H4 : rattrapage (secondes après la fin de la panne)

| Exp | B | B×10 | C | D |
|---|---|---|---|---|
| E02 (étendue) | 9,7 à 10,3 | 7,8 à 8,2 | 7,7 | 7,6 à 8,0 |
| E05 (étendue) | – | – | – | 0,9 à 1,0 |

Tous sous le seuil de 60 s. D fait mieux que B (étendues séparées, écart 22 %) ; B×10 et C font aussi bien que D.

### H5 : latence nominale (E01, messages des 3 répétitions réunis)

| Tiers | Config | p50 (ms) | p95 (ms) | Surcoût p50 sur C (ms) |
|---|---|---|---|---|
| lent | A | 180 | 354 | −3 |
| lent | B | 846 | 1 234 | 663 |
| lent | B×10 | 234 | 455 | 51 |
| lent | C | 183 | 355 | – |
| lent | D | 460 | 736 | 277 |
| rapide | A | 18 | 61 | −2 |
| rapide | B | 414 | 684 | 394 |
| rapide | B×10 | 127 | 334 | 107 |
| rapide | C | 20 | 62 | – |
| rapide | D | 287 | 515 | 267 |

p95 ≤ 5 s partout. Le surcoût de B et D est dans [250 ; 1 000] ms ; celui de B×10 (51 et 107 ms) est en dessous : avec 10 workers, un message attend rarement un tour de polling complet.

### H6 : débit livré (msg/s, seconde moitié de la charge, étendue sur 3 répétitions)

| Tiers | Débit envoyé | B | B×10 | C | D |
|---|---|---|---|---|---|
| lent | 24 | 5,1 à 5,4 | 24,0 à 24,1 | 23,7 à 23,9 | 23,8 à 24,0 |
| lent | 60 | 5,1 à 5,4 | 24,0 à 24,1 | 24,0 | 24,0 à 24,2 |
| rapide | 224 | 36,8 à 45,0 | 222,3 à 223,4 | 220,8 à 222,4 | 208,8 à 223,1 |
| rapide | 560 | 37,2 à 46,5 | 223,7 à 227,9 | 224,2 à 224,4 | 224,2 à 225,2 |

À 125 %, C, D et B×10 plafonnent à la limite du tiers (24 et 224/s) : le fournisseur devient le goulot. B tel que conçu plafonne à sa propre capacité.

### H7 : coût de D face à B

| Exp | Tiers | Débit | Mémoire B (Mio) | Mémoire D (Mio) | Surcoût moyen | WAL/msg B (Kio) | WAL/msg D (Kio) | CPU B / D (%) |
|---|---|---|---|---|---|---|---|---|
| E01 | lent | 2,5 | 71 à 75 | 156 à 158 | 84 Mio | 1,56 à 1,67 | 2,30 à 2,47 | 4,0 / 7,3 |
| E01 | rapide | 16 | 87 à 94 | 159 à 161 | 69 Mio | 1,20 à 1,40 | 1,95 à 2,11 | 8,3 / 12,7 |
| E07 | lent | 24 | 78 à 80 | 189 à 196 | 113 Mio | 1,50 à 1,73 | 1,98 à 2,16 | 4,6 / 18,5 |
| E07 | lent | 60 | 97 à 101 | 346 à 364 | **255 Mio** | 1,72 à 1,77 | 2,84 à 3,16 | 3,6 / 13,0 |
| E07 | rapide | 224 | 189 à 217 | 381 à 417 | 195 Mio | 1,42 à 1,61 | 1,96 à 2,04 | 13,6 / 43,9 |
| E07 | rapide | 560 | 196 à 225 | 523 à 551 | **328 Mio** | 1,54 à 1,57 | 2,81 à 3,13 | 10,7 / 31,2 |

Mémoire : maximum de la somme des conteneurs applicatifs, Redis compris pour D (D81). D coûte plus que B dans les 6 combinaisons, en mémoire (+75 à +258 %) et en WAL (+27 à +92 %). **Le budget de 200 Mio (D67) est dépassé à 125 %** (60 et 560 req/s). CPU rapporté sans verdict (D66).

### H8 : complexité

D dépasse B sur les 6 critères (processus 3 contre 2, composants avec état 2 contre 1, modes de panne propres 3 contre 0, paramètres 9 contre 5, lignes de code 248 contre 123, réglages d'exploitation 4 contre 2). Détail : `GRILLE_COMPLEXITE.md`.

## 4. Constats hors hypothèses

### B×10 contre D : même débit, coût et robustesse différents

| E07 | Mémoire B×10 (Mio) | Mémoire D (Mio) | Non livrés à la fin, B×10 | Non livrés à la fin, D |
|---|---|---|---|---|
| lent, 24 | 308 à 320 | 189 à 196 | 0 | 0 |
| lent, 60 | 835 à 891 | 346 à 364 | 0 | 0 |
| rapide, 224 | 633 à 728 | 381 à 417 | 0 | 0 |
| rapide, 560 | **1 906 à 1 937** | 523 à 551 | 0 / **1 227** / 0 | 0 |

À parallélisme égal, B×10 rejoint D en débit (H6b) et en rattrapage (H4), et n'a ni Redis ni faille de persistance. Mais ses 10 processus coûtent 1,6 à 3,6 fois la mémoire de D en charge élevée, au-delà d'un VPS de 2 Go à 560 req/s.

### C14 : sous saturation, B×10 a abandonné 1 227 messages

E07 à 560 req/s, r2 : **1 227 lignes passées `failed`** après 10 échecs (refus 429 en cascade), donc perdues avec trace. Les deux autres répétitions n'en ont aucune ; C et D, au même débit, aucune non plus. Avec 10 workers qui interrogent l'outbox, chaque ligne retentée affronte la limite du tiers au même rythme que les autres ; le backoff (10 tentatives, environ 8,5 min cumulées) ne suffit pas toujours. E07 n'entre pas dans H1 (E02 à E06) : aucun verdict ne change, mais l'invariant n'est pas garanti sous saturation durable sans limiteur côté émetteur.

### À 125 %, B ne rattrape pas

B (1 worker) laisse 105, 109 et 129 messages (tiers lent) et 5 408, 5 319 et 5 513 (tiers rapide) encore `pending` après 600 s : non livrés à la fin, pas perdus.

### Refus 429 à 125 %

Environ 13 400 à 15 900 par run avec le tiers lent, 131 000 à 148 000 avec le rapide, pour C, D et B×10. Sans limiteur côté émetteur ni jitter (TACTIQUES, § 3), les workers « martèlent » le tiers.

### Observabilité

Signaux disponibles par config : canvas, § 8 bis. A ne permet de voir aucune perte ; C voit ses `queue.add` en échec ; D voit ses lignes orphelines (faille H2) ; B et D voient l'âge du plus vieux `pending`, et donc un retard comme celui de B à 125 %.

## 5. Écarts au protocole

- Les sessions 3 et 4 tournent sur `b43aa1c` au lieu de `c6ebad3` : seuls le script d'analyse, la grille et des documents ont changé, pas le code mesuré.
- Les précisions d'application des critères (D81) ont été décidées après la session 1, avant les sessions 2 à 4 ; elles ne changent aucun verdict calculable à ce moment.
- Le script appliquait d'abord la condition de H2 aux jobs de la file au lieu des lignes `published` (définition du canvas) ; corrigé pendant la session 2, sans effet sur le verdict (les deux sont positifs en r1 et r2).

## 6. Limites

Celles du canvas (§ 9) restent valables. Les résultats les précisent :

1. **Le gain de D est le parallélisme** : B×10 obtient le même débit et le même rattrapage (H4, H6b).
2. **H2** : réfutée à la charge testée ; la faille n'est pas exclue à une charge où des jobs attendent dans Redis.
3. **Idempotence** : aucun scénario du banc ne montre un doublon qu'elle empêche (H3).
4. **E07 à 125 %** : une seule répétition sur trois montre l'abandon de messages par B×10 (C14) ; la fréquence réelle n'est pas mesurée.
5. **Machine de mesure** : VM Docker Desktop sur un portable ; valeurs absolues non transposables, comparaisons seulement (A2).
