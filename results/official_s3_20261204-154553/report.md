# Campagne de calibrage

> Runs de **calibrage** : ces chiffres servent à fixer les seuils et les paramètres des runs officiels ; ce ne sont **pas** des résultats. « Perdus » compte aussi les messages encore en attente quand le run n'est pas rattrapé (colonne « Rattrapé » à non) : ce sont alors des messages **non livrés à la fin**, pas des pertes.

## Livraison

Valide (D73) : « non » si un trou de plus de `MAX_SAMPLE_GAP_S` sépare deux relevés du retard (veille du Mac, VM suspendue) ; le run est alors à refaire. « ? » : run antérieur au garde-fou.

| Exp | Config | Variante | Débit (req/s) | Valide | Créés | Livrés | Perdus | Doublons | Refus 503 | Refus 429 | Rattrapage (s) | Retard après charge (s) | Débit livré (msg/s) | Rattrapé |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| E07 | outbox | lent, r1 | 24 | oui | 1441 | 1441 | 0 | 0 | 0 | 0 | - | 213.8 | 5.3 | oui |
| E07 | outbox | rapide, r1 | 224 | oui | 13441 | 13441 | 0 | 0 | 0 | 0 | - | 257.2 | 42.4 | oui |
| E07 | outbox | lent, 10 workers, r1 | 24 | oui | 1441 | 1441 | 0 | 0 | 0 | 0 | - | 0.5 | 23.8 | oui |
| E07 | outbox | rapide, 10 workers, r1 | 224 | oui | 13441 | 13441 | 0 | 0 | 0 | 0 | - | 0.0 | 223.6 | oui |
| E07 | bullmq | lent, r1 | 24 | oui | 1441 | 1441 | 0 | 0 | 0 | 0 | - | 0.0 | 24.0 | oui |
| E07 | bullmq | rapide, r1 | 224 | oui | 13441 | 13441 | 0 | 0 | 0 | 0 | - | 0.0 | 224.3 | oui |
| E07 | outbox_relay_bullmq | lent, r1 | 24 | oui | 1440 | 1440 | 0 | 0 | 0 | 0 | - | 0.0 | 24.1 | oui |
| E07 | outbox_relay_bullmq | rapide, r1 | 224 | oui | 13422 | 13422 | 0 | 0 | 0 | 2655 | - | 6.0 | 203.3 | oui |
| E07 | outbox | lent, r2 | 24 | oui | 1441 | 1441 | 0 | 0 | 0 | 0 | - | 217.4 | 5.2 | oui |
| E07 | outbox | rapide, r2 | 224 | oui | 13441 | 13441 | 0 | 0 | 0 | 0 | - | 258.6 | 42.2 | oui |
| E07 | outbox | lent, 10 workers, r2 | 24 | oui | 1440 | 1440 | 0 | 0 | 0 | 0 | - | 0.3 | 23.9 | oui |
| E07 | outbox | rapide, 10 workers, r2 | 224 | oui | 13368 | 13368 | 0 | 0 | 0 | 2811 | - | 15.1 | 177.3 | oui |
| E07 | bullmq | lent, r2 | 24 | oui | 1441 | 1441 | 0 | 0 | 0 | 0 | - | 0.0 | 24.0 | oui |
| E07 | bullmq | rapide, r2 | 224 | oui | 13441 | 13441 | 0 | 0 | 0 | 0 | - | 0.0 | 224.1 | oui |
| E07 | outbox_relay_bullmq | lent, r2 | 24 | oui | 1440 | 1440 | 0 | 0 | 0 | 0 | - | 0.0 | 24.0 | oui |
| E07 | outbox_relay_bullmq | rapide, r2 | 224 | oui | 13441 | 13441 | 0 | 0 | 0 | 0 | - | 0.1 | 222.9 | oui |
| E07 | outbox | lent, r3 | 24 | oui | 1441 | 1441 | 0 | 0 | 0 | 0 | - | 213.8 | 5.3 | oui |
| E07 | outbox | rapide, r3 | 224 | oui | 13441 | 13441 | 0 | 0 | 0 | 0 | - | 264.6 | 41.4 | oui |
| E07 | outbox | lent, 10 workers, r3 | 24 | oui | 1441 | 1441 | 0 | 0 | 0 | 0 | - | 0.4 | 23.8 | oui |
| E07 | outbox | rapide, 10 workers, r3 | 224 | oui | 13441 | 13441 | 0 | 0 | 0 | 0 | - | 0.0 | 223.5 | oui |
| E07 | bullmq | lent, r3 | 24 | oui | 1441 | 1441 | 0 | 0 | 0 | 0 | - | 0.0 | 24.0 | oui |
| E07 | bullmq | rapide, r3 | 224 | oui | 13441 | 13441 | 0 | 0 | 0 | 0 | - | 0.0 | 224.2 | oui |
| E07 | outbox_relay_bullmq | lent, r3 | 24 | oui | 1440 | 1440 | 0 | 0 | 0 | 0 | - | 0.4 | 23.9 | oui |
| E07 | outbox_relay_bullmq | rapide, r3 | 224 | oui | 13441 | 13441 | 0 | 0 | 0 | 0 | - | 0.1 | 224.2 | oui |

