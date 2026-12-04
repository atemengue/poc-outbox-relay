# Calibrage

> **Statut : processus décidé (D31 à D37), en cours.** Une seule campagne a tourné, avec un mock instantané. Rien ici n'est un résultat : le calibrage sert à **fixer les paramètres et les seuils** des runs officiels, qui seront figés dans `docs/POC_CANVAS.md`.

## 1. À quoi sert le calibrage

| | Calibrage | Runs officiels |
|---|---|---|
| But | Choisir les débits, durées, moments de panne, seuils, marges et nombre de répétitions | Confirmer ou réfuter les hypothèses H1 à H9 |
| Paramètres | Provisoires, ils peuvent changer entre deux phases | Figés dans `POC_CANVAS.md` **avant** le premier run |
| Hypothèses | Ni confirmées ni réfutées. On vérifie seulement qu'elles sont **testables** | Tranchées sur toutes les répétitions, avec les critères figés |
| Résultats | Ordres de grandeur, variance | Résultats du POC, repris dans `ADR.md` |

Règle : on peut changer le banc après le calibrage **pour le rendre plus réaliste ou rendre une hypothèse testable**, jamais pour qu'une configuration gagne. Chaque changement est consigné dans `DECISIONS_DE_CONCEPTION.md` avec sa raison.

## 2. Première campagne (2026-11-28) : mock instantané

33 runs, 1 répétition, `DURATION=30s`, produits par `infra/calibrate.sh` et `infra/campaign-report.mjs`. Les dossiers sont dans `results/calibration_20261128-045025/`, qui n'est pas versionné : les chiffres utiles sont recopiés ici.

### Ce qu'elle a montré

| Sujet | Constat | Hypothèse |
|---|---|---|
| Panne du tiers, 10 s (E02, 20 req/s) | A perd 200 messages sur 601 ; B, C et D ne perdent rien | H1 dans le bon sens |
| Crash de l'API (E03) | A et C perdent 1 message ; B et D aucun | H1 dans le bon sens |
| Redis tué (E04, 50 req/s) | C perd environ 353 messages sans persistance et 355 **avec AOF** : C perd au `queue.add()`, la persistance n'y change rien. D ne perd rien | H1 ; H2 non testée |
| Latence nominale (E01) | B et D : p50 d'environ 260 ms, p95 d'environ 490 ms, **quel que soit le débit** ; A et C : 1 à 7 ms | H5 dans le bon sens (le polling à 500 ms fixe la latence) |
| Coût de D par rapport à B (E07, 400 req/s) | WAL par message ×1,5 ; commits par message ×2,8 ; mises à jour par message ×2 ; CPU PostgreSQL ×2,1 ; CPU et mémoire applicatifs ×1,5 ; Redis environ 4,7 Mio | H7 dans le bon sens |
| Idempotence (E06) | Un commit de plus par message avec `processed_messages` | Coût de D15 |
| Rattrapage (E02) | B 8,2 s, C 7,8 s, D 7,4 s : pas d'écart, c'est le backoff qui fixe le délai | H4 non discriminante |
| Charge élevée (E07, 200 et 400 req/s) | B, C et D suivent sans retard | H6 **non testable** |
| Disjoncteur | Environ 560 à 580 appels inutiles pendant 10 s de panne (B, C, D) | Argument pour la décision ouverte |
| Échantillonnage | Intervalle réel d'environ 3,3 s pour 1 s demandée (C04) | Limite de mesure |

### Pourquoi elle ne suffit pas

Le mock répondait en environ 1 ms (supposition A3, fausse). Or B envoie ses messages **les uns après les autres**, et D **en parallèle**. Si attendre le tiers ne coûte rien, cette différence disparaît. H4 et H6 ne pouvaient donc pas être testées, et H2 non plus (la file Redis était toujours vide au moment du kill, constat C05).

D'où le tiers réaliste (D27 à D30) : une latence à deux niveaux, une limite de débit et des échecs aléatoires. **Les chiffres ci-dessus ne sont plus comparables** à ceux des campagnes suivantes.

## 3. Le recalibrage : trois phases (D31)

Chaque phase se termine par un **point de décision** : on regarde les résultats, on fixe les paramètres de la phase suivante, et on les consigne. On ne lance pas la phase suivante avant.

