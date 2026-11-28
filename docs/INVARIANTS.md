# Invariants

Ce document liste les propriétés que le système doit garantir, celles qui comptent pour la comparaison des configurations, et la façon dont chacune est garantie et vérifiée.

Les invariants sont formulés à partir du problème de départ (`CLAUDE.md`, « Problème ») et de ce que le code et les scripts de preuve garantissent réellement. Ils sont **à valider** par le responsable du projet avant le premier run officiel.

## 1. L'invariant non négociable

> **Aucun paiement enregistré ne peut perdre son courriel sans trace.**

Concrètement :

1. Si le paiement est commité, la ligne outbox l'est aussi, **dans la même transaction** (`recordPayment()` → `inTransaction`).
2. Chaque ligne outbox finit soit livrée (`sent`), soit en échec **visible** (`failed`). Elle ne disparaît jamais en silence.

C'est exactement le problème de départ : « si le tiers est en panne et que l'erreur est absorbée, le courriel est perdu sans trace ». C'est aussi ce qui sépare les configurations :

| Config | Respecte l'invariant ? | Preuve |
|---|---|---|
| A (`fire_and_forget`) | **Non, voulu** : une panne du tiers perd le courriel en silence | `infra/check-step3.sh` : N perdus, l'API a répondu 200 |
| B (`outbox`) | Oui | `infra/check-step4.sh` : 0 perte après une panne du tiers |
| C (`bullmq`) | **Non, voulu** : Redis coupé au moment du `queue.add()` perd le courriel (seulement loggé) | `infra/check-step5.sh` : N perdus |
| D (`outbox_relay_bullmq`) | Oui, **sauf** si Redis perd un job déjà `published` | `infra/check-step6.sh` : 0 perte avec Redis coupé |

La seule faille connue de D vient de la décision D17 : le relay ne lit que `pending`. Elle est **mesurée** en E04, sans puis avec AOF. Savoir si D garde cet invariant aussi bien que B est la question centrale du POC.

Une ligne `failed` respecte l'invariant (l'échec est visible), mais elle compte comme **perdue** dans la réconciliation (D05).

## 2. Invariants de livraison

| ID | Invariant | Garanti par | Vérifié par |
|---|---|---|---|
| L1 | **Au moins une fois**, pas exactement une fois : les doublons sont possibles, mais mesurés | Retries ; renvoi du lot après un crash avant COMMIT (B, D09) | `check-step6.sh` scénario 4 : N doublons sans idempotence |
| L2 | **Le paiement ne dépend pas du tiers** : le commit a lieu même si le tiers ou Redis est en panne | La transaction du paiement est distincte de l'envoi | `check-step3.sh` à `check-step6.sh` : toujours 200, paiement créé |
| L3 | **Identité stable d'un message** : le même `messageId` d'un essai à l'autre (`outbox.id` en B et D, id du job en C) | Le code | Journal du mock-mail |
| L4 | **Statuts qui n'avancent que dans un sens** : `pending` → (`published`, en D) → `sent` ou `failed` ; `sent` et `failed` sont finaux | **Le code uniquement** | Indirectement (statuts finaux de la réconciliation) |
| L5 | **Abandon borné** : `failed` exactement quand `attempts = RETRY_MAX_ATTEMPTS` | `src/worker/retry.ts` (B) ; options BullMQ (C, D) | `check-step4/5/6.sh` : 3 tentatives donnent 3N refus |
| L6 | **Un seul traitement à la fois** pour une ligne `pending` | `FOR UPDATE SKIP LOCKED` ; un seul lecteur des `pending` par mode (I12) | `check-step4.sh` : 2 workers, 0 doublon |
| L7 | **Une ligne outbox par paiement** | **Rien dans la base** : seulement la clé primaire de `payments` (409 sur un `paymentId` en double) | Non vérifié directement |

## 3. Invariants du banc de mesure

| ID | Invariant | Pourquoi | Où |
|---|---|---|---|
| B1 | **Une seule variable : `DELIVERY_MODE`** | Sinon la comparaison ne vaut rien | `src/delivery/`, profils Compose |
| B2 | **Le mock-mail est la source de vérité et ne déduplique jamais** | On mesure ce qui est réellement arrivé, pas ce que la base croit | `src/mock-mail/server.ts` |
| B3 | **Même politique de retry pour B, C et D** | Comparabilité ; formule du backoff vérifiée identique | D05, `src/worker/retry.ts`, `src/queue.ts` |
| B4 | **Les faiblesses de A et C ne se corrigent pas** | Ce sont les points de comparaison | `CLAUDE.md` |
| B5 | **Critères figés avant de mesurer** | Ne pas ajuster les critères aux résultats | `docs/POC_CANVAS.md`, à écrire |
| B6 | **Réconciliation par `paymentId`**, UUID comparés en minuscules | Clé commune aux 4 configs | D03, I04 |
| B7 | **Mêmes ressources pour les configs comparées** | PostgreSQL et Redis aux mêmes limites ; conteneurs applicatifs sans limite ; JS précompilé | D18, D19, D20 |

## 4. Failles connues

Ces invariants ne tiennent que par le code, sans aucune garantie dans la base :

| Invariant | Faille | Correction possible |
|---|---|---|
| L7 | Aucune contrainte n'impose une seule ligne outbox par paiement | Migration : `UNIQUE (aggregate_id, type)` sur `outbox` |
| L4 | Les valeurs de `status` ne sont pas contrôlées | Migration : `CHECK (status IN ('pending', 'published', 'sent', 'failed'))` |
| L4 | Rien n'empêche un statut de revenir en arrière, sauf le code | Trigger, ou conditions dans les `UPDATE` (`WHERE status = …`). `check-step6.sh` scénario 4 fait revenir des lignes `sent` en `pending` **exprès**, pour simuler la condition du doublon en E06 |

Ajouter ces contraintes modifie le schéma : c'est une décision ouverte (voir `CLAUDE.md`).

## 5. Comment un invariant est vérifié pendant un run

La réconciliation (`ROLE=reconcile npx tsx src/main.ts`) donne, pour chaque run :

| Mesure | Invariant concerné |
|---|---|
| Perdus = 0 | Invariant non négociable (B, D) |
| Outbox : aucune ligne `pending` ou `published` en fin de run | Invariant non négociable, partie 2 : tout est livré ou `failed` |
| Paiements dupliqués | L1 : mesuré, pas forcément nul |
| Réceptions inconnues = 0 | B2 et B6 : le mock ne reçoit que des paiements qui existent |
| Refus 503 du mock | L5 : nombre d'essais cohérent avec `RETRY_MAX_ATTEMPTS` |