## Latence

Délai de bout en bout : création du paiement → première réception par le mock. Webhook : durée de la requête HTTP vue par k6.

| Exp | Config | Variante | Débit | Bout en bout p50 / p95 / p99 (ms) | Webhook p95 (ms) | Itérations k6 abandonnées |
|---|---|---|---|---|---|---|
| E07 | outbox | lent, r1 | 24 | 108310 / 203587 / 212041 | 4.9 | 0 |
| E07 | outbox | rapide, r1 | 224 | 127838 / 244624 / 254757 | 2.8 | 0 |
| E07 | outbox | lent, 10 workers, r1 | 24 | 462 / 1220 / 1652 | 5.2 | 0 |
| E07 | outbox | rapide, 10 workers, r1 | 224 | 193 / 388 / 486 | 3.8 | 0 |
| E07 | bullmq | lent, r1 | 24 | 176 / 342 / 426 | 5.5 | 0 |
| E07 | bullmq | rapide, r1 | 224 | 17 / 63 / 111 | 2.8 | 0 |
| E07 | outbox_relay_bullmq | lent, r1 | 24 | 457 / 710 / 810 | 4.9 | 0 |
| E07 | outbox_relay_bullmq | rapide, r1 | 224 | 440 / 3111 / 9082 | 171.6 | 19 |
| E07 | outbox | lent, r2 | 24 | 108789 / 208257 / 216053 | 8.7 | 0 |
| E07 | outbox | rapide, r2 | 224 | 131032 / 246710 / 256788 | 56.3 | 0 |
| E07 | outbox | lent, 10 workers, r2 | 24 | 455 / 1239 / 1669 | 4.8 | 0 |
| E07 | outbox | rapide, 10 workers, r2 | 224 | 318 / 1767 / 4281 | 219.1 | 73 |
| E07 | bullmq | lent, r2 | 24 | 180 / 341 / 436 | 6.1 | 0 |
| E07 | bullmq | rapide, r2 | 224 | 17 / 64 / 109 | 3.1 | 0 |
| E07 | outbox_relay_bullmq | lent, r2 | 24 | 462 / 728 / 877 | 5.3 | 0 |
| E07 | outbox_relay_bullmq | rapide, r2 | 224 | 381 / 510 / 560 | 2.2 | 0 |
| E07 | outbox | lent, r3 | 24 | 107365 / 203433 / 211885 | 7.0 | 0 |
| E07 | outbox | rapide, r3 | 224 | 133206 / 252119 / 262564 | 47.0 | 0 |
| E07 | outbox | lent, 10 workers, r3 | 24 | 466 / 1170 / 1695 | 6.0 | 0 |
| E07 | outbox | rapide, 10 workers, r3 | 224 | 196 / 415 / 505 | 3.2 | 0 |
| E07 | bullmq | lent, r3 | 24 | 173 / 341 / 431 | 5.1 | 0 |
| E07 | bullmq | rapide, r3 | 224 | 17 / 60 / 100 | 2.2 | 0 |
| E07 | outbox_relay_bullmq | lent, r3 | 24 | 459 / 723 / 810 | 5.0 | 0 |
| E07 | outbox_relay_bullmq | rapide, r3 | 224 | 390 / 532 / 825 | 10.3 | 0 |

## Ressources