Deux niveaux de latence du tiers (D28) :

| Niveau | p50 | p99 | Repère |
|---|---|---|---|
| rapide | 15 ms | 100 ms | ≈ SendGrid |
| lent | 170 ms | 450 ms | ≈ Amazon SES |

Sources et limites : `SCENARIO_MOTIVATION.md`, section 5.

### Phase 1 : capacité

**But.** Mesurer le débit maximal que chaque configuration soutient à chaque niveau de latence. Les débits des phases suivantes en découlent (D32).

| Élément | Valeur |
|---|---|
| Configurations | B, C, D. A n'est pas mesuré ; on le vérifie au débit d'E01 (D37) |
| Latence | rapide et lent |
| Limite de débit du mock | **désactivée**, sinon on mesure le mock et non la configuration |
| Échecs aléatoires | désactivés |
| Charge | paliers géométriques (×2) jusqu'à la rupture, puis 2 ou 3 paliers intermédiaires (D35) ; 60 s par palier (D36) ; sans panne |
| Répétitions | 1 par palier ; 3 autour du point de rupture si l'écart est faible |

**Ce qu'on mesure par palier :**
- débit livré ;
- retard (lignes `pending` ou jobs en attente) au fil du run ;
- retard restant à la fin de la charge ;
- latence de bout en bout ;
- ressources.

**Définition de la capacité (D34).** Un palier est soutenu si :
- le débit livré atteint le débit envoyé, à une marge près ;
- **et** le retard ne croît pas sur la seconde moitié du palier ;
- **et** il est résorbé peu après la fin de la charge.

La capacité est le plus haut palier soutenu. Les marges ne sont pas fixées d'avance : le rapport affiche les trois indicateurs par palier, et on les choisit au point de décision 1, au vu des mesures.

**Attendu, à vérifier et non à supposer.** Avec un worker B séquentiel, la capacité de B est de l'ordre de 1 / latence moyenne, soit quelques dizaines de msg/s au niveau rapide et quelques msg/s au niveau lent. Celle de D est de l'ordre de `BULL_CONCURRENCY` / latence moyenne.

**Point de décision 1 (tranché le 2026-12-02 : D41 à D44) :**
- E01 : 2,5 req/s (lent), 16 req/s (rapide) ;
- E07 : 24 et 60 req/s (lent), 224 et 560 req/s (rapide) ;
- seau à jetons : 24/s (lent), 224/s (rapide), rafale d'1 s, actif hors phase 1 ;
- tiers lent pour E02 à E06.

Liste d'origine des points à trancher :
- le débit d'E01 : une fraction de la capacité de B, à choisir ;
- les débits d'E07 et le pic d'E08 : au-dessus de la capacité de B ;
- les paramètres du seau à jetons, par rapport aux capacités mesurées ;
- le niveau de latence des expériences qui n'en testent qu'un ;
- les marges du critère de capacité ;
- la vérification que A tient le débit d'E01.

### Phase 1, tiers lent : bilan (2026-12-02)

21 paliers de 60 s, environ 27 minutes, aucun message perdu. Rapport : `results/phase1_20261202-203814/report.md` (non versionné, chiffres recopiés ici). Calibrage, pas des résultats.

| Débit envoyé (req/s) | B : ratio / livré (msg/s) | C : ratio / livré | D : ratio / livré |
|---|---|---|---|
| 4 | 1,01 / 4,1 | 0,99 / 4,0 | 0,99 / 4,0 |
| 5 | 1,01 / 5,1 | | |
| 6 | 0,88 / 5,3 | | |
| 7 | 0,76 / 5,3 | | |
| 8 | 0,67 / 5,3 | 0,99 / 8,0 | 0,99 / 8,0 |
| 16 | | 1,00 / 16,0 | 0,99 / 15,9 |
| 32 | | 0,99 / 31,8 | 1,00 / 32,1 |
| 40 | | 1,00 / 39,8 | 0,99 / 39,7 |
| 48 | | 0,99 / 47,5 | 1,00 / 47,9 |
| 56 | | 0,95 / 53,4 | 0,95 / 52,9 |
| 64 | | 0,83 / 53,3 | 0,83 / 52,9 |

Autres indicateurs :

