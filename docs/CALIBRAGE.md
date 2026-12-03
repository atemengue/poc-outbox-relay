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

**Point de décision 1 :**
- le débit d'E01 : une fraction de la capacité de B, à choisir ;
- les débits d'E07 et le pic d'E08 : au-dessus de la capacité de B ;
- les paramètres du seau à jetons, par rapport aux capacités mesurées ;
- le niveau de latence des expériences qui n'en testent qu'un ;
- les marges du critère de capacité ;
- la vérification que A tient le débit d'E01.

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
- E06 : faut-il une rétention courte pour produire un doublon (C01, décision ouverte) ?

**Point de décision 2 :**
- les seuils marqués « à calibrer » dans `HYPOTHESES_ASSUMPTIONS.md` (latence p95, rattrapage, doublons, coût) ;
- les marges de réfutation des hypothèses comparatives (H4, H6, H7), à partir de la variance observée ;
- le nombre de répétitions officielles ;
- les durées de charge, les moments et durées de panne, et `SETTLE_TIMEOUT_S`.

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

- [ ] les marges du critère de capacité et les capacités mesurées (phase 1) ;
- [ ] les débits d'E01, d'E07 et du pic d'E08 ;
- [ ] les paramètres du seau à jetons ;
- [ ] les durées, moments de panne et délais de rattrapage de chaque expérience ;
- [ ] les seuils et les marges de réfutation de chaque hypothèse ;
- [ ] le nombre de répétitions officielles ;
- [ ] le contenu d'E08 ;
- [ ] les décisions encore ouvertes qui touchent les runs : E04, E06, disjoncteur, contraintes de schéma.

## 5. Outillage à prévoir

| Besoin | État |
|---|---|
| Tiers réaliste (latence, seau, échecs) | fait : `src/mock-mail/behavior.ts`, variables `MOCK_*` |
| Script de la phase 1 (paliers géométriques, puis affinage) | fait : `infra/phase1-capacity.sh` (I29) |
| Suivi du retard **pendant** le run (lignes `pending`, jobs en attente) | fait : `backlog.jsonl` (I28), intervalle réel d'environ 1,2 à 1,3 s pour 1 s demandée |
| Indicateurs de capacité par palier dans le rapport (D34) | fait : `infra/capacity-report.mjs` (ratio, débit livré, pente du retard, résorption) |
| Charge en rampe pour E08 (`ramping-arrival-rate`) | à écrire |
| Dégradation du tiers en cours de run pour E08 | possible par `POST /admin/behavior` ; à brancher dans `run.sh` |
