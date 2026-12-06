# Campagne de calibrage

> Runs de **calibrage** : ces chiffres servent à fixer les seuils et les paramètres des runs officiels ; ce ne sont **pas** des résultats. « Perdus » compte aussi les messages encore en attente quand le run n'est pas rattrapé (colonne « Rattrapé » à non) : ce sont alors des messages **non livrés à la fin**, pas des pertes.

## Livraison

Valide (D73) : « non » si un trou de plus de `MAX_SAMPLE_GAP_S` sépare deux relevés du retard (veille du Mac, VM suspendue) ; le run est alors à refaire. « ? » : run antérieur au garde-fou.

| Exp | Config | Variante | Débit (req/s) | Valide | Créés | Livrés | Perdus | Doublons | Refus 503 | Refus 429 | Rattrapage (s) | Retard après charge (s) | Débit livré (msg/s) | Rattrapé |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| E03 | fire_and_forget | lent, r1 | 2.5 | oui | 142 | 141 | 1 | 0 | 0 | 0 | 0.0 | 0.0 | 2.4 | oui |
| E03 | outbox | lent, r1 | 2.5 | oui | 142 | 142 | 0 | 0 | 0 | 0 | 0.0 | 0.2 | 2.4 | oui |
| E03 | bullmq | lent, r1 | 2.5 | oui | 142 | 141 | 1 | 0 | 0 | 0 | 0.0 | 0.0 | 2.4 | oui |
| E03 | outbox_relay_bullmq | lent, r1 | 2.5 | oui | 143 | 143 | 0 | 0 | 0 | 0 | 0.0 | 0.1 | 2.4 | oui |
| E04 | bullmq | lent, redis kill, r1 | 24 | oui | 1440 | 1269 | 171 | 0 | 0 | 0 | 0.0 | 0.0 | 21.1 | oui |
| E04 | bullmq | lent, redis kill, AOF, r1 | 24 | oui | 1440 | 1271 | 169 | 0 | 0 | 0 | 0.0 | 0.0 | 21.2 | oui |
| E04 | outbox_relay_bullmq | lent, redis kill, r1 | 24 | oui | 1441 | 1441 | 0 | 0 | 0 | 1526 | 131.3 | 480.9 | 2.7 | oui |
| E04 | outbox_relay_bullmq | lent, redis kill, AOF, r1 | 24 | oui | 1441 | 1441 | 0 | 0 | 0 | 1439 | 131.4 | 225.2 | 5.1 | oui |
| E05 | outbox_relay_bullmq | lent, r1 | 2.5 | oui | 151 | 151 | 0 | 0 | 0 | 0 | 0.9 | 0.0 | 2.5 | oui |
| E06 | outbox_relay_bullmq | lent, keep 1000, idem on, r1 | 2.5 | oui | 151 | 151 | 0 | 0 | 0 | 0 | 0.5 | 0.0 | 2.5 | oui |
| E06 | outbox_relay_bullmq | lent, réponses perdues 5 %, idem on, r1 | 2.5 | oui | 150 | 150 | 0 | 10 | 0 | 0 | - | 0.0 | 2.7 | oui |
| E06 | outbox_relay_bullmq | lent, keep 1000, idem off, r1 | 2.5 | oui | 151 | 151 | 0 | 0 | 0 | 0 | 0.5 | 0.2 | 2.5 | oui |
| E06 | outbox_relay_bullmq | lent, réponses perdues 5 %, idem off, r1 | 2.5 | oui | 151 | 151 | 0 | 11 | 0 | 0 | - | 0.0 | 2.7 | oui |
| E03 | fire_and_forget | lent, r2 | 2.5 | oui | 143 | 142 | 1 | 0 | 0 | 0 | 0.0 | 0.0 | 2.4 | oui |
| E03 | outbox | lent, r2 | 2.5 | oui | 143 | 143 | 0 | 0 | 0 | 0 | 0.0 | 0.4 | 2.4 | oui |
| E03 | bullmq | lent, r2 | 2.5 | oui | 143 | 142 | 1 | 0 | 0 | 0 | 0.0 | 0.0 | 2.4 | oui |
| E03 | outbox_relay_bullmq | lent, r2 | 2.5 | oui | 143 | 143 | 0 | 0 | 0 | 0 | 0.0 | 0.0 | 2.4 | oui |
| E04 | bullmq | lent, redis kill, r2 | 24 | oui | 1441 | 1276 | 165 | 0 | 0 | 0 | 0.0 | 0.0 | 21.3 | oui |
| E04 | bullmq | lent, redis kill, AOF, r2 | 24 | oui | 1440 | 1269 | 171 | 0 | 0 | 0 | 1.9 | 0.0 | 21.1 | oui |
| E04 | outbox_relay_bullmq | lent, redis kill, r2 | 24 | oui | 1441 | 1441 | 0 | 0 | 0 | 1391 | 131.5 | 480.9 | 2.7 | oui |
| E04 | outbox_relay_bullmq | lent, redis kill, AOF, r2 | 24 | oui | 1441 | 1441 | 0 | 0 | 0 | 1523 | 131.4 | 225.0 | 5.1 | oui |
| E05 | outbox_relay_bullmq | lent, r2 | 2.5 | oui | 151 | 151 | 0 | 0 | 0 | 0 | 0.9 | 0.2 | 2.5 | oui |
| E06 | outbox_relay_bullmq | lent, keep 1000, idem on, r2 | 2.5 | oui | 151 | 151 | 0 | 0 | 0 | 0 | 0.5 | 0.0 | 2.5 | oui |
| E06 | outbox_relay_bullmq | lent, réponses perdues 5 %, idem on, r2 | 2.5 | oui | 150 | 150 | 0 | 6 | 0 | 0 | - | 0.0 | 2.6 | oui |
| E06 | outbox_relay_bullmq | lent, keep 1000, idem off, r2 | 2.5 | oui | 151 | 151 | 0 | 0 | 0 | 0 | 0.5 | 0.0 | 2.5 | oui |
| E06 | outbox_relay_bullmq | lent, réponses perdues 5 %, idem off, r2 | 2.5 | oui | 151 | 151 | 0 | 6 | 0 | 0 | - | 0.1 | 2.6 | oui |
| E03 | fire_and_forget | lent, r3 | 2.5 | oui | 143 | 142 | 1 | 0 | 0 | 0 | 0.0 | 0.0 | 2.4 | oui |
| E03 | outbox | lent, r3 | 2.5 | oui | 141 | 141 | 0 | 0 | 0 | 0 | 0.0 | 0.0 | 2.4 | oui |
| E03 | bullmq | lent, r3 | 2.5 | oui | 142 | 141 | 1 | 0 | 0 | 0 | 0.0 | 0.0 | 2.4 | oui |
| E03 | outbox_relay_bullmq | lent, r3 | 2.5 | oui | 142 | 142 | 0 | 0 | 0 | 0 | 0.0 | 0.1 | 2.4 | oui |
| E04 | bullmq | lent, redis kill, r3 | 24 | oui | 1441 | 1272 | 169 | 0 | 0 | 2 | 0.0 | 0.0 | 21.1 | oui |
| E04 | bullmq | lent, redis kill, AOF, r3 | 24 | oui | 1441 | 1254 | 187 | 0 | 0 | 0 | 0.0 | 0.0 | 20.9 | oui |
| E04 | outbox_relay_bullmq | lent, redis kill, r3 | 24 | oui | 1441 | 1441 | 0 | 0 | 0 | 1523 | 68.6 | 482.8 | 2.7 | oui |
| E04 | outbox_relay_bullmq | lent, redis kill, AOF, r3 | 24 | oui | 1441 | 1441 | 0 | 0 | 0 | 1399 | 131.4 | 480.9 | 2.7 | oui |
| E05 | outbox_relay_bullmq | lent, r3 | 2.5 | oui | 151 | 151 | 0 | 0 | 0 | 0 | 1.0 | 0.1 | 2.5 | oui |
| E06 | outbox_relay_bullmq | lent, keep 1000, idem on, r3 | 2.5 | oui | 151 | 151 | 0 | 0 | 0 | 0 | 0.5 | 0.3 | 2.5 | oui |
| E06 | outbox_relay_bullmq | lent, réponses perdues 5 %, idem on, r3 | 2.5 | oui | 151 | 151 | 0 | 6 | 0 | 0 | - | 0.2 | 2.6 | oui |
| E06 | outbox_relay_bullmq | lent, keep 1000, idem off, r3 | 2.5 | oui | 151 | 151 | 0 | 0 | 0 | 0 | 0.5 | 0.3 | 2.5 | oui |
| E06 | outbox_relay_bullmq | lent, réponses perdues 5 %, idem off, r3 | 2.5 | oui | 150 | 150 | 0 | 6 | 0 | 0 | - | 0.0 | 2.6 | oui |