| | B | C | D |
|---|---|---|---|
| Plafond du débit livré | ≈ 5,3 msg/s | ≈ 53 msg/s | ≈ 53 msg/s |
| Bout en bout p50 sous la capacité | 1,9 à 2,5 s | ≈ 175 ms | 450 à 580 ms |
| Pente du retard sous la capacité | ≈ 0 | ≈ 0 | ≈ 0 |
| Pente au palier 56 (C, D) ou 6 (B) | +0,8 msg/s | +2,7 msg/s | +3,0 msg/s |
| Webhook p95 | ≤ 8 ms | ≤ 6 ms | ≤ 5 ms |
| Itérations k6 abandonnées | 0 | 0 | 0 |

**Constats.**

1. **La rupture est nette.** Sous la capacité, le ratio vaut 0,99 à 1,01, la pente est d'environ 0 et la résorption prend moins de 2 s. Au-delà, le débit livré plafonne et le retard grossit. Seul le palier 56 de C et D est intermédiaire (ratio 0,95, petite pente positive) : c'est la marge qui le classera.
2. **D atteint la capacité de C.** À ce niveau, le relay et les écritures PostgreSQL supplémentaires ne coûtent pas de débit. Ils coûtent de la **latence** : environ +280 ms au p50 (polling, H5).
3. **Le rapport d'environ 10 entre B et C/D est celui du parallélisme réglé** (C06) : un worker B séquentiel contre `BULL_CONCURRENCY=10`. Il ne permet pas, à lui seul, de conclure sur H6 (supposition A9).
4. **B est lent même sous sa capacité** : environ 2 s au p50, car le lot de 10 est envoyé message par message. La latence de B dépend du polling **et** de la taille du lot (à reprendre dans H5).
5. **L'API ne limite jamais** : webhook ≤ 8 ms au p95, aucune itération k6 abandonnée.
6. Avec des paliers de 60 s, le ratio d'un palier tenu est d'environ 1,0, alors que les paliers de 15 s du test donnaient 0,93. D36 est confirmée.

**Décisions prises après ce bilan (D38 à D40) :**
- **Équité :** B est mesuré deux fois, tel que conçu (1 worker) et **B×10** (10 workers, `OUTBOX_WORKERS=10`, `outbox@10` dans le script de phase 1).
- **Marges :** un palier est tenu si ratio ≥ 0,98, pente du retard ≤ 2 % du débit envoyé et résorption ≤ 5 s.
- **Capacités avec le tiers lent selon D40 :** B = 5 req/s, C = 48 req/s, D = 48 req/s ; B×10 reste à mesurer.

### Phase 1, tiers lent : B×10 (2026-12-02)

6 paliers à partir de 16 req/s, aucune perte. Rapport : `results/phase1_20261202-211543/report.md`.

| Débit envoyé (req/s) | Tenu (D40) | Ratio | Bout en bout p50 / p95 (ms) |
|---|---|---|---|
| 16 | oui | 0,99 | 328 / 776 |
| 32 | oui | 1,00 | 652 / 1 705 |
| 40 | oui | 1,00 | 895 / 1 969 |
| 48 | oui | 1,00 | 1 132 / 2 133 |
| 56 | non | 0,95 | 2 851 / 4 546 |
| 64 | non | 0,83 | 7 103 / 12 655 |

Comparaison avec le tiers lent :

| | B | B×10 | C | D |
|---|---|---|---|---|
| Capacité (D40) | 5 | **48** | 48 | 48 |
| Bout en bout p50 à 16 req/s | – | 328 ms | 177 ms | 449 ms |
| Bout en bout p50 à 48 req/s | – | 1 132 ms | 181 ms | 583 ms |
| CPU moyen des workers à 48 req/s | – | 17,1 % (10 workers) | 11,3 % | 11,1 % (worker + relay) |
| Mémoire moyenne des workers à 48 req/s | – | ≈ 249 Mio | ≈ 78 Mio, plus Redis ≈ 13 | ≈ 124 Mio, plus Redis ≈ 13 |
| CPU PostgreSQL à 48 req/s | – | 6,8 % | 3,9 % | 7,9 % |

