# Pourquoi une table outbox ?

La table `outbox` règle le problème de départ du POC : enregistrer le paiement **et** garantir que le courriel de confirmation partira, même si quelque chose tombe entre les deux.

## Le problème : deux écritures qui ne sont pas atomiques

À l'arrivée du webhook de paiement, il faut :

1. écrire le paiement dans PostgreSQL, ce qui ouvre l'accès au cours ;
2. prévenir le service de courriel (le tiers).

Ces deux systèmes sont indépendants : aucune transaction ne les couvre ensemble. Quel que soit l'ordre choisi, un crash ou une panne au mauvais moment laisse un état incohérent.

| Ordre | Ce qui peut casser | Résultat |
|---|---|---|
| Commit, puis envoi (config A) | Le tiers est en panne, ou l'API crashe juste après le commit | Paiement enregistré, **courriel perdu sans trace** |
| Envoi, puis commit | Le commit échoue après l'envoi | Courriel envoyé pour un paiement **qui n'existe pas** |
| Commit, puis `queue.add()` (config C) | Redis est indisponible à ce moment-là | Même chose que A : le message n'existe nulle part |

C'est le *dual write problem*. Les retries de BullMQ (config C) n'y changent rien : ils protègent l'envoi **une fois le job dans Redis**, mais pas le passage de PostgreSQL à Redis.

## La solution : n'écrire que dans une seule base

On ne parle pas au monde extérieur pendant la transaction. On écrit **l'intention d'envoyer** comme une ligne de plus, dans la même base et **la même transaction** que le paiement :

```sql
BEGIN;
INSERT INTO payments (...) VALUES (...);
INSERT INTO outbox (id, aggregate_id, type, payload) VALUES (...);  -- status = 'pending'
COMMIT;
```

PostgreSQL garantit que les deux lignes existent ensemble, ou qu'aucune n'existe. On ne peut plus avoir de paiement sans courriel prévu.

L'envoi réel se fait **après**, par un autre processus (le worker en B, le relay puis le worker BullMQ en D) :

- si le tiers est en panne, la ligne reste `pending` et sera retentée ;
- si le worker crashe, la ligne est toujours là au redémarrage.

**Le message ne peut plus se perdre, il ne peut qu'être en retard.**

## Ce que chaque colonne apporte

| Colonne | Rôle |
|---|---|
| `status` | État d'avancement : `pending`, `published` (config D uniquement), `sent`, `failed` |
| `attempts` | Nombre d'échecs. Après `RETRY_MAX_ATTEMPTS` échecs, la ligne passe `failed` et n'est plus retentée. |
| `next_attempt_at` | Prochaine tentative au plus tôt (migration 002). Après un échec, elle est repoussée selon le backoff exponentiel, le même que BullMQ en C/D. |
| `aggregate_id` | Le paiement concerné. C'est le lien avec la clé de réconciliation, `paymentId`. |
| `published_at`, `sent_at` | Horodatages qui permettent de mesurer les délais |
| Index `(status, next_attempt_at)` | Le worker cherche sans cesse « les lignes `pending` dont la prochaine tentative est due ». Sans cet index, chaque recherche parcourrait toute la table. |

## Le prix à payer

L'outbox n'est pas gratuite, et c'est ce que le POC mesure :

- **Livraison « au moins une fois ».** Si le worker envoie puis crashe avant de marquer `sent`, la ligne sera renvoyée. D'où les doublons possibles et la table `processed_messages`.
- **Charge PostgreSQL.** Il y a des écritures en plus (insert, puis updates de statut) et du polling permanent.

## Et la config D ?

L'outbox seule (B) résout déjà la perte de messages : c'est pourquoi la question n'est pas « Outbox ou BullMQ ». D garde l'outbox pour la garantie, mais délègue l'envoi à BullMQ : le relay recopie les lignes `pending` dans Redis, puis BullMQ gère retries, backoff et parallélisme.

Ce que D garde de B : si Redis est coupé, `queue.add()` échoue dans la transaction du relay. Celle-ci est annulée, les lignes restent `pending`, et le relay les publie quand Redis revient. En C, le même incident perd le courriel.

Question posée par le POC : **ce que BullMQ ajoute vaut-il la complexité et les ressources en plus ?** Cela inclut un processus de plus, Redis, et de nouveaux cas de panne (E04, E05, E06).