## Latence

Délai de bout en bout : création du paiement → première réception par le mock. Webhook : durée de la requête HTTP vue par k6.

| Exp | Config | Variante | Débit | Bout en bout p50 / p95 / p99 (ms) | Webhook p95 (ms) | Itérations k6 abandonnées |
|---|---|---|---|---|---|---|
| E03 | fire_and_forget | lent, r1 | 2.5 | 192 / 352 / 490 | 356.5 | 7 |
| E03 | outbox | lent, r1 | 2.5 | 932 / 1295 / 1406 | 8.8 | 7 |
| E03 | bullmq | lent, r1 | 2.5 | 192 / 355 / 491 | 7.1 | 7 |
| E03 | outbox_relay_bullmq | lent, r1 | 2.5 | 464 / 734 / 831 | 6.8 | 7 |
| E04 | bullmq | lent, redis kill, r1 | 24 | 176 / 340 / 427 | 4.8 | 0 |
| E04 | bullmq | lent, redis kill, AOF, r1 | 24 | 176 / 341 / 428 | 4.8 | 0 |
| E04 | outbox_relay_bullmq | lent, redis kill, r1 | 24 | 668 / 131223 / 258570 | 4.2 | 0 |
| E04 | outbox_relay_bullmq | lent, redis kill, AOF, r1 | 24 | 636 / 130930 / 258444 | 4.2 | 0 |
| E05 | outbox_relay_bullmq | lent, r1 | 2.5 | 504 / 9135 / 11488 | 6.2 | 0 |
| E06 | outbox_relay_bullmq | lent, keep 1000, idem on, r1 | 2.5 | 465 / 1669 / 3980 | 5.7 | 0 |
| E06 | outbox_relay_bullmq | lent, réponses perdues 5 %, idem on, r1 | 2.5 | 429 / 734 / 838 | 5.9 | 0 |
| E06 | outbox_relay_bullmq | lent, keep 1000, idem off, r1 | 2.5 | 477 / 1734 / 4077 | 6.8 | 0 |
| E06 | outbox_relay_bullmq | lent, réponses perdues 5 %, idem off, r1 | 2.5 | 462 / 686 / 788 | 7.3 | 0 |
| E03 | fire_and_forget | lent, r2 | 2.5 | 177 / 340 / 430 | 341.7 | 7 |
| E03 | outbox | lent, r2 | 2.5 | 818 / 1410 / 1700 | 16.0 | 7 |
| E03 | bullmq | lent, r2 | 2.5 | 178 / 339 / 437 | 7.7 | 7 |
| E03 | outbox_relay_bullmq | lent, r2 | 2.5 | 450 / 706 / 907 | 7.1 | 7 |
| E04 | bullmq | lent, redis kill, r2 | 24 | 179 / 347 / 454 | 4.7 | 0 |
| E04 | bullmq | lent, redis kill, AOF, r2 | 24 | 180 / 342 / 460 | 5.0 | 0 |
| E04 | outbox_relay_bullmq | lent, redis kill, r2 | 24 | 620 / 131471 / 258710 | 4.5 | 0 |
| E04 | outbox_relay_bullmq | lent, redis kill, AOF, r2 | 24 | 649 / 68990 / 258295 | 5.9 | 0 |
| E05 | outbox_relay_bullmq | lent, r2 | 2.5 | 512 / 8884 / 11366 | 6.0 | 0 |
| E06 | outbox_relay_bullmq | lent, keep 1000, idem on, r2 | 2.5 | 476 / 1702 / 3947 | 6.1 | 0 |
| E06 | outbox_relay_bullmq | lent, réponses perdues 5 %, idem on, r2 | 2.5 | 452 / 737 / 867 | 5.6 | 0 |
| E06 | outbox_relay_bullmq | lent, keep 1000, idem off, r2 | 2.5 | 488 / 1509 / 3892 | 5.8 | 0 |
| E06 | outbox_relay_bullmq | lent, réponses perdues 5 %, idem off, r2 | 2.5 | 448 / 697 / 771 | 5.8 | 0 |
| E03 | fire_and_forget | lent, r3 | 2.5 | 166 / 369 / 520 | 372.5 | 7 |
| E03 | outbox | lent, r3 | 2.5 | 843 / 1215 / 1381 | 18.9 | 7 |
| E03 | bullmq | lent, r3 | 2.5 | 165 / 369 / 523 | 8.1 | 7 |
| E03 | outbox_relay_bullmq | lent, r3 | 2.5 | 455 / 721 / 844 | 7.3 | 7 |
| E04 | bullmq | lent, redis kill, r3 | 24 | 186 / 441 / 761 | 90.3 | 0 |
| E04 | bullmq | lent, redis kill, AOF, r3 | 24 | 177 / 348 / 439 | 22.0 | 0 |
| E04 | outbox_relay_bullmq | lent, redis kill, r3 | 24 | 653 / 131445 / 258826 | 8.0 | 0 |
| E04 | outbox_relay_bullmq | lent, redis kill, AOF, r3 | 24 | 627 / 131183 / 258655 | 4.3 | 0 |
| E05 | outbox_relay_bullmq | lent, r3 | 2.5 | 517 / 8587 / 11107 | 5.6 | 0 |
| E06 | outbox_relay_bullmq | lent, keep 1000, idem on, r3 | 2.5 | 488 / 1430 / 4001 | 6.8 | 0 |
| E06 | outbox_relay_bullmq | lent, réponses perdues 5 %, idem on, r3 | 2.5 | 478 / 668 / 798 | 6.4 | 0 |
| E06 | outbox_relay_bullmq | lent, keep 1000, idem off, r3 | 2.5 | 482 / 1709 / 4055 | 6.9 | 0 |
| E06 | outbox_relay_bullmq | lent, réponses perdues 5 %, idem off, r3 | 2.5 | 420 / 698 / 837 | 6.1 | 0 |