**Constats (C07).**
1. **À parallélisme égal, la capacité est la même** pour B×10, C et D. L'avantage de débit de D sur B vient du parallélisme réglé (C06 confirmé).
2. **La latence s'inverse avec la charge.** À faible charge, B×10 est plus rapide que D, qui attend deux pollings (relay puis worker). Près de la capacité, B×10 est environ deux fois plus lent, car chaque worker envoie son lot de 10 message par message.
3. **B×10 coûte plus de mémoire et de CPU applicatif que D** (10 processus Node). À parallélisme égal, H7 pourrait s'inverser sur ces indicateurs. PostgreSQL reste plus chargé en D. À suivre en phase 2.

### Phase 1, tiers rapide (2026-12-02)

B à partir de 4 req/s, B×10, C et D à partir de 32 req/s. Aucune perte. Rapports : `results/phase1_20261202-221608/` (B), `results/phase1_20261202-222638/` (B×10), `results/phase1_20261202-223704/` (C et D), `results/phase1_20261202-230222/` (C rejoué à 320, 384 et 448).

| Débit envoyé (req/s) | B | B×10 | C | D |
|---|---|---|---|---|
| 4 à 16 | tenu | – | – | – |
| 32 | tenu (1,00) | tenu (0,99) | tenu (0,99) | tenu (0,99) |
| 40 | **non** (0,979) | – | – | – |
| 48 | non (0,88) | – | – | – |
| 64 | non (0,67) | tenu (0,99) | tenu (0,99) | tenu (0,99) |
| 128 | – | tenu | tenu | tenu |
| 256 | – | tenu | tenu | tenu |
| 320 | – | tenu | tenu | tenu |
| 384 | – | tenu | tenu | tenu |
| 448 | – | tenu (1,00) | tenu (0,99) | tenu (1,01) |
| 512 | – | **non** (0,90) | **non** (0,91) | **non** (0,89) |

| | B | B×10 | C | D |
|---|---|---|---|---|
| Capacité (D40) | **32** | **448** | **448** | **448** |
| Plafond du débit livré | ≈ 42 msg/s | ≈ 459 msg/s | ≈ 465 msg/s | ≈ 457 msg/s |
| Bout en bout p50 sous la capacité | 326 à 456 ms | 128 à 199 ms | 16 à 34 ms | 280 à 471 ms |
| Au palier 448 : retard max, p50 | – | 295, 286 ms | 43, 34 ms | **795, 1 410 ms** |
| Webhook p95 | ≤ 5 ms | ≤ 4 ms | ≤ 5 ms | ≤ 5 ms |

**Constats.**
1. Le plafond commun d'environ 460 msg/s pour B×10, C et D, et d'environ 42 pour B, confirme C06 avec le tiers rapide : la capacité est d'environ (envois simultanés) / (latence moyenne du tiers).
2. **Latence sans saturation :** C est le plus rapide (pas de polling), puis B×10, puis D (deux pollings), puis B (polling et lot séquentiel).
3. **Près du plafond, D se dégrade avant C.** À 448 req/s, D est tenu au sens de D40, mais son retard maximal monte à 795 et sa latence p50 à 1,4 s, alors que C reste à 43 et 34 ms. Un palier tenu n'a pas forcément une latence stable.
4. **L'API n'est jamais le goulot**, même à 1 024 req/s : webhook ≤ 5 ms, aucune itération k6 abandonnée.
5. **Deux incidents d'outillage, corrigés :**
   - le premier essai de C et D a échoué au démarrage (tableau vide sous `set -u` avec le bash de macOS, I30) ;
   - le seuil d'arrêt séparé (ratio < 0,9) a laissé passer le palier 512 de C (0,906, non tenu) et envoyé l'affinage au-dessus de la capacité. C a été rejoué à 320, 384 et 448 req/s, et la règle d'arrêt est maintenant le verdict D40 (I31).

### Phase 1 : capacités retenues (D40)

| Capacité (req/s) | B | B×10 | C | D |
|---|---|---|---|---|
| Tiers lent (p50 170 ms) | 5 | 48 | 48 | 48 |
| Tiers rapide (p50 15 ms) | 32 | 448 | 448 | 448 |

Une seule répétition par palier. Les paliers limites (B à 40 req/s avec le tiers rapide, ratio 0,979 ; D à 448 req/s) pourraient basculer d'une répétition à l'autre.

### Phase 2 : E01 à E07

**But.** Rejouer les sept expériences aux débits déduits, avec le tiers réaliste, et mesurer leur **variance**.

