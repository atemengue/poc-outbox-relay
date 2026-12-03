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
| H1 | **Fiabilité.** B et D ne perdent aucun message dans les pannes testées, **sauf D en E04 sans persistance Redis, qui relève de H2** (D72). A perd en E02 et E03, C perd en E03 et E04 | E02 à E06 | B perd au moins un message ; ou D perd au moins un message hors E04 sans persistance |
| H2 | **Faille de D.** Sans persistance Redis, D perd les jobs `published` présents dans Redis au moment du kill ; avec AOF, il n'en perd aucun (D17, D24) | E04 (D, avec des jobs en attente au moment du kill, voir C05) | 0 perte sans AOF avec une file non vide, ou des pertes avec AOF |
| H3 | **Doublons : limite du « au moins une fois ».** En D, un crash du relay entre l'enqueue et le marquage ne produit pas de doublon. Les doublons viennent des réponses perdues du tiers : au plus un par réponse perdue, et l'idempotence ne les réduit pas. *Reformulée après le calibrage (C09, C11, D68).* | E06 (crash et réponse perdue, idempotence on/off, D61) | Un doublon après un crash du relay ; plus d'un doublon par réponse perdue ; ou l'idempotence réduit les doublons selon D63 |
| H4 | **Rattrapage.** Après une panne, D vide le retard plus vite que B, grâce à l'envoi en parallèle (D13) | E02, E05 | B rattrape aussi vite ou plus vite que D |
| H5 | **Latence nominale.** Sans panne, B et D ajoutent une latence de l'ordre de l'intervalle de polling ; A et C restent quasi instantanés | E01 | La latence de B ou D est sans rapport avec l'intervalle de polling |
| H6 | **Charge élevée, deux volets.** H6a : D tient un débit de livraison plus élevé que B tel que conçu (1 worker). H6b : à parallélisme égal, D ne tient **pas** un débit plus élevé que B×10. Le gain de D vient du parallélisme (C06, C07). *Reformulée après le calibrage (D69).* Comparaisons selon D63, aux deux niveaux de latence | E07 | H6a : B fait aussi bien ou mieux que D. H6b : D fait mieux que B×10 selon D63 |
| H7 | **Coût en ressources.** D consomme plus que B : un processus de plus, Redis, et plus d'écritures PostgreSQL (une mise à jour `published` en plus par message) | E01, E07 | Le coût de D est inférieur ou égal à celui de B |
| H8 | **Complexité.** D est plus complexe que B : il dépasse B sur la majorité des critères de la grille (section 5, D70) | Grille de complexité | D dépasse B sur 3 critères ou moins, sur 6 |
| H9 | **Journée de lancement : reportée (D55).** Avec un pic et un tiers qui limite le débit, B et D ne perdent rien ; le parallélisme de D augmente le nombre de refus 429 sans accélérer la livraison. Hors de la campagne officielle, à reprendre sur la branche suivante avec E08 | E08 | – |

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

## 5. Grille de complexité (D70)

Critères **comptables, sans pondération**, fixés avant les mesures. Chacun se compte pour B (tel que conçu) et pour D ; B×10, A et C sont rapportés à titre indicatif. H8 est confirmée si D dépasse B sur **au moins 4 critères sur 6**.

| Critère | Ce qu'on compte |
|---|---|
| Processus à exploiter | conteneurs applicatifs du profil Compose (hors mock-mail) |
| Composants avec état | services qui gardent des données à protéger : PostgreSQL, Redis |
| Modes de panne propres | expériences E02 à E06 dont le résultat (pertes, doublons ou rattrapage) dépend d'un composant propre à la configuration |
| Paramètres à régler | variables d'environnement lues seulement par le chemin de livraison de la configuration |
| Code propre | lignes de code (hors commentaires et lignes vides) des fichiers de `src/delivery/`, `src/worker/`, `src/relay/` et `src/queue.ts` utilisés par la configuration |
| Réglages d'exploitation | actions d'exploitation requises pour tenir l'invariant : persistance Redis, surveillance d'un retard, reprise manuelle de lignes bloquées |

## 6. À trancher ou à améliorer

- [ ] Valider, reformuler, ajouter ou retirer les suppositions A1 à A9.
- [ ] Valider, reformuler, ajouter ou retirer les hypothèses H1 à H8 (H3 et H6 reformulées : D68, D69).
- [x] Faire une campagne de calibrage, puis fixer les seuils « à calibrer » (D63 à D67).
- [x] Fixer les paramètres des expériences : débit, durée, moment et durée des pannes, nombre de répétitions (D55 à D62).
- [x] Définir la grille de complexité : critères comptables, sans pondération (D70).
- [x] Décider comment jouer E04 pour tester H2 : à 24 req/s avec le tiers lent (D52).
- [x] Décider comment jouer E06 : les deux variantes (D45).
- [ ] Reporter la version figée dans `docs/POC_CANVAS.md`.

**Mis de côté (à reprendre plus tard).** Le « courriel fantôme » : le courriel part, mais le paiement échoue. L'outbox protège déjà du cas « envoi avant commit ». Le cas réaliste est une annulation après coup (remboursement, contestation). Il demande une compensation (courriel d'annulation, révocation de l'accès) et pose la question de l'ordre des messages : le parallélisme de D ne le garantit pas. Niveaux envisagés : récit seulement, mesure légère des inversions d'ordre, ou complet avec un worker qui relit l'état du paiement.