## Ressources

Processus applicatifs = api + workers + relay (le mock-mail fait partie du banc et n'est pas compté). CPU : somme des moyennes par conteneur. Mémoire : somme des maxima.

| Exp | Config | Variante | Débit | CPU app (%) | Mém app max (Mio) | CPU PostgreSQL (%) | WAL / msg (Kio) | Commits / msg | Updates / msg | Redis max (Mio) | Intervalle réel (s) |
|---|---|---|---|---|---|---|---|---|---|---|---|
| E03 | fire_and_forget | lent, r1 | 2.5 | 3.9 | 52.2 | 2.5 | 0.42 | 2.04 | 0.04 | 1.09 | 3.3 |
| E03 | outbox | lent, r1 | 2.5 | 4.0 | 76.1 | 3.5 | 1.66 | 2.56 | 1.11 | 1.09 | 3.3 |
| E03 | bullmq | lent, r1 | 2.5 | 4.1 | 100.8 | 2.0 | 0.23 | 1.97 | 0.00 | 2.48 | 3.3 |
| E03 | outbox_relay_bullmq | lent, r1 | 2.5 | 5.1 | 148.3 | 2.5 | 2.71 | 4.90 | 2.12 | 2.56 | 3.3 |
| E04 | bullmq | lent, redis kill, r1 | 24 | 13.2 | 143.9 | 3.1 | 0.26 | 1.09 | 0.00 | 3.35 | 3.3 |
| E04 | bullmq | lent, redis kill, AOF, r1 | 24 | 12.4 | 127.7 | 2.9 | 0.25 | 1.08 | 0.00 | 3.83 | 3.3 |
| E04 | outbox_relay_bullmq | lent, redis kill, r1 | 24 | 3.5 | 261.0 | 3.9 | 2.39 | 7.68 | 3.09 | 4.90 | 3.3 |
| E04 | outbox_relay_bullmq | lent, redis kill, AOF, r1 | 24 | 4.6 | 248.6 | 4.5 | 2.34 | 6.29 | 2.99 | 5.25 | 3.3 |
| E05 | outbox_relay_bullmq | lent, r1 | 2.5 | 5.8 | 150.7 | 2.6 | 2.48 | 4.72 | 2.10 | 2.60 | 3.3 |
| E06 | outbox_relay_bullmq | lent, keep 1000, idem on, r1 | 2.5 | 5.9 | 148.1 | 2.6 | 2.43 | 4.79 | 2.10 | 2.58 | 3.3 |
| E06 | outbox_relay_bullmq | lent, réponses perdues 5 %, idem on, r1 | 2.5 | 5.5 | 145.1 | 2.7 | 2.65 | 4.90 | 2.16 | 2.65 | 3.3 |
| E06 | outbox_relay_bullmq | lent, keep 1000, idem off, r1 | 2.5 | 5.3 | 148.4 | 2.5 | 1.73 | 3.73 | 2.05 | 2.55 | 3.3 |
| E06 | outbox_relay_bullmq | lent, réponses perdues 5 %, idem off, r1 | 2.5 | 5.8 | 144.2 | 2.8 | 1.84 | 3.84 | 2.16 | 2.67 | 3.3 |
| E03 | fire_and_forget | lent, r2 | 2.5 | 2.5 | 50.4 | 2.3 | 0.32 | 2.01 | 0.03 | 1.11 | 3.3 |
| E03 | outbox | lent, r2 | 2.5 | 10.7 | 78.8 | 3.6 | 1.84 | 2.52 | 1.10 | 1.09 | 3.4 |
| E03 | bullmq | lent, r2 | 2.5 | 4.2 | 100.3 | 2.5 | 0.28 | 1.97 | 0.03 | 2.47 | 3.2 |
| E03 | outbox_relay_bullmq | lent, r2 | 2.5 | 6.2 | 147.6 | 3.0 | 1.94 | 4.83 | 2.05 | 2.55 | 3.3 |
| E04 | bullmq | lent, redis kill, r2 | 24 | 15.0 | 127.5 | 2.9 | 0.27 | 1.08 | 0.00 | 3.44 | 3.2 |
| E04 | bullmq | lent, redis kill, AOF, r2 | 24 | 13.5 | 128.1 | 3.2 | 0.25 | 1.09 | 0.00 | 3.85 | 3.3 |
| E04 | outbox_relay_bullmq | lent, redis kill, r2 | 24 | 3.2 | 246.7 | 4.2 | 2.43 | 7.48 | 2.99 | 4.88 | 3.3 |
| E04 | outbox_relay_bullmq | lent, redis kill, AOF, r2 | 24 | 6.6 | 255.6 | 4.8 | 2.33 | 6.42 | 3.06 | 5.24 | 3.3 |
| E05 | outbox_relay_bullmq | lent, r2 | 2.5 | 4.9 | 147.9 | 3.3 | 2.29 | 4.74 | 2.05 | 2.55 | 3.3 |
| E06 | outbox_relay_bullmq | lent, keep 1000, idem on, r2 | 2.5 | 5.6 | 145.6 | 2.9 | 2.24 | 4.81 | 2.10 | 2.54 | 3.3 |
| E06 | outbox_relay_bullmq | lent, réponses perdues 5 %, idem on, r2 | 2.5 | 5.9 | 155.3 | 2.9 | 2.06 | 4.85 | 2.13 | 2.58 | 3.4 |
| E06 | outbox_relay_bullmq | lent, keep 1000, idem off, r2 | 2.5 | 5.6 | 147.8 | 3.0 | 2.58 | 3.74 | 2.09 | 2.58 | 3.3 |
| E06 | outbox_relay_bullmq | lent, réponses perdues 5 %, idem off, r2 | 2.5 | 5.2 | 142.8 | 2.3 | 1.75 | 3.78 | 2.09 | 2.63 | 3.3 |
| E03 | fire_and_forget | lent, r3 | 2.5 | 2.8 | 50.9 | 2.3 | 0.30 | 2.04 | 0.03 | 1.09 | 3.3 |
| E03 | outbox | lent, r3 | 2.5 | 6.1 | 74.6 | 3.9 | 1.40 | 2.52 | 1.11 | 1.09 | 3.4 |
| E03 | bullmq | lent, r3 | 2.5 | 5.4 | 97.5 | 1.7 | 0.45 | 1.99 | 0.04 | 2.45 | 3.3 |
| E03 | outbox_relay_bullmq | lent, r3 | 2.5 | 7.1 | 148.3 | 2.7 | 2.23 | 4.88 | 2.06 | 2.52 | 3.3 |
| E04 | bullmq | lent, redis kill, r3 | 24 | 22.5 | 144.8 | 6.3 | 0.26 | 1.10 | 0.00 | 3.55 | 3.4 |
| E04 | bullmq | lent, redis kill, AOF, r3 | 24 | 23.7 | 125.2 | 4.6 | 0.26 | 1.09 | 0.00 | 3.79 | 3.4 |
| E04 | outbox_relay_bullmq | lent, redis kill, r3 | 24 | 4.5 | 232.4 | 4.7 | 2.40 | 7.67 | 3.08 | 4.95 | 3.3 |
| E04 | outbox_relay_bullmq | lent, redis kill, AOF, r3 | 24 | 3.6 | 237.9 | 4.0 | 2.79 | 7.49 | 3.00 | 5.19 | 3.3 |
| E05 | outbox_relay_bullmq | lent, r3 | 2.5 | 6.1 | 148.8 | 2.5 | 2.53 | 4.72 | 2.11 | 2.60 | 3.2 |
| E06 | outbox_relay_bullmq | lent, keep 1000, idem on, r3 | 2.5 | 7.2 | 151.7 | 3.0 | 2.70 | 4.81 | 2.09 | 2.58 | 3.3 |
| E06 | outbox_relay_bullmq | lent, réponses perdues 5 %, idem on, r3 | 2.5 | 5.2 | 145.6 | 2.9 | 1.85 | 4.82 | 2.09 | 2.63 | 3.3 |
| E06 | outbox_relay_bullmq | lent, keep 1000, idem off, r3 | 2.5 | 5.7 | 149.5 | 2.8 | 1.84 | 3.76 | 2.08 | 2.55 | 3.3 |
| E06 | outbox_relay_bullmq | lent, réponses perdues 5 %, idem off, r3 | 2.5 | 5.4 | 147.1 | 3.1 | 1.81 | 3.81 | 2.13 | 2.58 | 3.4 |

## Dossiers

- `results/20261204-141620_E03_fire_and_forget_r1`
- `results/20261204-141734_E03_outbox_r1`
- `results/20261204-141849_E03_bullmq_r1`
- `results/20261204-142004_E03_outbox_relay_bullmq_r1`
- `results/20261204-142119_E04_bullmq_r1`
- `results/20261204-142233_E04_bullmq_r1`
- `results/20261204-142347_E04_outbox_relay_bullmq_r1`
- `results/20261204-143303_E04_outbox_relay_bullmq_r1`
- `results/20261204-143805_E05_outbox_relay_bullmq_r1`
- `results/20261204-143920_E06_outbox_relay_bullmq_r1`
- `results/20261204-144035_E06_outbox_relay_bullmq_r1`
- `results/20261204-144150_E06_outbox_relay_bullmq_r1`
- `results/20261204-144306_E06_outbox_relay_bullmq_r1`
- `results/20261204-144421_E03_fire_and_forget_r2`
- `results/20261204-144535_E03_outbox_r2`
- `results/20261204-144650_E03_bullmq_r2`
- `results/20261204-144805_E03_outbox_relay_bullmq_r2`
- `results/20261204-144920_E04_bullmq_r2`
- `results/20261204-145034_E04_bullmq_r2`
- `results/20261204-145148_E04_outbox_relay_bullmq_r2`
- `results/20261204-150105_E04_outbox_relay_bullmq_r2`
- `results/20261204-150608_E05_outbox_relay_bullmq_r2`
- `results/20261204-150723_E06_outbox_relay_bullmq_r2`
- `results/20261204-150838_E06_outbox_relay_bullmq_r2`
- `results/20261204-150953_E06_outbox_relay_bullmq_r2`
- `results/20261204-151107_E06_outbox_relay_bullmq_r2`
- `results/20261204-151222_E03_fire_and_forget_r3`
- `results/20261204-151337_E03_outbox_r3`
- `results/20261204-151451_E03_bullmq_r3`
- `results/20261204-151606_E03_outbox_relay_bullmq_r3`
- `results/20261204-151721_E04_bullmq_r3`
- `results/20261204-151839_E04_bullmq_r3`
- `results/20261204-151955_E04_outbox_relay_bullmq_r3`
- `results/20261204-152914_E04_outbox_relay_bullmq_r3`
- `results/20261204-153831_E05_outbox_relay_bullmq_r3`
- `results/20261204-153957_E06_outbox_relay_bullmq_r3`
- `results/20261204-154113_E06_outbox_relay_bullmq_r3`
- `results/20261204-154230_E06_outbox_relay_bullmq_r3`
- `results/20261204-154345_E06_outbox_relay_bullmq_r3`
