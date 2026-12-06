# Campagne de calibrage

> Runs de **calibrage** : ces chiffres servent à fixer les seuils et les paramètres des runs officiels ; ce ne sont **pas** des résultats. « Perdus » compte aussi les messages encore en attente quand le run n'est pas rattrapé (colonne « Rattrapé » à non) : ce sont alors des messages **non livrés à la fin**, pas des pertes.

## Livraison

Valide (D73) : « non » si un trou de plus de `MAX_SAMPLE_GAP_S` sépare deux relevés du retard (veille du Mac, VM suspendue) ; le run est alors à refaire. « ? » : run antérieur au garde-fou.

| Exp | Config | Variante | Débit (req/s) | Valide | Créés | Livrés | Perdus | Doublons | Refus 503 | Refus 429 | Rattrapage (s) | Retard après charge (s) | Débit livré (msg/s) | Rattrapé |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| E07 | outbox | lent, r1 | 60 | oui | 3601 | 3496 | 105 | 0 | 0 | 0 | - | 601.8 | 5.3 | **non** |
| E07 | outbox | rapide, r1 | 560 | oui | 33488 | 28080 | 5408 | 0 | 0 | 0 | - | 602.1 | 42.3 | **non** |
| E07 | outbox | lent, 10 workers, r1 | 60 | oui | 3601 | 3601 | 0 | 0 | 0 | 14997 | - | 111.7 | 20.9 | oui |
| E07 | outbox | rapide, 10 workers, r1 | 560 | oui | 33602 | 33602 | 0 | 0 | 0 | 138761 | - | 217.2 | 121.0 | oui |
| E07 | bullmq | lent, r1 | 60 | oui | 3601 | 3601 | 0 | 0 | 0 | 13569 | - | 207.0 | 13.5 | oui |
| E07 | bullmq | rapide, r1 | 560 | oui | 33601 | 33601 | 0 | 0 | 0 | 134803 | - | 198.3 | 129.9 | oui |
| E07 | outbox_relay_bullmq | lent, r1 | 60 | oui | 3600 | 3600 | 0 | 0 | 0 | 15556 | - | 221.6 | 12.8 | oui |
| E07 | outbox_relay_bullmq | rapide, r1 | 560 | oui | 33601 | 33601 | 0 | 0 | 0 | 143414 | - | 216.1 | 121.7 | oui |
| E07 | outbox | lent, r2 | 60 | oui | 3601 | 3492 | 109 | 0 | 0 | 0 | - | 601.9 | 5.3 | **non** |
| E07 | outbox | rapide, r2 | 560 | oui | 33601 | 28282 | 5319 | 0 | 0 | 0 | - | 601.3 | 42.7 | **non** |
| E07 | outbox | lent, 10 workers, r2 | 60 | oui | 3601 | 3601 | 0 | 0 | 0 | 14923 | - | 121.2 | 19.9 | oui |
| E07 | outbox | rapide, 10 workers, r2 | 560 | oui | 33599 | 32372 | 1227 | 0 | 0 | 148350 | - | 508.4 | 56.9 | oui |
| E07 | bullmq | lent, r2 | 60 | oui | 3601 | 3601 | 0 | 0 | 0 | 13463 | - | 205.1 | 13.6 | oui |
| E07 | bullmq | rapide, r2 | 560 | oui | 33600 | 33600 | 0 | 0 | 0 | 133207 | - | 115.6 | 191.0 | oui |
| E07 | outbox_relay_bullmq | lent, r2 | 60 | oui | 3600 | 3600 | 0 | 0 | 0 | 15651 | - | 216.4 | 13.0 | oui |
| E07 | outbox_relay_bullmq | rapide, r2 | 560 | oui | 33601 | 33601 | 0 | 0 | 0 | 146042 | - | 474.9 | 62.8 | oui |
| E07 | outbox | lent, r3 | 60 | oui | 3600 | 3471 | 129 | 0 | 0 | 0 | - | 600.9 | 5.2 | **non** |
| E07 | outbox | rapide, r3 | 560 | oui | 33601 | 28088 | 5513 | 0 | 0 | 0 | - | 601.1 | 42.4 | **non** |
| E07 | outbox | lent, 10 workers, r3 | 60 | oui | 3601 | 3601 | 0 | 0 | 0 | 14877 | - | 116.3 | 20.5 | oui |
| E07 | outbox | rapide, 10 workers, r3 | 560 | oui | 33600 | 33600 | 0 | 0 | 0 | 141589 | - | 503.2 | 59.5 | oui |
| E07 | bullmq | lent, r3 | 60 | oui | 3601 | 3601 | 0 | 0 | 0 | 13448 | - | 206.6 | 13.5 | oui |
| E07 | bullmq | rapide, r3 | 560 | oui | 33601 | 33601 | 0 | 0 | 0 | 131594 | - | 112.6 | 194.4 | oui |
| E07 | outbox_relay_bullmq | lent, r3 | 60 | oui | 3601 | 3601 | 0 | 0 | 0 | 15858 | - | 220.1 | 12.9 | oui |
| E07 | outbox_relay_bullmq | rapide, r3 | 560 | oui | 33601 | 33601 | 0 | 0 | 0 | 144048 | - | 216.9 | 121.3 | oui |

