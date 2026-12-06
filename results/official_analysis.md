# Campagne officielle : analyse

> Critères figés de `docs/POC_CANVAS.md` (§ 4 et § 5), appliqués sans ajustement. 132 runs valides lus (results/official_s1_20261204-131814/runs.txt, results/official_s2_20261204-141619/runs.txt, results/official_s3_20261204-154553/runs.txt, results/official_s4_20261204-165339/runs.txt).
> Règle D63 : X fait mieux que Y si les étendues des 3 répétitions ne se chevauchent pas et si l'écart des moyennes vaut au moins 10 % de la moyenne de Y.

## H1 : fiabilité (E02 à E06)

| Exp | Config | Variante | Perdus (r1, r2, r3) | Rattrapé |
|---|---|---|---|---|
| E02 | A |  | 25, 25, 25 | oui |
| E02 | B |  | 0, 0, 0 | oui |
| E02 | B×10 |  | 0, 0, 0 | oui |
| E02 | C |  | 0, 0, 0 | oui |
| E02 | D |  | 0, 0, 0 | oui |
| E03 | A |  | 1, 1, 1 | oui |
| E03 | B |  | 0, 0, 0 | oui |
| E03 | C |  | 1, 1, 1 | oui |
| E03 | D |  | 0, 0, 0 | oui |
| E04 | C | AOF | 169, 171, 187 | oui |
| E04 | C | sans persistance | 171, 165, 169 | oui |
| E04 | D | AOF | 0, 0, 0 | oui |
| E04 | D | sans persistance | 0, 0, 0 | oui |
| E05 | D |  | 0, 0, 0 | oui |
| E06 | D | crash, idem off | 0, 0, 0 | oui |
| E06 | D | crash, idem on | 0, 0, 0 | oui |
| E06 | D | lost, idem off | 0, 0, 0 | oui |
| E06 | D | lost, idem on | 0, 0, 0 | oui |

Verdict H1 : **confirmée**. Prédictions sur A et C : rapportées dans le tableau.

## H2 : faille de D sans persistance Redis (E04)

Condition (canvas § 5) : lignes `published` au dernier relevé avant le kill. Répartition des jobs BullMQ au même relevé : en attente (wait + delayed + prioritized) / en cours (active).

| Variante | Lignes published au kill (r1, r2, r3) | Jobs en attente / en cours | Perdus (r1, r2, r3) |
|---|---|---|---|
| sans persistance | 12, 12, 0 | 0 / 7 ; 0 / 10 ; 3 / 10 | 0, 0, 0 |
| AOF | 3, 2, 12 | 0 / 1 ; 0 / 2 ; 0 / 3 | 0, 0, 0 |

Verdict H2 : **réfutée**.

## H3 : doublons, limite du « au moins une fois » (E06)

| Variante | Doublons (r1, r2, r3) | Réponses perdues (r1, r2, r3) |
|---|---|---|
| crash, idem off | 0, 0, 0 | 0, 0, 0 |
| crash, idem on | 0, 0, 0 | 0, 0, 0 |
| lost, idem off | 11, 6, 6 | 11, 6, 6 |
| lost, idem on | 10, 6, 6 | 11, 6, 6 |

Crash sans doublon : oui ; doublons ≤ réponses perdues : oui ; l'idempotence réduit les doublons (D63) : non (écart 4 %).

Verdict H3 : **confirmée**.

## H4 : rattrapage après une panne du tiers (E02) ; seuil ≤ 60 s (E02, E05)

| Exp | Config | Rattrapage (s), étendue | Moyenne | ≤ 60 s |
|---|---|---|---|---|
| E02 | B | 9.7 à 10.3 | 10.1 | oui |
| E02 | B×10 | 7.8 à 8.2 | 8.0 | oui |
| E02 | C | 7.7 à 7.7 | 7.7 | oui |
| E02 | D | 7.6 à 8.0 | 7.8 | oui |
| E05 | D | 0.9 à 1.0 | 0.9 | oui |

D rattrape plus vite que B (D63) : oui (étendues séparées : oui, écart 22 %).

Verdict H4 : **confirmée**.

## H5 : latence nominale (E01) ; seuil p95 ≤ 5 s

Messages des 3 répétitions réunis (D65).

