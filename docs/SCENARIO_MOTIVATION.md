# Scénario de motivation

> **Statut : validé dans son principe le 2026-11-29 (D25 à D27).** Les valeurs chiffrées (taille du pic, latence, limite de débit) restent **à calibrer**. Elles seront figées dans `docs/POC_CANVAS.md`.

## 1. Le contexte

Une plateforme e-learning tourne sur **un seul VPS** (supposition A1). Elle est exploitée par un développeur seul ou une petite équipe, sans SRE.

Quand un paiement réussit, le fournisseur de paiement envoie un **webhook**. La plateforme enregistre l'achat, ouvre l'accès au cours, puis envoie au client un **courriel qui contient son lien d'accès au cours**. Ce courriel passe par un fournisseur de courriel transactionnel (le « tiers »).

## 2. Ce que coûte une perte

Le courriel n'est pas une simple politesse : **c'est par lui que le client accède à ce qu'il a payé**. S'il se perd :

- le client a payé et n'a rien reçu ;
- il ouvre un billet de support, ou demande un remboursement, ou conteste le paiement auprès de sa banque ;
- l'équipe, sans SRE, ne s'en aperçoit souvent **que par la plainte du client**, puisque l'erreur a été absorbée « sans trace ».

C'est ce qui fonde l'invariant non négociable (`INVARIANTS.md`) : aucun paiement commité ne perd son courriel sans trace.

## 3. Le récit : une journée de lancement

> *Lundi, 9 h. Un nouveau cours populaire ouvre ses inscriptions, avec une promotion de lancement. Les paiements arrivent **en pic**, bien au-dessus du débit habituel. Le fournisseur de courriel répond **plus lentement** que d'habitude, puis commence à **limiter le débit** (réponses 429, « trop de requêtes »).*
>
> *Questions : combien de clients ont payé sans recevoir leur accès ? Combien l'ont reçu deux fois ? Combien de temps a duré le retard ? Et qu'a coûté chaque mécanisme sur le VPS ?*

Ce récit n'est **pas** fait pour favoriser D. Il crée les conditions où D **pourrait** faire mieux que B (un tiers lent, où le parallélisme compte), et celles où il pourrait faire **pire** (un tiers qui limite le débit, où le parallélisme multiplie les refus). Les deux résultats sont acceptables : le POC réussit s'il tranche (`HYPOTHESES_ASSUMPTIONS.md`, section 1).

## 4. Ce que le récit change dans le POC

| Élément du récit | Traduction dans le POC | Hypothèses concernées |
|---|---|---|
| Le courriel contient l'accès au cours | Récit seulement : il justifie le coût d'une perte | H1 |
| Un fournisseur de courriel réel n'est jamais instantané | **Tiers réaliste comme base de toutes les expériences** : latence par appel, à calibrer (D27) | H4, H5, H6 |
| Le fournisseur limite le débit | Le mock répond **429** au-delà d'un débit, à calibrer (D27) | H6, H9 |
| Les paiements arrivent en pic | Charge en **rampe** (k6 `ramping-arrival-rate`) au lieu d'un débit constant | H6, H9 |
| Tout arrive en même temps | **E08 « journée de lancement »** : expérience composite (D26) | H9 |

Les expériences E01 à E07 restent des **pannes isolées** (supposition A8). Le récit leur sert de fil conducteur ; seule E08 combine les conditions.

## 5. Ce qui reste à décider

- La forme de la latence (fixe ou aléatoire autour d'une moyenne, avec graine) et sa valeur : à calibrer, à justifier par une source.
- La limite de débit du mock (seuil, fenêtre) : à calibrer.
- Le taux d'échec aléatoire en fonctionnement normal (503 isolés, « accepté mais réponse perdue ») : proposé, non tranché.
- La forme du pic (débit de base, débit de crête, durée de la montée) : à calibrer.
- Le contenu exact d'E08 (quelles conditions, dans quel ordre) : à définir.

## 6. Pistes mises de côté

- **Redéploiement en pleine charge** (E03 et E04 vus comme le quotidien d'un développeur seul) : non retenu dans le récit, E03 et E04 restent des pannes isolées.
- **Mesure de la détectabilité d'une perte** (outbox visible, ligne de log, ou rien) : non retenue pour l'instant.
- **Courriel fantôme** (le courriel part, le paiement est annulé après coup) : voir `HYPOTHESES_ASSUMPTIONS.md`, section 6.
- **Doublons coûteux** (second effet de bord non idempotent) et **webhooks rejoués** par le fournisseur de paiement : cités comme extensions.
