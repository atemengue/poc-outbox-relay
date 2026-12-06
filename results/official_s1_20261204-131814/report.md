# Campagne de calibrage

> Runs de **calibrage** : ces chiffres servent à fixer les seuils et les paramètres des runs officiels ; ce ne sont **pas** des résultats. « Perdus » compte aussi les messages encore en attente quand le run n'est pas rattrapé (colonne « Rattrapé » à non) : ce sont alors des messages **non livrés à la fin**, pas des pertes.

## Livraison

Valide (D73) : « non » si un trou de plus de `MAX_SAMPLE_GAP_S` sépare deux relevés du retard (veille du Mac, VM suspendue) ; le run est alors à refaire. « ? » : run antérieur au garde-fou.

| Exp | Config | Variante | Débit (req/s) | Valide | Créés | Livrés | Perdus | Doublons | Refus 503 | Refus 429 | Rattrapage (s) | Retard après charge (s) | Débit livré (msg/s) | Rattrapé |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| E01 | fire_and_forget | lent, r1 | 2.5 | oui | 151 | 151 | 0 | 0 | 0 | 0 | - | 0.0 | 2.5 | oui |
| E01 | fire_and_forget | rapide, r1 | 16 | oui | 961 | 961 | 0 | 0 | 0 | 0 | - | 0.0 | 16.0 | oui |
| E01 | outbox | lent, r1 | 2.5 | oui | 150 | 150 | 0 | 0 | 0 | 0 | - | 0.0 | 2.5 | oui |
| E01 | outbox | rapide, r1 | 16 | oui | 960 | 960 | 0 | 0 | 0 | 0 | - | 0.1 | 16.0 | oui |
| E01 | outbox | lent, 10 workers, r1 | 2.5 | oui | 150 | 150 | 0 | 0 | 0 | 0 | - | 0.0 | 2.5 | oui |
| E01 | outbox | rapide, 10 workers, r1 | 16 | oui | 961 | 961 | 0 | 0 | 0 | 0 | - | 0.0 | 16.0 | oui |
| E01 | bullmq | lent, r1 | 2.5 | oui | 150 | 150 | 0 | 0 | 0 | 0 | - | 0.0 | 2.5 | oui |
| E01 | bullmq | rapide, r1 | 16 | oui | 961 | 961 | 0 | 0 | 0 | 0 | - | 0.0 | 16.0 | oui |
| E01 | outbox_relay_bullmq | lent, r1 | 2.5 | oui | 151 | 151 | 0 | 0 | 0 | 0 | - | 0.0 | 2.5 | oui |
| E01 | outbox_relay_bullmq | rapide, r1 | 16 | oui | 961 | 961 | 0 | 0 | 0 | 0 | - | 0.0 | 16.0 | oui |
| E02 | fire_and_forget | lent, r1 | 2.5 | oui | 150 | 125 | 25 | 0 | 25 | 0 | 0.0 | 0.0 | 2.1 | oui |
| E02 | outbox | lent, r1 | 2.5 | oui | 151 | 151 | 0 | 0 | 77 | 0 | 9.7 | 0.1 | 2.5 | oui |
| E02 | outbox | lent, 10 workers, r1 | 2.5 | oui | 151 | 151 | 0 | 0 | 70 | 0 | 8.2 | 0.0 | 2.5 | oui |
| E02 | bullmq | lent, r1 | 2.5 | oui | 151 | 151 | 0 | 0 | 72 | 0 | 7.7 | 0.0 | 2.5 | oui |
| E02 | outbox_relay_bullmq | lent, r1 | 2.5 | oui | 150 | 150 | 0 | 0 | 73 | 0 | 7.9 | 0.0 | 2.5 | oui |
| E01 | fire_and_forget | lent, r2 | 2.5 | oui | 151 | 151 | 0 | 0 | 0 | 0 | - | 0.0 | 2.5 | oui |
| E01 | fire_and_forget | rapide, r2 | 16 | oui | 960 | 960 | 0 | 0 | 0 | 0 | - | 0.0 | 16.0 | oui |
| E01 | outbox | lent, r2 | 2.5 | oui | 151 | 151 | 0 | 0 | 0 | 0 | - | 0.3 | 2.5 | oui |
| E01 | outbox | rapide, r2 | 16 | oui | 960 | 960 | 0 | 0 | 0 | 0 | - | 0.0 | 16.0 | oui |
| E01 | outbox | lent, 10 workers, r2 | 2.5 | oui | 151 | 151 | 0 | 0 | 0 | 0 | - | 0.0 | 2.5 | oui |
| E01 | outbox | rapide, 10 workers, r2 | 16 | oui | 960 | 960 | 0 | 0 | 0 | 0 | - | 0.0 | 16.0 | oui |
| E01 | bullmq | lent, r2 | 2.5 | oui | 151 | 151 | 0 | 0 | 0 | 0 | - | 0.0 | 2.5 | oui |
| E01 | bullmq | rapide, r2 | 16 | oui | 961 | 961 | 0 | 0 | 0 | 0 | - | 0.0 | 16.0 | oui |
| E01 | outbox_relay_bullmq | lent, r2 | 2.5 | oui | 151 | 151 | 0 | 0 | 0 | 0 | - | 0.2 | 2.5 | oui |
| E01 | outbox_relay_bullmq | rapide, r2 | 16 | oui | 960 | 960 | 0 | 0 | 0 | 0 | - | 0.0 | 16.1 | oui |
| E02 | fire_and_forget | lent, r2 | 2.5 | oui | 151 | 126 | 25 | 0 | 25 | 0 | 0.0 | 0.0 | 2.1 | oui |
| E02 | outbox | lent, r2 | 2.5 | oui | 150 | 150 | 0 | 0 | 79 | 0 | 10.2 | 0.3 | 2.5 | oui |
| E02 | outbox | lent, 10 workers, r2 | 2.5 | oui | 150 | 150 | 0 | 0 | 71 | 0 | 7.8 | 0.0 | 2.5 | oui |
| E02 | bullmq | lent, r2 | 2.5 | oui | 151 | 151 | 0 | 0 | 73 | 0 | 7.7 | 0.0 | 2.5 | oui |
| E02 | outbox_relay_bullmq | lent, r2 | 2.5 | oui | 151 | 151 | 0 | 0 | 74 | 0 | 8.0 | 0.3 | 2.5 | oui |
| E01 | fire_and_forget | lent, r3 | 2.5 | oui | 151 | 151 | 0 | 0 | 0 | 0 | - | 0.0 | 2.5 | oui |
| E01 | fire_and_forget | rapide, r3 | 16 | oui | 960 | 960 | 0 | 0 | 0 | 0 | - | 0.0 | 16.0 | oui |
| E01 | outbox | lent, r3 | 2.5 | oui | 150 | 150 | 0 | 0 | 0 | 0 | - | 0.1 | 2.5 | oui |
| E01 | outbox | rapide, r3 | 16 | oui | 960 | 960 | 0 | 0 | 0 | 0 | - | 0.0 | 16.0 | oui |
| E01 | outbox | lent, 10 workers, r3 | 2.5 | oui | 151 | 151 | 0 | 0 | 0 | 0 | - | 0.0 | 2.5 | oui |
| E01 | outbox | rapide, 10 workers, r3 | 16 | oui | 961 | 961 | 0 | 0 | 0 | 0 | - | 0.0 | 16.0 | oui |
| E01 | bullmq | lent, r3 | 2.5 | oui | 150 | 150 | 0 | 0 | 0 | 0 | - | 0.0 | 2.5 | oui |
| E01 | bullmq | rapide, r3 | 16 | oui | 960 | 960 | 0 | 0 | 0 | 0 | - | 0.0 | 16.0 | oui |
| E01 | outbox_relay_bullmq | lent, r3 | 2.5 | oui | 151 | 151 | 0 | 0 | 0 | 0 | - | 0.4 | 2.5 | oui |
| E01 | outbox_relay_bullmq | rapide, r3 | 16 | oui | 961 | 961 | 0 | 0 | 0 | 0 | - | 0.0 | 16.0 | oui |
| E02 | fire_and_forget | lent, r3 | 2.5 | oui | 151 | 126 | 25 | 0 | 25 | 0 | 0.0 | 0.0 | 2.1 | oui |
| E02 | outbox | lent, r3 | 2.5 | oui | 151 | 151 | 0 | 0 | 81 | 0 | 10.3 | 0.6 | 2.5 | oui |
| E02 | outbox | lent, 10 workers, r3 | 2.5 | oui | 151 | 151 | 0 | 0 | 75 | 0 | 7.9 | 0.0 | 2.5 | oui |
| E02 | bullmq | lent, r3 | 2.5 | oui | 151 | 151 | 0 | 0 | 71 | 0 | 7.7 | 0.0 | 2.5 | oui |
| E02 | outbox_relay_bullmq | lent, r3 | 2.5 | oui | 151 | 151 | 0 | 0 | 70 | 0 | 7.6 | 0.0 | 2.5 | oui |