## Latence

Délai de bout en bout : création du paiement → première réception par le mock. Webhook : durée de la requête HTTP vue par k6.

| Exp | Config | Variante | Débit | Bout en bout p50 / p95 / p99 (ms) | Webhook p95 (ms) | Itérations k6 abandonnées |
|---|---|---|---|---|---|---|
| E07 | outbox | lent, r1 | 60 | 303166 / 573354 / 598927 | 4.0 | 0 |
| E07 | outbox | rapide, r1 | 560 | 313226 / 583591 / 607722 | 397.4 | 114 |
| E07 | outbox | lent, 10 workers, r1 | 60 | 32291 / 129241 / 129877 | 3.8 | 0 |
| E07 | outbox | rapide, 10 workers, r1 | 560 | 33079 / 130004 / 257947 | 24.4 | 0 |
| E07 | bullmq | lent, r1 | 60 | 31286 / 127328 / 127530 | 3.1 | 0 |
| E07 | bullmq | rapide, r1 | 560 | 31156 / 127168 / 127586 | 7.2 | 0 |
| E07 | outbox_relay_bullmq | lent, r1 | 60 | 31782 / 127950 / 255596 | 3.2 | 0 |
| E07 | outbox_relay_bullmq | rapide, r1 | 560 | 32194 / 128835 / 256358 | 4.9 | 0 |
| E07 | outbox | lent, r2 | 60 | 303783 / 575210 / 599415 | 4.4 | 0 |
| E07 | outbox | rapide, r2 | 560 | 307782 / 581544 / 606420 | 1.8 | 0 |
| E07 | outbox | lent, 10 workers, r2 | 60 | 32518 / 129170 / 129844 | 3.3 | 0 |
| E07 | outbox | rapide, 10 workers, r2 | 560 | 33616 / 263638 / 519442 | 50.3 | 0 |
| E07 | bullmq | lent, r2 | 60 | 31308 / 127322 / 127469 | 3.1 | 0 |
| E07 | bullmq | rapide, r2 | 560 | 31055 / 127115 / 127357 | 2.1 | 0 |
| E07 | outbox_relay_bullmq | lent, r2 | 60 | 31979 / 128016 / 128340 | 3.3 | 0 |
| E07 | outbox_relay_bullmq | rapide, r2 | 560 | 33905 / 256475 / 258268 | 8.7 | 0 |
| E07 | outbox | lent, r3 | 60 | 299619 / 573016 / 597931 | 4.0 | 0 |
| E07 | outbox | rapide, r3 | 560 | 308744 / 582221 / 606401 | 1.9 | 0 |
| E07 | outbox | lent, 10 workers, r3 | 60 | 32391 / 129168 / 129795 | 3.0 | 0 |
| E07 | outbox | rapide, 10 workers, r3 | 560 | 36126 / 260843 / 516965 | 29.4 | 0 |
| E07 | bullmq | lent, r3 | 60 | 31305 / 127325 / 127455 | 2.8 | 0 |
| E07 | bullmq | rapide, r3 | 560 | 31061 / 127092 / 127237 | 1.8 | 0 |
| E07 | outbox_relay_bullmq | lent, r3 | 60 | 31728 / 127989 / 255466 | 3.2 | 0 |
| E07 | outbox_relay_bullmq | rapide, r3 | 560 | 32130 / 128717 / 256272 | 3.2 | 0 |

## Ressources