| Élément | Valeur |
|---|---|
| Latence | les deux niveaux pour E01 et E07 ; un seul ailleurs (décidé au point 1) |
| Répétitions | 3 pour E01, E02 et E07 ; 1 ailleurs (D33) |
| Échecs aléatoires | désactivés, sauf décision contraire |

**Points à vérifier :**
- E04 : y a-t-il maintenant des jobs en attente dans Redis au moment du kill ? C'est la condition pour tester H2 (C05).
- E02 : un écart de rattrapage apparaît-il entre B et D (H4) ?
- E06 : faut-il une rétention courte pour produire un doublon (C01, décision ouverte) ? Réponse de la session 2 : non, aucun doublon même ainsi (C09) ; variante « réponse perdue » ajoutée (D54).

**Point de décision 2 :**
- les seuils marqués « à calibrer » dans `HYPOTHESES_ASSUMPTIONS.md` (latence p95, rattrapage, doublons, coût) ;
- les marges de réfutation des hypothèses comparatives (H4, H6, H7), à partir de la variance observée ;
- le nombre de répétitions officielles ;
- les durées de charge, les moments et durées de panne, et `SETTLE_TIMEOUT_S`.

### Phase 2, session 1 : E01 et E02 (2026-12-03)

45 runs, aucun échec, 3 répétitions chacun. Rapport : `results/phase2_s1_20261202-232301/report.md`. Calibrage, pas des résultats.

**E01, charge nominale : aucune perte ni doublon sur les 30 runs.**

| Bout en bout p50 | A | B | B×10 | C | D |
|---|---|---|---|---|---|
| Tiers lent (2,5 req/s) | 190 ms | ≈ 900 ms | ≈ 245 ms | 190 ms | ≈ 465 ms |
| Tiers rapide (16 req/s) | 20 ms | ≈ 420 ms | ≈ 125 ms | 22 ms | ≈ 290 ms |

| Mémoire applicative max | A | B | B×10 | C | D |
|---|---|---|---|---|---|
| Tiers lent | 44 Mio | 67 Mio | ≈ 270 Mio | 86 Mio | 122 Mio |
| Tiers rapide | 66 Mio | 92 Mio | ≈ 290 Mio | 109 Mio | 150 Mio |

WAL par message : A et C environ 0,25 à 0,4 Kio ; B et B×10 environ 1,3 à 1,6 Kio ; D environ 2,0 Kio.

**E02, panne du tiers de 10 s (tiers lent, 2,5 req/s).**

| | A | B | B×10 | C | D |
|---|---|---|---|---|---|
| Perdus (r1, r2, r3) | 25, 25, 25 | 0 | 0 | 0 | 0 |
| Refus 503 | 25 | ≈ 79 | 71 | ≈ 71 | ≈ 74 |
| Rattrapage | – | 10,0 s | 7,8 s | 7,7 s | 8,2 s |
| Bout en bout p95 | 354 ms | 17,4 s | 7,5 s | 7,5 s | 15,3 s |

**Constats.**
1. **Variance très faible** entre répétitions : moins de 3 % sur la latence et le rattrapage, pertes identiques ; environ 10 à 20 % sur le CPU ; le WAL par message est plus bruité (par exemple 1,2 à 2,0 Kio pour B×10), car il y a peu de messages par run. À utiliser au point de décision 2 pour les marges et le nombre de répétitions.
2. **H1 dans le bon sens** : A perd exactement les paiements arrivés pendant la panne (2,5 × 10 = 25) ; B, B×10, C et D ne perdent rien.
3. **H4 dans le bon sens, mais par le parallélisme** : D rattrape en 8,2 s contre 10,0 s pour B, et B×10 fait comme C (7,7 à 7,8 s), comme en C06.
4. **Écart de p95 expliqué : un artefact statistique.** Le p95 de bout en bout de D en E02 (15,3 s) est le double de celui de C et B×10 (7,5 s). Les délais se rangent par paliers de backoff : D a 8 messages au-delà de 12 s, C en a 7. Avec environ 150 messages, le p95 est le 8ᵉ plus lent : un seul message de plus dans le palier haut fait sauter le p95 d'un palier à l'autre. **À ce volume, le p95 n'est pas fiable pour comparer les configs en E02** ; il vaut mieux compter les messages par palier, ou prendre le délai moyen ou le rattrapage. À trancher au point de décision 2.
5. **Disjoncteur** : environ 71 à 79 appels inutiles au tiers pendant 10 s de panne, pour toutes les configurations qui réessaient.