## Latence

Délai de bout en bout : création du paiement → première réception par le mock. Webhook : durée de la requête HTTP vue par k6.

| Exp | Config | Variante | Débit | Bout en bout p50 / p95 / p99 (ms) | Webhook p95 (ms) | Itérations k6 abandonnées |
|---|---|---|---|---|---|---|
| E01 | fire_and_forget | lent, r1 | 2.5 | 189 / 354 / 487 | 355.6 | 0 |
| E01 | fire_and_forget | rapide, r1 | 16 | 19 / 61 / 92 | 63.5 | 0 |
| E01 | outbox | lent, r1 | 2.5 | 880 / 1233 / 1459 | 5.8 | 0 |
| E01 | outbox | rapide, r1 | 16 | 415 / 678 / 740 | 5.2 | 0 |
| E01 | outbox | lent, 10 workers, r1 | 2.5 | 235 / 441 / 504 | 6.4 | 0 |
| E01 | outbox | rapide, 10 workers, r1 | 16 | 139 / 351 / 410 | 5.5 | 0 |
| E01 | bullmq | lent, r1 | 2.5 | 191 / 355 / 489 | 7.2 | 0 |
| E01 | bullmq | rapide, r1 | 16 | 20 / 61 / 95 | 5.3 | 0 |
| E01 | outbox_relay_bullmq | lent, r1 | 2.5 | 467 / 751 / 779 | 6.0 | 0 |
| E01 | outbox_relay_bullmq | rapide, r1 | 16 | 283 / 511 / 544 | 5.2 | 0 |
| E02 | fire_and_forget | lent, r1 | 2.5 | 190 / 352 / 490 | 353.2 | 0 |
| E02 | outbox | lent, r1 | 2.5 | 1061 / 17296 / 17819 | 8.4 | 0 |
| E02 | outbox | lent, 10 workers, r1 | 2.5 | 274 / 7484 / 15454 | 6.1 | 0 |
| E02 | bullmq | lent, r1 | 2.5 | 211 / 7508 / 15391 | 6.8 | 0 |
| E02 | outbox_relay_bullmq | lent, r1 | 2.5 | 506 / 7822 / 15694 | 5.8 | 0 |
| E01 | fire_and_forget | lent, r2 | 2.5 | 180 / 341 / 431 | 342.9 | 0 |
| E01 | fire_and_forget | rapide, r2 | 16 | 19 / 62 / 104 | 64.8 | 0 |
| E01 | outbox | lent, r2 | 2.5 | 823 / 1234 / 1448 | 6.5 | 0 |
| E01 | outbox | rapide, r2 | 16 | 418 / 702 / 810 | 5.3 | 0 |
| E01 | outbox | lent, 10 workers, r2 | 2.5 | 233 / 464 / 590 | 6.7 | 0 |
| E01 | outbox | rapide, 10 workers, r2 | 16 | 121 / 321 / 389 | 5.4 | 0 |
| E01 | bullmq | lent, r2 | 2.5 | 185 / 345 / 431 | 8.0 | 0 |
| E01 | bullmq | rapide, r2 | 16 | 20 / 63 / 103 | 5.2 | 0 |
| E01 | outbox_relay_bullmq | lent, r2 | 2.5 | 446 / 736 / 870 | 6.4 | 0 |
| E01 | outbox_relay_bullmq | rapide, r2 | 16 | 289 / 518 / 568 | 4.9 | 0 |
| E02 | fire_and_forget | lent, r2 | 2.5 | 183 / 342 / 429 | 336.5 | 0 |
| E02 | outbox | lent, r2 | 2.5 | 1085 / 17659 / 17922 | 6.8 | 0 |
| E02 | outbox | lent, 10 workers, r2 | 2.5 | 238 / 7486 / 15426 | 7.7 | 0 |
| E02 | bullmq | lent, r2 | 2.5 | 202 / 7579 / 15495 | 6.6 | 0 |
| E02 | outbox_relay_bullmq | lent, r2 | 2.5 | 514 / 15407 / 15811 | 6.2 | 0 |
| E01 | fire_and_forget | lent, r3 | 2.5 | 165 / 366 / 518 | 382.5 | 0 |
| E01 | fire_and_forget | rapide, r3 | 16 | 18 / 59 / 85 | 61.4 | 0 |
| E01 | outbox | lent, r3 | 2.5 | 845 / 1234 / 1369 | 6.4 | 0 |
| E01 | outbox | rapide, r3 | 16 | 408 / 677 / 797 | 5.2 | 0 |
| E01 | outbox | lent, 10 workers, r3 | 2.5 | 238 / 473 / 630 | 5.9 | 0 |
| E01 | outbox | rapide, 10 workers, r3 | 16 | 121 / 331 / 392 | 5.3 | 0 |
| E01 | bullmq | lent, r3 | 2.5 | 167 / 371 / 517 | 7.0 | 0 |
| E01 | bullmq | rapide, r3 | 16 | 19 / 61 / 91 | 5.7 | 0 |
| E01 | outbox_relay_bullmq | lent, r3 | 2.5 | 454 / 717 / 877 | 6.0 | 0 |
| E01 | outbox_relay_bullmq | rapide, r3 | 16 | 286 / 514 / 540 | 5.0 | 0 |
| E02 | fire_and_forget | lent, r3 | 2.5 | 167 / 365 / 521 | 356.9 | 0 |
| E02 | outbox | lent, r3 | 2.5 | 1001 / 18114 / 18364 | 7.0 | 0 |
| E02 | outbox | lent, 10 workers, r3 | 2.5 | 287 / 15220 / 15771 | 6.5 | 0 |
| E02 | bullmq | lent, r3 | 2.5 | 193 / 7681 / 15572 | 7.6 | 0 |
| E02 | outbox_relay_bullmq | lent, r3 | 2.5 | 488 / 8066 / 15700 | 7.6 | 0 |