| Niveau | Config | Messages | p50 (ms) | p95 (ms) | Moyenne (ms) | p95 ≤ 5 s | Surcoût p50 sur C (ms) |
|---|---|---|---|---|---|---|---|
| lent | A | 453 | 180 | 354 | 197 | oui | -3 |
| lent | B | 451 | 846 | 1234 | 859 | oui | 663 |
| lent | B×10 | 452 | 234 | 455 | 257 | oui | 51 |
| lent | C | 451 | 183 | 355 | 200 | oui | – |
| lent | D | 453 | 460 | 736 | 455 | oui | 277 |
| rapide | A | 2881 | 18 | 61 | 24 | oui | -2 |
| rapide | B | 2880 | 414 | 684 | 413 | oui | 394 |
| rapide | B×10 | 2882 | 127 | 334 | 148 | oui | 107 |
| rapide | C | 2882 | 20 | 62 | 26 | oui | – |
| rapide | D | 2882 | 287 | 515 | 288 | oui | 267 |

Verdict H5 (surcoût de B et D dans [250 ; 1000] ms, deux niveaux) : **confirmée**.

## H6 : charge élevée (E07), débit livré

Débit livré (msg/s) sur la seconde moitié de la fenêtre de charge.

| Niveau | Débit envoyé | B | B×10 | C | D | H6a : D mieux que B | H6b : D mieux que B×10 |
|---|---|---|---|---|---|---|---|
| lent | 24 | 5.1 à 5.4 | 24.0 à 24.1 | 23.7 à 23.9 | 23.8 à 24.0 | oui (356 %) | non (1 %) |
| lent | 60 | 5.1 à 5.4 | 24.0 à 24.1 | 24.0 à 24.0 | 24.0 à 24.2 | oui (357 %) | non (0 %) |
| rapide | 224 | 36.8 à 45.0 | 222.3 à 223.4 | 220.8 à 222.4 | 208.8 à 223.1 | oui (419 %) | non (2 %) |
| rapide | 560 | 37.2 à 46.5 | 223.7 à 227.9 | 224.2 à 224.4 | 224.2 à 225.2 | oui (434 %) | non (0 %) |

Verdict H6a (D mieux que B partout) : **confirmée**. Verdict H6b (D jamais mieux que B×10) : **confirmée**.

## H7 : coût de D face à B (E01, E07) ; surcoût mémoire ≤ 200 Mio

Mémoire : maximum de la somme des conteneurs applicatifs (Redis compris pour C et D, mock exclu). CPU rapporté sans verdict (D66).

| Exp | Niveau | Débit | Mémoire B (Mio) | Mémoire D (Mio) | D plus que B | Surcoût moyen | WAL/msg B (Kio) | WAL/msg D (Kio) | D plus que B | CPU B / D (%) |
|---|---|---|---|---|---|---|---|---|---|---|
| E01 | lent | 2.5 | 70.6 à 74.6 | 156.0 à 158.0 | oui (116 %) | 84 Mio | 1.56 à 1.67 | 2.30 à 2.47 | oui (48 %) | 4.0 / 7.3 |
| E01 | rapide | 16 | 87.3 à 93.6 | 159.2 à 160.5 | oui (75 %) | 69 Mio | 1.20 à 1.40 | 1.95 à 2.11 | oui (54 %) | 8.3 / 12.7 |
| E07 | lent | 24 | 77.6 à 79.8 | 189.2 à 196.4 | oui (144 %) | 113 Mio | 1.50 à 1.73 | 1.98 à 2.16 | oui (27 %) | 4.6 / 18.5 |
| E07 | lent | 60 | 97.3 à 101.3 | 345.5 à 364.3 | oui (258 %) | 255 Mio | 1.72 à 1.77 | 2.84 à 3.16 | oui (71 %) | 3.6 / 13.0 |
| E07 | rapide | 224 | 189.0 à 217.0 | 381.4 à 416.8 | oui (98 %) | 195 Mio | 1.42 à 1.61 | 1.96 à 2.04 | oui (31 %) | 13.6 / 43.9 |
| E07 | rapide | 560 | 196.2 à 224.7 | 522.9 à 550.5 | oui (158 %) | 328 Mio | 1.54 à 1.57 | 2.81 à 3.13 | oui (92 %) | 10.7 / 31.2 |

Verdict H7 : **confirmée**. Surcoût mémoire au-delà de 200 Mio : E07 lent 60 ; E07 rapide 560.

## Seuil de doublons hors E06 (0 sans réponse perdue)

Aucun doublon en B, B×10 ou D hors E06.

## Synthèse

| Hypothèse | Verdict |
|---|---|
| H1 | **confirmée** |
| H2 | **réfutée** |
| H3 | **confirmée** |
| H4 | **confirmée** |
| H5 | **confirmée** |
| H6a | **confirmée** |
| H6b | **confirmée** |
| H7 | **confirmée** |
| H8 | voir `docs/GRILLE_COMPLEXITE.md` (décompte sur le code, D82) |

H3, H6a et H6b ont été reformulées après le calibrage : leur verdict est un constat confirmé, pas une prédiction vérifiée (canvas, § 4).