### Phase 2, session 2 : E03 à E06 (2026-12-03)

13 runs, aucun échec. Rapport : `results/phase2_s2_20261203-002740/report.md`. Calibrage, pas des résultats.

| | A | B | C | D |
|---|---|---|---|---|
| E03, crash de l'API après un COMMIT : perdus | **1** | 0 | **1** | 0 |
| E05, relay arrêté 10 s : perdus | – | – | – | 0 (rattrapage 0,7 s) |
| E06, crash du relay (4 variantes) : doublons | – | – | – | 0 |

**Constats.**
1. **E03 et E05 vont dans le sens de H1**, sur une seule répétition.
2. **E04 n'était pas interprétable**, pour trois raisons :
   - **Banc** : le volume Redis gardait le `dump.rdb` d'un run précédent. Au redémarrage de Redis pendant la panne, ces clés (1 004) étaient rechargées en pleine mesure. De plus, le suivi du retard s'arrêtait au kill de Redis. Les deux sont corrigés (I33).
   - **D : les « perdus » n'étaient pas des pertes.** Après le redémarrage de Redis, le rattrapage dépasse la limite du tiers (24/s) : environ 1 450 refus 429 par run. Les jobs refusés repartent en backoff exponentiel (7 tentatives, puis 64 s d'attente), au-delà de l'attente de 180 s. Reproduit sur banc corrigé : 39 jobs `delayed`, **tous livrés** une fois l'attente prolongée (C08). D'où une attente de 600 s pour E04 (D53).
   - **C** : aucun 429. Les pertes (174 sans persistance, 167 avec AOF) sont réelles, mais mesurées sur le banc contaminé. À rejouer.
3. **E06 ne peut pas produire de doublon par un crash du relay**, même avec `BULL_KEEP_JOBS=0` et sans idempotence (C09). La variante attendue par D45 ne teste donc pas l'idempotence. Une variante « réponse perdue » est ajoutée (D54).

**À rejouer** (`SESSION=2b ./infra/phase2.sh`, 6 runs) : les 4 runs d'E04, puis les 2 runs d'E06 « réponse perdue ».

### Phase 2, session 2b : rejeu d'E04 et E06 « réponse perdue » (2026-12-03)

6 runs, aucun échec, banc corrigé (I33), attente de 600 s pour E04 (D53). Rapport : `results/phase2_s2b_20261203-054506/report.md`. Calibrage, pas des résultats.

**E04, Redis tué 5 s à 24 req/s (tiers lent).**

| | C sans persistance | C avec AOF | D sans persistance | D avec AOF |
|---|---|---|---|---|
| Perdus | 175 | 177 | **1** | **0** |
| `queue.add` échoués (journal de l'API) | 175 | 177 | – | – |
| Refus 429 | 0 | 0 | 1 472 | 1 422 |
| Retard après la fin de la charge | 0 s | 0 s | 225 s | 225 s |

**E06 « réponse perdue », 5 % (D, 2,5 req/s).**

| Idempotence | Réponses perdues | Doublons |
|---|---|---|
| on | 11 | 11 |
| off | 11 | 11 |

**Constats.**
1. **C : toutes les pertes sont des `queue.add()` refusés pendant la coupure** (175 et 177, exactement le nombre de perdus). Cela fait environ 7,3 s d'indisponibilité vue par l'API : 5,2 s de panne, plus la reconnexion. Aucun job déjà dans Redis n'est perdu, car à 24 req/s C traite deux fois plus vite que la charge et la file est presque vide. **Pour C, E04 ne teste donc pas la persistance**, seulement l'écriture hors transaction (C10).
2. **D : une perte sans persistance, par le mécanisme de H2** (D17). La ligne perdue a été publiée 0,34 s avant le kill ; son job a disparu avec Redis, et la ligne reste `published` sans être reprise. Avec AOF : 0 perte. **Dans le sens de H2, mais sur un seul message** : il n'y avait qu'environ un job en attente au moment du kill. Le signal est faible.
3. **Rattrapage lent de D** : toutes les lignes en attente finissent livrées, mais environ 225 s après la fin de la charge, à cause de la cascade de 429 (C08).
4. **Valeurs identiques au dixième près entre runs** (rattrapage de 131,4 s pour les 4 runs E04 D, sessions 2 et 2b ; 225,3 s de retard en 2b), vérifiées à la main sur les données brutes. Elles s'expliquent par le déterminisme du banc : graine fixe du mock, seau à jetons identique, backoff **sans jitter**. 131,4 s correspond au palier de 7 échecs (1 + 2 + … + 64 = 127 s de backoff, plus l'envoi). Conséquence : en E04, la variance entre répétitions sous-estime la variance réelle (C08).
5. **E06 « réponse perdue » : chaque réponse perdue donne un doublon, avec ou sans idempotence** (C11). Avec la variante « crash », qui donne 0 doublon (C09), **aucun scénario du banc ne montre un cas que l'idempotence de D empêche**. H3 est à reformuler (décision ouverte).

