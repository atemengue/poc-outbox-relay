# Hypothèses, suppositions et mesures de succès

> **Statut : brouillon, à améliorer.** Rien ici n'est encore validé. Les seuils notés « à calibrer » seront fixés après une campagne de calibrage, puis **figés dans `docs/POC_CANVAS.md` avant le premier run officiel**.

Ce document distingue trois choses :

- **Les suppositions (A…)** : des prémisses acceptées **sans les tester**. Si l'une est fausse, les conclusions du POC sont fragilisées.
- **Les hypothèses (H…)** : des affirmations que les expériences doivent **confirmer ou réfuter**.
- **Les mesures de succès** : la façon dont chaque hypothèse est tranchée, à partir des fichiers d'un run.

## 1. Ce que veut dire « succès »

1. **Succès du POC.** Répondre avec des preuves reproductibles à la question : *qu'apporte la combinaison Outbox + BullMQ (D) par rapport à l'Outbox seule (B), et à quel coût ?* Le POC réussit même si D est désavantagé, dès lors que chaque hypothèse est **confirmée ou réfutée** par des runs.
2. **Succès d'une configuration.** Respecter les critères de la section 4. C'est ce qui permet de recommander B ou D dans `docs/ADR.md`.

## 2. Suppositions

| ID | Supposition | Pourquoi elle compte | Si elle est fausse |
|---|---|---|---|
| A1 | Le contexte est **un seul VPS** aux ressources limitées (supposé de **2 Go** de mémoire pour le budget de H7, D67), exploité par un développeur seul ou une petite équipe, sans SRE (`CLAUDE.md`, « Problème ») | Elle justifie l'importance du coût en ressources et en complexité | Un contexte multi-serveurs ou avec une équipe d'exploitation change la pondération des coûts |
| A2 | La **VM Docker Desktop** (macOS) est assez représentative d'un VPS pour **comparer** les configurations entre elles | Toutes les mesures y sont faites (D18) | Les valeurs absolues ne se transposent pas ; seules les comparaisons relatives restent valables |
| A3 | Le **mock-mail** représente correctement un fournisseur de courriel : une **latence par appel** et une **limite de débit (429)**, à calibrer (D27) ; un 503 immédiat pendant une panne (D02) | La panne du tiers et ses limites sont simulées par lui | Les valeurs choisies ne reflètent pas un vrai fournisseur ; les timeouts et les échecs aléatoires ne sont pas couverts (non tranché) |
| A4 | Pour un courriel de confirmation, **un doublon est moins grave qu'une perte** | Elle justifie « au moins une fois » plutôt que « exactement une fois » (L1) | Si les doublons sont inacceptables, l'idempotence devient obligatoire et son coût doit être mesuré |
| A5 | Le réseau entre les conteneurs est local et fiable ; seuls les composants testés tombent en panne | Les pannes sont injectées une à la fois | Les pannes réseau partielles (latence, coupures) ne sont pas couvertes |
| A6 | Les horloges de PostgreSQL et du mock sont celles d'une même machine | Le délai de bout en bout compare deux horloges | Un décalage fausse les latences de quelques millisecondes |
| A7 | La **charge k6** (débit constant, ou rampe pour le pic de lancement, paiements tous différents) représente le trafic de webhooks de la plateforme | Elle sert à E01, E07 et E08 | Les webhooks rejoués ne sont pas testés |
| A8 | Une panne à la fois suffit pour comparer les configurations, **sauf en E08** qui combine volontairement le pic et le tiers limité (D26) | Les expériences E02 à E06 isolent chacune une panne | Les autres pannes combinées (ex. Redis et tiers en même temps) ne sont pas mesurées (voir C05) |
| A9 | Les valeurs provisoires des paramètres (retry, polling, lot, concurrence, rétention) ne favorisent aucune configuration de façon décisive | Elles sont alignées entre B, C et D (D05, D13) | Une config pourrait gagner ou perdre seulement à cause de son réglage. **Mise en défaut par la phase 1 (C06)** : avec le tiers lent, l'écart de capacité B/D est celui du parallélisme réglé (1 contre 10). À trancher avant de conclure sur H6 |

## 3. Hypothèses

| ID | Hypothèse | Expériences | Réfutée si… |
|---|---|---|---|
| H1 | **Fiabilité.** B et D ne perdent aucun message, quelle que soit la panne testée. A perd en E02 et E03, C perd en E03 et E04 | E02 à E06 | B ou D perd au moins un message |
| H2 | **Faille de D.** Sans persistance Redis, D perd les jobs `published` présents dans Redis au moment du kill ; avec AOF, il n'en perd aucun (D17, D24) | E04 (D, avec des jobs en attente au moment du kill, voir C05) | 0 perte sans AOF avec une file non vide, ou des pertes avec AOF |
| H3 | **Doublons.** Les doublons restent rares en B et D. En E06, ils n'apparaissent que sans idempotence **et** avec une rétention courte (C01). **À reformuler** : le calibrage ne donne aucun doublon avec une rétention nulle sans idempotence (C09), mais des doublons avec idempotence quand le tiers perd ses réponses (C11) | E03, E06 | Des doublons avec `IDEMPOTENCY=on`, ou des doublons en E06 avec une rétention longue |
| H4 | **Rattrapage.** Après une panne, D vide le retard plus vite que B, grâce à l'envoi en parallèle (D13) | E02, E05 | B rattrape aussi vite ou plus vite que D |
| H5 | **Latence nominale.** Sans panne, B et D ajoutent une latence de l'ordre de l'intervalle de polling ; A et C restent quasi instantanés | E01 | La latence de B ou D est sans rapport avec l'intervalle de polling |
| H6 | **Charge élevée.** Sous forte charge, D tient un débit de livraison plus élevé que B. C'est là que D apporte quelque chose. **À reformuler (D38)** : préciser la variante de B (tel que conçu, ou B×10 à parallélisme égal) et le niveau de latence | E07 | Le débit de B est supérieur ou égal à celui de D |
| H7 | **Coût en ressources.** D consomme plus que B : un processus de plus, Redis, et plus d'écritures PostgreSQL (une mise à jour `published` en plus par message) | E01, E07 | Le coût de D est inférieur ou égal à celui de B |
| H8 | **Complexité.** D est plus complexe que B : plus de processus, de modes de panne et de paramètres | Grille de complexité | Le score de D est inférieur ou égal à celui de B |
| H9 | **Journée de lancement (brouillon, à valider).** Avec un pic et un tiers qui limite le débit, B et D ne perdent rien ; le parallélisme de D augmente le nombre de refus 429 sans accélérer la livraison, car le tiers devient le goulot | E08 | D livre nettement plus vite que B sous la limite, ou B ou D perd un message |