Processus applicatifs = api + workers + relay (le mock-mail fait partie du banc et n'est pas compté). CPU : somme des moyennes par conteneur. Mémoire : somme des maxima.

| Exp | Config | Variante | Débit | CPU app (%) | Mém app max (Mio) | CPU PostgreSQL (%) | WAL / msg (Kio) | Commits / msg | Updates / msg | Redis max (Mio) | Intervalle réel (s) |
|---|---|---|---|---|---|---|---|---|---|---|---|
| E07 | outbox | lent, r1 | 60 | 3.9 | 101.9 | 4.7 | 1.77 | 2.01 | 0.99 | 1.13 | 3.3 |
| E07 | outbox | rapide, r1 | 560 | 13.4 | 257.1 | 9.4 | 1.57 | 1.18 | 0.84 | 1.09 | 3.4 |
| E07 | outbox | lent, 10 workers, r1 | 60 | 20.4 | 847.4 | 7.3 | 3.26 | 2.23 | 5.18 | 1.09 | 3.4 |
| E07 | outbox | rapide, 10 workers, r1 | 560 | 64.7 | 1938.4 | 21.7 | 3.64 | 1.66 | 5.13 | 1.13 | 3.3 |
| E07 | bullmq | lent, r1 | 60 | 10.4 | 278.6 | 3.7 | 0.28 | 1.31 | 0.00 | 11.11 | 3.3 |
| E07 | bullmq | rapide, r1 | 560 | 28.0 | 422.0 | 5.4 | 0.27 | 1.03 | 0.00 | 66.98 | 3.3 |
| E07 | outbox_relay_bullmq | lent, r1 | 60 | 9.3 | 330.3 | 6.2 | 3.16 | 12.24 | 6.33 | 12.24 | 3.3 |
| E07 | outbox_relay_bullmq | rapide, r1 | 560 | 29.8 | 481.8 | 21.5 | 3.13 | 11.69 | 6.27 | 68.43 | 3.3 |
| E07 | outbox | lent, r2 | 60 | 3.4 | 98.5 | 4.2 | 1.75 | 2.01 | 0.99 | 1.11 | 3.3 |
| E07 | outbox | rapide, r2 | 560 | 9.4 | 292.8 | 7.6 | 1.54 | 1.18 | 0.84 | 1.09 | 3.3 |
| E07 | outbox | lent, 10 workers, r2 | 60 | 21.2 | 835.3 | 7.5 | 3.25 | 2.29 | 5.16 | 1.09 | 3.3 |
| E07 | outbox | rapide, 10 workers, r2 | 560 | 39.5 | 1909.4 | 15.5 | 3.89 | 1.90 | 5.38 | 1.09 | 3.4 |
| E07 | bullmq | lent, r2 | 60 | 9.5 | 276.3 | 3.6 | 0.29 | 1.31 | 0.00 | 11.10 | 3.3 |
| E07 | bullmq | rapide, r2 | 560 | 38.8 | 438.9 | 5.1 | 0.25 | 1.02 | 0.00 | 67.03 | 3.3 |
| E07 | outbox_relay_bullmq | lent, r2 | 60 | 9.5 | 358.1 | 6.1 | 2.84 | 12.28 | 6.36 | 12.27 | 3.3 |
| E07 | outbox_relay_bullmq | rapide, r2 | 560 | 15.5 | 471.8 | 12.2 | 2.81 | 11.89 | 6.35 | 68.73 | 3.3 |
| E07 | outbox | lent, r3 | 60 | 3.5 | 98.3 | 4.3 | 1.72 | 2.01 | 0.98 | 1.13 | 3.3 |
| E07 | outbox | rapide, r3 | 560 | 9.4 | 268.0 | 7.4 | 1.54 | 1.18 | 0.84 | 1.13 | 3.3 |
| E07 | outbox | lent, 10 workers, r3 | 60 | 20.3 | 892.2 | 7.4 | 3.70 | 2.25 | 5.14 | 1.09 | 3.4 |
| E07 | outbox | rapide, 10 workers, r3 | 560 | 36.5 | 1913.8 | 14.4 | 3.60 | 1.88 | 5.22 | 1.09 | 3.4 |
| E07 | bullmq | lent, r3 | 60 | 9.0 | 285.9 | 3.3 | 0.25 | 1.31 | 0.00 | 11.06 | 3.3 |
| E07 | bullmq | rapide, r3 | 560 | 35.9 | 431.0 | 4.7 | 0.25 | 1.02 | 0.00 | 67.26 | 3.3 |
| E07 | outbox_relay_bullmq | lent, r3 | 60 | 9.8 | 333.3 | 6.1 | 2.99 | 12.40 | 6.41 | 12.40 | 3.3 |
| E07 | outbox_relay_bullmq | rapide, r3 | 560 | 27.1 | 463.3 | 18.6 | 2.99 | 11.72 | 6.28 | 68.72 | 3.3 |

## Dossiers

- `results/20261204-165341_E07_outbox_r1`
- `results/20261204-170458_E07_outbox_r1`
- `results/20261204-171614_E07_outboxx10_r1`
- `results/20261204-171925_E07_outboxx10_r1`
- `results/20261204-172431_E07_bullmq_r1`
- `results/20261204-172917_E07_bullmq_r1`
- `results/20261204-173353_E07_outbox_relay_bullmq_r1`
- `results/20261204-173850_E07_outbox_relay_bullmq_r1`
- `results/20261204-174342_E07_outbox_r2`
- `results/20261204-175459_E07_outbox_r2`
- `results/20261204-180615_E07_outboxx10_r2`
- `results/20261204-180934_E07_outboxx10_r2`
- `results/20261204-181922_E07_bullmq_r2`
- `results/20261204-182404_E07_bullmq_r2`
- `results/20261204-182714_E07_outbox_relay_bullmq_r2`
- `results/20261204-183207_E07_outbox_relay_bullmq_r2`
- `results/20261204-184118_E07_outbox_r3`
- `results/20261204-185233_E07_outbox_r3`
- `results/20261204-190347_E07_outboxx10_r3`
- `results/20261204-190702_E07_outboxx10_r3`
- `results/20261204-191645_E07_bullmq_r3`
- `results/20261204-192127_E07_bullmq_r3`
- `results/20261204-192434_E07_outbox_relay_bullmq_r3`
- `results/20261204-192930_E07_outbox_relay_bullmq_r3`