**Questions ouvertes pour le point de décision 2.**
- H3 : comment la reformuler, et faut-il un scénario où l'idempotence sert (par exemple, deux jobs du même message) ?
- E04 : faut-il davantage de jobs en attente au moment du kill (charge plus forte, ou panne du tiers simultanée) pour un signal H2 plus solide, et pour que l'AOF soit sollicité en C ?

### Phase 2, session 3 : E07 (2026-12-03, interrompue)

Lancée avec la graine variable (D56) et 600 s d'attente (D59), arrêtée au run 17 sur 32 : le Mac s'est mis en veille pendant les runs (C12). Les répétitions 1 et 2 ne montraient aucune perte ni doublon hors des runs touchés, mais **aucun chiffre de cette session n'est retenu** : les conditions n'étaient pas les mêmes d'un run à l'autre. Les sessions précédentes ont été vérifiées : aucune veille. À relancer avec le garde-fou D73.

### Phase 2, session 3 : E07 (2026-12-04)

Relancée sur secteur avec le garde-fou D73 : 32 runs, **tous valides**, aucune veille. Graine du mock = numéro de répétition (D56), attente de 600 s (D59). Rapport : `results/phase2_s3_20261204-100307/report.md`. Calibrage, pas des résultats.

**À 50 % (24 et 224 req/s), 3 répétitions : aucune perte ni doublon sur les 24 runs.**

| | B | B×10 | C | D |
|---|---|---|---|---|
| Débit livré, tiers lent (msg/s) | 5,2 | 23,8 | 24,0 | 24,0 |
| Débit livré, tiers rapide (msg/s) | 40 | 223 | 224 | 223 |
| Retard après la fin de la charge | 217 à 280 s | < 2 s | 0 s | < 2 s |
| p50 de bout en bout, tiers lent | ≈ 109 s | ≈ 470 ms | ≈ 177 ms | ≈ 470 ms |
| WAL par message | ≈ 1,6 Kio | ≈ 1,4 Kio | ≈ 0,25 Kio | ≈ 2,0 Kio |
| Mémoire applicative max, tiers lent | ≈ 77 Mio | ≈ 295 Mio | ≈ 150 Mio | ≈ 170 Mio |

**À 125 % (60 et 560 req/s), 1 répétition.**

| | B | B×10 | C | D |
|---|---|---|---|---|
| Non livrés à la fin, lent / rapide | 157 / 6 510 | 0 / 180 | 0 / 0 | 0 / 0 |
| Retard après la charge, lent / rapide | > 600 s / > 600 s | 118 s / 509 s | 122 s / 223 s | 221 s / 223 s |
| Refus 429, lent / rapide | 0 / 0 | 15 006 / 140 775 | 13 859 / 132 228 | 15 635 / 143 740 |
| Mémoire applicative max, lent / rapide | 97 / 266 Mio | 821 / **1 873 Mio** | 278 / 414 Mio | 323 / 483 Mio |

Redis monte au plus à environ 60 Mio (rapide, 560 req/s), loin de la limite de 256 Mio.