Les runs de calibrage du 2026-11-28 vont dans le sens de H1, H5 et H7. Ils ne comptent pas : une seule répétition, seuils non fixés, et surtout un **mock instantané**, ce qui rendait H4 et H6 non discriminantes. Depuis D27, le tiers a une latence et une limite de débit : il faudra recalibrer.

## 4. Mesures de succès

Chaque mesure se calcule à partir des fichiers produits par `infra/run.sh`.

| Mesure | Définition | Source | Critère | Seuil |
|---|---|---|---|---|
| **Taux de perte** | perdus / créés | `reconcile.json` | B et D : **= 0** | **0**. Ce n'est pas un seuil choisi : c'est l'invariant non négociable (`INVARIANTS.md`) |
| Doublons | paiements dupliqués, rapportés aux réponses perdues du tiers (`lostResponses`) | `reconcile.json`, `receptions.json` | B et D : 0 sans réponse perdue ; au plus 1 par réponse perdue | seuil métier (D67) |
| Temps de rattrapage | dernière livraison d'un message créé pendant la panne, moins `fault_end` | `events.jsonl`, `receptions.json`, `payments.csv` | E02, E05 : ≤ 60 s ; comparaisons selon D63 | seuil métier (D67) |
| Latence de bout en bout | p50 et p95 sur les messages des 3 répétitions réunies (D65), délai moyen rapporté | `receptions.json`, `payments.csv` | E01 : p95 ≤ 5 s | seuil métier (D67) |
| Débit soutenu | messages livrés par seconde pendant la charge | `receptions.json`, `events.jsonl` | E07 : comparaison selon D63 | règle D63 |
| Mémoire | maximum de la somme des conteneurs applicatifs, Redis compris | `stats.jsonl` | Comparaison D/B selon D63 ; surcoût de D sur B ≤ 10 % d'un VPS de 2 Go (≈ 200 Mio) | seuil métier (D67) |
| CPU | moyenne et maximum par conteneur | `stats.jsonl` | Rapporté sans verdict (D66) | – |
| Écritures PostgreSQL | octets de WAL, commits et mises à jour **par message** | `pg_before.json`, `pg_after.json` | WAL par message : comparaison D/B selon D63 | règle D63 |
| Mémoire Redis | maximum de `used_memory` | `redis.jsonl` | Sous la limite du conteneur, sans OOM kill | 256 Mo (D04) |
| Complexité | score de la grille | grille, section 5 | Comparaison de D et B | grille à définir |

Une hypothèse est tranchée sur **toutes les répétitions** d'un même scénario, pas sur un seul run : 3 répétitions (D57), graine du mock = numéro de répétition (D56). Comparaisons : « X fait mieux que Y » si les étendues des 3 répétitions ne se chevauchent pas **et** si l'écart des moyennes est d'au moins 10 % (D63).

## 5. Grille de complexité (à définir)

Critères possibles, à choisir et à pondérer **avant** les mesures :

| Critère | Mesure possible |
|---|---|
| Processus à exploiter | nombre de conteneurs applicatifs par configuration |
| Composants d'infrastructure | PostgreSQL seul, ou PostgreSQL et Redis |
| Modes de panne à surveiller | nombre de pannes qui changent le résultat (E02 à E06) |
| Paramètres à régler | nombre de variables propres à la configuration |
| Code propre à la configuration | lignes de code dans `src/delivery/`, `src/worker/`, `src/relay/` |
| Opérations de reprise | actions manuelles nécessaires après une panne |

## 6. À trancher ou à améliorer

- [ ] Valider, reformuler, ajouter ou retirer les suppositions A1 à A9.
- [ ] Valider, reformuler, ajouter ou retirer les hypothèses H1 à H8.
- [ ] Faire une campagne de calibrage, puis fixer les seuils « à calibrer ».
- [ ] Fixer les paramètres des expériences : débit, durée, moment et durée des pannes, nombre de répétitions.
- [ ] Définir la grille de complexité et sa pondération.
- [x] Décider comment jouer E04 pour tester H2 : à 24 req/s avec le tiers lent (D52).
- [x] Décider comment jouer E06 : les deux variantes (D45).
- [ ] Reporter la version figée dans `docs/POC_CANVAS.md`.

**Mis de côté (à reprendre plus tard).** Le « courriel fantôme » : le courriel part, mais le paiement échoue. L'outbox protège déjà du cas « envoi avant commit ». Le cas réaliste est une annulation après coup (remboursement, contestation). Il demande une compensation (courriel d'annulation, révocation de l'accès) et pose la question de l'ordre des messages : le parallélisme de D ne le garantit pas. Niveaux envisagés : récit seulement, mesure légère des inversions d'ordre, ou complet avec un worker qui relit l'état du paiement.