Processus applicatifs = api + workers + relay (le mock-mail fait partie du banc et n'est pas compté). CPU : somme des moyennes par conteneur. Mémoire : somme des maxima.

| Exp | Config | Variante | Débit | CPU app (%) | Mém app max (Mio) | CPU PostgreSQL (%) | WAL / msg (Kio) | Commits / msg | Updates / msg | Redis max (Mio) | Intervalle réel (s) |
|---|---|---|---|---|---|---|---|---|---|---|---|
| E07 | outbox | lent, r1 | 24 | 4.0 | 81.6 | 4.5 | 1.50 | 2.00 | 1.04 | 1.09 | 3.3 |
| E07 | outbox | rapide, r1 | 224 | 11.0 | 255.6 | 8.5 | 1.42 | 1.21 | 1.00 | 1.09 | 3.3 |
| E07 | outbox | lent, 10 workers, r1 | 24 | 23.5 | 323.4 | 6.0 | 1.33 | 1.60 | 1.01 | 1.09 | 3.3 |
| E07 | outbox | rapide, 10 workers, r1 | 224 | 50.2 | 659.0 | 15.6 | 1.38 | 1.14 | 1.00 | 1.09 | 3.3 |
| E07 | bullmq | lent, r1 | 24 | 15.0 | 143.9 | 3.2 | 0.25 | 1.09 | 0.00 | 3.88 | 3.3 |
| E07 | bullmq | rapide, r1 | 224 | 32.7 | 375.6 | 7.6 | 0.25 | 1.00 | 0.00 | 4.25 | 3.3 |
| E07 | outbox_relay_bullmq | lent, r1 | 24 | 14.7 | 206.3 | 6.7 | 2.04 | 3.24 | 2.00 | 4.21 | 3.3 |
| E07 | outbox_relay_bullmq | rapide, r1 | 224 | 47.8 | 402.8 | 27.2 | 2.03 | 3.50 | 2.20 | 5.85 | 3.5 |
| E07 | outbox | lent, r2 | 24 | 5.6 | 82.7 | 5.4 | 1.73 | 2.00 | 1.04 | 1.09 | 3.4 |
| E07 | outbox | rapide, r2 | 224 | 13.9 | 256.7 | 9.2 | 1.61 | 1.21 | 1.00 | 1.09 | 3.4 |
| E07 | outbox | lent, 10 workers, r2 | 24 | 22.2 | 316.9 | 5.9 | 1.58 | 1.61 | 1.01 | 1.09 | 3.4 |
| E07 | outbox | rapide, 10 workers, r2 | 224 | 72.3 | 730.2 | 17.8 | 1.50 | 1.19 | 1.21 | 1.09 | 3.5 |
| E07 | bullmq | lent, r2 | 24 | 18.2 | 144.8 | 3.7 | 0.26 | 1.10 | 0.00 | 3.89 | 3.4 |
| E07 | bullmq | rapide, r2 | 224 | 34.0 | 380.2 | 7.0 | 0.25 | 1.00 | 0.00 | 4.19 | 3.3 |
| E07 | outbox_relay_bullmq | lent, r2 | 24 | 16.1 | 192.8 | 6.4 | 2.16 | 3.26 | 2.00 | 4.18 | 3.3 |
| E07 | outbox_relay_bullmq | rapide, r2 | 224 | 31.1 | 406.2 | 16.8 | 1.96 | 3.10 | 2.00 | 4.72 | 3.4 |
| E07 | outbox | lent, r3 | 24 | 4.2 | 85.0 | 4.4 | 1.64 | 1.99 | 1.03 | 1.09 | 3.3 |
| E07 | outbox | rapide, r3 | 224 | 16.0 | 253.5 | 9.7 | 1.57 | 1.22 | 1.01 | 1.13 | 3.3 |
| E07 | outbox | lent, 10 workers, r3 | 24 | 23.4 | 316.0 | 5.7 | 1.34 | 1.60 | 1.01 | 1.09 | 3.4 |
| E07 | outbox | rapide, 10 workers, r3 | 224 | 51.2 | 682.1 | 14.1 | 1.45 | 1.11 | 1.00 | 1.09 | 3.4 |
| E07 | bullmq | lent, r3 | 24 | 15.0 | 160.8 | 3.6 | 0.26 | 1.08 | 0.00 | 3.87 | 3.3 |
| E07 | bullmq | rapide, r3 | 224 | 34.0 | 374.6 | 6.9 | 0.25 | 0.99 | 0.00 | 4.20 | 3.3 |
| E07 | outbox_relay_bullmq | lent, r3 | 24 | 15.4 | 196.2 | 6.7 | 1.98 | 3.25 | 1.99 | 4.23 | 3.3 |
| E07 | outbox_relay_bullmq | rapide, r3 | 224 | 36.7 | 372.8 | 19.8 | 2.04 | 3.09 | 1.99 | 4.70 | 3.4 |

## Dossiers

- `results/20261204-154554_E07_outbox_r1`
- `results/20261204-155043_E07_outbox_r1`
- `results/20261204-155615_E07_outboxx10_r1`
- `results/20261204-155733_E07_outboxx10_r1`
- `results/20261204-155851_E07_bullmq_r1`
- `results/20261204-160008_E07_bullmq_r1`
- `results/20261204-160123_E07_outbox_relay_bullmq_r1`
- `results/20261204-160238_E07_outbox_relay_bullmq_r1`
- `results/20261204-160400_E07_outbox_r2`
- `results/20261204-160853_E07_outbox_r2`
- `results/20261204-161429_E07_outboxx10_r2`
- `results/20261204-161546_E07_outboxx10_r2`
- `results/20261204-161721_E07_bullmq_r2`
- `results/20261204-161838_E07_bullmq_r2`
- `results/20261204-161953_E07_outbox_relay_bullmq_r2`
- `results/20261204-162109_E07_outbox_relay_bullmq_r2`
- `results/20261204-162225_E07_outbox_r3`
- `results/20261204-162714_E07_outbox_r3`
- `results/20261204-163253_E07_outboxx10_r3`
- `results/20261204-163411_E07_outboxx10_r3`
- `results/20261204-163530_E07_bullmq_r3`
- `results/20261204-163645_E07_bullmq_r3`
- `results/20261204-163800_E07_outbox_relay_bullmq_r3`
- `results/20261204-163916_E07_outbox_relay_bullmq_r3`