**Constats.**
1. **C06 et C07 se confirment avec la limite de débit** : B tel que conçu ne suit pas la charge à 50 % (5,2 et 40 msg/s livrés), alors que B×10, C et D la suivent. À débit égal, D coûte plus de WAL que B×10, et B×10 plus de mémoire que D.
2. **À 125 %, le tiers devient le goulot** : le seau à jetons renvoie des dizaines de milliers de 429. C et D livrent tout dans les 600 s ; B ne rattrape pas ; B×10 à 560 req/s laisse 180 messages non livrés et 654 webhooks abandonnés par k6.
3. **B×10 à 560 req/s consomme 1 873 Mio**, au-delà du budget d'un VPS de 2 Go (D67). À vérifier dans la campagne officielle, et à garder pour l'ADR (H7 à parallélisme égal).
4. **Variance avec la graine variable** : débit, latence p50 et p95, mémoire et WAL varient de moins d'environ 10 % entre répétitions. Le retard de B reste presque identique (217,1 / 217,7 / 217,4 s), car il dépend de la capacité de B, pas du hasard. Le **CPU** varie jusqu'à environ 80 % (D, tiers lent : 16 / 29 / 17 %), ce qui confirme D66 (rapporté sans verdict).
5. **Bruit de l'hôte sans veille** : deux runs valides ont des à-coups. B×10 à 224 req/s (r2) a 306 webhooks abandonnés, un webhook p95 de 521 ms et 550 refus 429 ; D à 24 req/s (r2) a un webhook p95 de 110 ms et 3 abandons. Le garde-fou D73 ne les voit pas (pas de trou dans les relevés). La règle D63 (étendues séparées) protège en partie les verdicts contre ce bruit ; à garder en tête pour la campagne officielle (machine peu chargée pendant les runs).

### Phase 3 : E08, journée de lancement

**But.** Mettre au point l'expérience composite (D26) : un pic de paiements, un tiers qui ralentit puis limite le débit.

| Élément | Valeur |
|---|---|
| Charge | rampe jusqu'au pic (forme à choisir) |
| Tiers | dégradation pendant le run par `POST /admin/behavior` : passage au niveau lent, puis seau à jetons actif |
| Échecs aléatoires | à décider |
| Configurations | à confirmer |

**Point de décision 3 :** le contenu figé d'E08 (forme du pic, déroulé de la dégradation, configurations), et la validation de H9.

## 4. Ce que le calibrage doit livrer au gel

`POC_CANVAS.md` ne peut être écrit qu'avec :

- [x] les marges du critère de capacité (D40) ;
- [x] les capacités mesurées (phase 1 terminée) : tiers lent B 5, B×10 48, C 48, D 48 ; tiers rapide B 32, B×10 448, C 448, D 448 ;
- [x] les débits d'E01 et d'E07 (D41, D42) ; le pic d'E08 reste à fixer (phase 3) ;
- [x] les paramètres du seau à jetons (D43) ;
- [x] les durées, moments de panne et délais de rattrapage de chaque expérience (D60, D53, D59) ;
- [x] les seuils et les marges de réfutation de chaque hypothèse (D63 à D67, D74) ;
- [x] le nombre de répétitions officielles (D57, D75) ;
- [x] le contenu d'E08 : hors campagne, reporté (D55) ;
- [x] les décisions encore ouvertes qui touchent les runs : E04 (D62), E06 (D61), disjoncteur et contraintes de schéma (D71).

**Gel fait le 2026-12-04 : `POC_CANVAS.md` (D76).**

## 5. Outillage à prévoir

| Besoin | État |
|---|---|
| Tiers réaliste (latence, seau, échecs) | fait : `src/mock-mail/behavior.ts`, variables `MOCK_*` |
| Script de la phase 1 (paliers géométriques, puis affinage) | fait : `infra/phase1-capacity.sh` (I29, règle d'arrêt I31) |
| Suivi du retard **pendant** le run (lignes `pending`, jobs en attente) | fait : `backlog.jsonl` (I28), intervalle réel d'environ 1,2 à 1,3 s pour 1 s demandée |
| Indicateurs de capacité par palier dans le rapport (D34) | fait : `infra/capacity-report.mjs` (ratio, débit livré, pente du retard, résorption) |
| Script de la phase 2 (trois sessions, D51) | fait : `infra/phase2.sh` (I32) |
| Charge en rampe pour E08 (`ramping-arrival-rate`) | à écrire |
| Dégradation du tiers en cours de run pour E08 | possible par `POST /admin/behavior` ; à brancher dans `run.sh` |