## Ressources

Processus applicatifs = api + workers + relay (le mock-mail fait partie du banc et n'est pas compté). CPU : somme des moyennes par conteneur. Mémoire : somme des maxima.

| Exp | Config | Variante | Débit | CPU app (%) | Mém app max (Mio) | CPU PostgreSQL (%) | WAL / msg (Kio) | Commits / msg | Updates / msg | Redis max (Mio) | Intervalle réel (s) |
|---|---|---|---|---|---|---|---|---|---|---|---|
| E01 | fire_and_forget | lent, r1 | 2.5 | 2.8 | 50.1 | 2.0 | 0.54 | 1.97 | 0.03 | 1.09 | 3.3 |
| E01 | fire_and_forget | rapide, r1 | 16 | 7.2 | 73.6 | 3.2 | 0.27 | 1.14 | 0.01 | 1.09 | 3.3 |
| E01 | outbox | lent, r1 | 2.5 | 4.5 | 75.4 | 2.7 | 1.60 | 2.39 | 1.07 | 1.11 | 3.3 |
| E01 | outbox | rapide, r1 | 16 | 8.4 | 100.0 | 4.7 | 1.20 | 1.29 | 1.01 | 1.13 | 3.2 |
| E01 | outbox | lent, 10 workers, r1 | 2.5 | 11.1 | 282.2 | 4.0 | 1.46 | 9.89 | 1.10 | 1.09 | 3.3 |
| E01 | outbox | rapide, 10 workers, r1 | 16 | 17.5 | 310.3 | 5.2 | 1.42 | 2.41 | 1.02 | 1.09 | 3.4 |
| E01 | bullmq | lent, r1 | 2.5 | 4.3 | 99.4 | 2.1 | 0.23 | 1.91 | 0.00 | 2.50 | 3.3 |
| E01 | bullmq | rapide, r1 | 16 | 11.7 | 120.7 | 2.9 | 0.25 | 1.14 | 0.01 | 3.70 | 3.3 |
| E01 | outbox_relay_bullmq | lent, r1 | 2.5 | 5.5 | 145.0 | 2.8 | 2.30 | 4.79 | 2.09 | 2.51 | 3.3 |
| E01 | outbox_relay_bullmq | rapide, r1 | 16 | 10.5 | 173.6 | 5.2 | 2.11 | 3.26 | 2.01 | 4.04 | 3.3 |
| E02 | fire_and_forget | lent, r1 | 2.5 | 3.1 | 48.0 | 2.3 | 0.23 | 1.96 | 0.00 | 1.09 | 3.3 |
| E02 | outbox | lent, r1 | 2.5 | 4.0 | 78.6 | 2.6 | 1.91 | 2.42 | 1.61 | 1.09 | 3.3 |
| E02 | outbox | lent, 10 workers, r1 | 2.5 | 12.5 | 291.9 | 4.0 | 1.63 | 9.81 | 1.56 | 1.09 | 3.4 |
| E02 | bullmq | lent, r1 | 2.5 | 5.5 | 97.9 | 2.3 | 0.32 | 1.91 | 0.03 | 2.61 | 3.3 |
| E02 | outbox_relay_bullmq | lent, r1 | 2.5 | 6.3 | 145.7 | 2.8 | 2.25 | 5.76 | 2.55 | 2.68 | 3.3 |
| E01 | fire_and_forget | lent, r2 | 2.5 | 3.2 | 49.1 | 2.4 | 0.28 | 1.97 | 0.03 | 1.09 | 3.3 |
| E01 | fire_and_forget | rapide, r2 | 16 | 6.8 | 70.3 | 3.1 | 0.25 | 1.14 | 0.01 | 1.13 | 3.3 |
| E01 | outbox | lent, r2 | 2.5 | 3.9 | 74.8 | 2.6 | 1.56 | 2.47 | 1.10 | 1.09 | 3.3 |
| E01 | outbox | rapide, r2 | 16 | 7.9 | 106.6 | 4.3 | 1.31 | 1.29 | 1.02 | 1.09 | 3.3 |
| E01 | outbox | lent, 10 workers, r2 | 2.5 | 12.6 | 283.9 | 4.1 | 1.45 | 9.82 | 1.10 | 1.09 | 3.4 |
| E01 | outbox | rapide, 10 workers, r2 | 16 | 17.1 | 305.9 | 5.0 | 1.26 | 2.39 | 1.02 | 1.09 | 3.4 |
| E01 | bullmq | lent, r2 | 2.5 | 4.6 | 93.9 | 2.2 | 0.31 | 1.92 | 0.03 | 2.47 | 3.3 |
| E01 | bullmq | rapide, r2 | 16 | 10.6 | 119.3 | 3.0 | 0.28 | 1.13 | 0.01 | 3.66 | 3.4 |
| E01 | outbox_relay_bullmq | lent, r2 | 2.5 | 5.4 | 147.0 | 2.6 | 2.39 | 4.81 | 2.10 | 2.55 | 3.3 |
| E01 | outbox_relay_bullmq | rapide, r2 | 16 | 11.3 | 173.0 | 5.3 | 1.96 | 3.24 | 1.99 | 3.99 | 3.4 |
| E02 | fire_and_forget | lent, r2 | 2.5 | 3.0 | 48.1 | 2.4 | 0.33 | 1.97 | 0.03 | 1.09 | 3.3 |
| E02 | outbox | lent, r2 | 2.5 | 3.6 | 76.4 | 2.5 | 1.86 | 2.45 | 1.59 | 1.09 | 3.3 |
| E02 | outbox | lent, 10 workers, r2 | 2.5 | 11.5 | 290.9 | 3.9 | 1.66 | 9.85 | 1.57 | 1.09 | 3.4 |
| E02 | bullmq | lent, r2 | 2.5 | 4.5 | 100.1 | 2.0 | 0.27 | 1.93 | 0.03 | 2.64 | 3.4 |
| E02 | outbox_relay_bullmq | lent, r2 | 2.5 | 6.6 | 159.2 | 3.1 | 2.32 | 5.83 | 2.58 | 2.68 | 3.3 |
| E01 | fire_and_forget | lent, r3 | 2.5 | 3.1 | 60.9 | 2.2 | 0.23 | 1.96 | 0.00 | 1.09 | 3.4 |
| E01 | fire_and_forget | rapide, r3 | 16 | 6.7 | 65.3 | 3.1 | 0.25 | 1.15 | 0.01 | 1.09 | 3.3 |
| E01 | outbox | lent, r3 | 2.5 | 3.7 | 74.0 | 2.6 | 1.67 | 2.43 | 1.10 | 1.13 | 3.3 |
| E01 | outbox | rapide, r3 | 16 | 8.5 | 104.3 | 4.6 | 1.40 | 1.28 | 1.02 | 1.13 | 3.3 |
| E01 | outbox | lent, 10 workers, r3 | 2.5 | 11.0 | 292.4 | 4.0 | 1.60 | 9.83 | 1.07 | 1.09 | 3.3 |
| E01 | outbox | rapide, 10 workers, r3 | 16 | 22.8 | 292.1 | 5.2 | 1.26 | 2.40 | 1.02 | 1.13 | 3.3 |
| E01 | bullmq | lent, r3 | 2.5 | 3.9 | 100.0 | 2.1 | 0.28 | 1.92 | 0.03 | 2.49 | 3.3 |
| E01 | bullmq | rapide, r3 | 16 | 10.4 | 115.8 | 3.0 | 0.26 | 1.14 | 0.01 | 3.65 | 3.3 |
| E01 | outbox_relay_bullmq | lent, r3 | 2.5 | 5.3 | 145.9 | 2.9 | 2.47 | 4.85 | 2.11 | 2.56 | 3.4 |
| E01 | outbox_relay_bullmq | rapide, r3 | 16 | 9.6 | 166.5 | 5.1 | 1.95 | 3.26 | 1.99 | 3.99 | 3.3 |
| E02 | fire_and_forget | lent, r3 | 2.5 | 2.7 | 48.4 | 2.4 | 0.27 | 1.97 | 0.03 | 1.09 | 3.4 |
| E02 | outbox | lent, r3 | 2.5 | 4.2 | 78.1 | 3.0 | 1.59 | 2.46 | 1.60 | 1.09 | 3.3 |
| E02 | outbox | lent, 10 workers, r3 | 2.5 | 12.0 | 289.7 | 4.0 | 2.08 | 9.84 | 1.60 | 1.09 | 3.4 |
| E02 | bullmq | lent, r3 | 2.5 | 5.0 | 97.6 | 2.3 | 0.29 | 1.93 | 0.03 | 2.65 | 3.3 |
| E02 | outbox_relay_bullmq | lent, r3 | 2.5 | 7.2 | 146.5 | 3.3 | 2.07 | 5.70 | 2.54 | 2.62 | 3.4 |

## Dossiers

- `results/20261204-131816_E01_fire_and_forget_r1`
- `results/20261204-131931_E01_fire_and_forget_r1`
- `results/20261204-132045_E01_outbox_r1`
- `results/20261204-132158_E01_outbox_r1`
- `results/20261204-132313_E01_outboxx10_r1`
- `results/20261204-132430_E01_outboxx10_r1`
- `results/20261204-132550_E01_bullmq_r1`
- `results/20261204-132708_E01_bullmq_r1`
- `results/20261204-132822_E01_outbox_relay_bullmq_r1`
- `results/20261204-132936_E01_outbox_relay_bullmq_r1`
- `results/20261204-133051_E02_fire_and_forget_r1`
- `results/20261204-133206_E02_outbox_r1`
- `results/20261204-133320_E02_outboxx10_r1`
- `results/20261204-133436_E02_bullmq_r1`
- `results/20261204-133552_E02_outbox_relay_bullmq_r1`
- `results/20261204-133706_E01_fire_and_forget_r2`
- `results/20261204-133821_E01_fire_and_forget_r2`
- `results/20261204-133934_E01_outbox_r2`
- `results/20261204-134049_E01_outbox_r2`
- `results/20261204-134203_E01_outboxx10_r2`
- `results/20261204-134319_E01_outboxx10_r2`
- `results/20261204-134437_E01_bullmq_r2`
- `results/20261204-134553_E01_bullmq_r2`
- `results/20261204-134707_E01_outbox_relay_bullmq_r2`
- `results/20261204-134823_E01_outbox_relay_bullmq_r2`
- `results/20261204-134938_E02_fire_and_forget_r2`
- `results/20261204-135052_E02_outbox_r2`
- `results/20261204-135206_E02_outboxx10_r2`
- `results/20261204-135323_E02_bullmq_r2`
- `results/20261204-135438_E02_outbox_relay_bullmq_r2`
- `results/20261204-135553_E01_fire_and_forget_r3`
- `results/20261204-135707_E01_fire_and_forget_r3`
- `results/20261204-135821_E01_outbox_r3`
- `results/20261204-135935_E01_outbox_r3`
- `results/20261204-140050_E01_outboxx10_r3`
- `results/20261204-140212_E01_outboxx10_r3`
- `results/20261204-140330_E01_bullmq_r3`
- `results/20261204-140446_E01_bullmq_r3`
- `results/20261204-140601_E01_outbox_relay_bullmq_r3`
- `results/20261204-140716_E01_outbox_relay_bullmq_r3`
- `results/20261204-140831_E02_fire_and_forget_r3`
- `results/20261204-140945_E02_outbox_r3`
- `results/20261204-141100_E02_outboxx10_r3`
- `results/20261204-141216_E02_bullmq_r3`
- `results/20261204-141332_E02_outbox_relay_bullmq_r3`
