# Scénario de motivation

> **Statut : validé dans son principe le 2026-11-29 (D25 à D27), forme du tiers le 2026-12-02 (D28 à D30).** Les valeurs chiffrées (taille du pic, latence, limite de débit) restent **à calibrer**. Elles seront figées dans `docs/POC_CANVAS.md`.

## 1. Le contexte

Une plateforme e-learning tourne sur **un seul VPS** (supposition A1). Elle est exploitée par un développeur seul ou une petite équipe, sans SRE.

Quand un paiement réussit, le fournisseur de paiement envoie un **webhook**. La plateforme enregistre l'achat, ouvre l'accès au cours, puis envoie au client un **courriel qui contient son lien d'accès au cours**. Ce courriel passe par un fournisseur de courriel transactionnel (le « tiers »).

## 2. Ce que coûte une perte

L'accès au cours est ouvert dès que le paiement est commité, avant l'envoi du courriel. Le courriel n'ouvre donc pas l'accès : **c'est par lui que le client apprend que son paiement a réussi et où trouver son cours**. S'il se perd :

- l'accès est ouvert, mais le client n'en sait rien : il n'a ni confirmation ni lien vers son cours ;
- il le retrouvera peut-être en se connectant ; sinon, il ouvre un billet de support, ou demande un remboursement, ou conteste le paiement auprès de sa banque ;
- l'équipe, sans SRE, ne s'en aperçoit souvent **que par la plainte du client**, puisque l'erreur a été absorbée « sans trace ».

C'est ce qui fonde l'invariant non négociable (`INVARIANTS.md`) : aucun paiement commité ne perd son courriel sans trace.

## 3. Le récit : une journée de lancement

> *Lundi, 9 h. Un nouveau cours populaire ouvre ses inscriptions, avec une promotion de lancement. Les paiements arrivent **en pic**, bien au-dessus du débit habituel. Le fournisseur de courriel répond **plus lentement** que d'habitude, puis commence à **limiter le débit** (réponses 429, « trop de requêtes »).*
>
> *Questions : combien de clients ont payé sans recevoir leur confirmation ni le lien de leur cours ? Combien l'ont reçu deux fois ? Combien de temps a duré le retard ? Et qu'a coûté chaque mécanisme sur le VPS ?*

Ce récit n'est **pas** fait pour favoriser D. Il crée les conditions où D **pourrait** faire mieux que B (un tiers lent, où le parallélisme compte), et celles où il pourrait faire **pire** (un tiers qui limite le débit, où le parallélisme multiplie les refus). Les deux résultats sont acceptables : le POC réussit s'il tranche (`HYPOTHESES_ASSUMPTIONS.md`, section 1).

## 4. Ce que le récit change dans le POC

| Élément du récit | Traduction dans le POC | Hypothèses concernées |
|---|---|---|
| Le courriel confirme le paiement et donne le lien du cours | Récit seulement : il justifie le coût d'une perte | H1 |
| Un fournisseur de courriel réel n'est jamais instantané | **Tiers réaliste comme base de toutes les expériences** : latence par appel, à calibrer (D27) | H4, H5, H6 |
| Le fournisseur limite le débit | Le mock répond **429** au-delà d'un débit, à calibrer (D27) | H6, H9 |
| Les paiements arrivent en pic | Charge en **rampe** (k6 `ramping-arrival-rate`) au lieu d'un débit constant | H6, H9 |
| Tout arrive en même temps | **E08 « journée de lancement »** : expérience composite (D26) | H9 |

Les expériences E01 à E07 restent des **pannes isolées** (supposition A8). Le récit leur sert de fil conducteur ; seule E08 combine les conditions.

## 5. Le tiers réaliste : sources et forme (D28 à D30)

**Sources de la latence.** Knock publie la latence qu'il mesure sur son propre trafic vers les fournisseurs : le temps jusqu'à l'**acceptation** de la requête, comme le `202` du mock. Valeurs consultées le 2026-11-29 :

| Fournisseur | p50 | p99 |
|---|---|---|
| SendGrid | 15 ms | 101 ms |
| Postmark | 59 ms | 241 ms |
| Mailgun | 121 ms | 228 ms |
| Amazon SES | 170 ms | ≈ 450 ms |

Sources : <https://knock.app/email-api-benchmarks>, <https://knock.app/email-api-benchmarks/postmark>, <https://knock.app/email-api-benchmarks/aws-ses>. Limites : les chiffres varient d'une fenêtre à l'autre, et Knock appelle ces API depuis un cloud proche ; un VPS ajouterait le temps réseau. Une source secondaire, non neutre (SendX), signale des pics au-delà de 1 200 ms les mauvais jours.

**Ce qu'on en retient.** Aucun fournisseur de référence : les sources bornent la plage plausible (quelques dizaines à quelques centaines de ms, longue traîne).

**Forme choisie :**
- une latence log-normale avec graine, en facteur à 2 niveaux, « rapide » et « lent » (D28) ;
- une limite de débit par seau à jetons, le 429 étant traité comme tout échec (D29) ;
- des 503 isolés et le cas « accepté mais réponse perdue », disponibles mais à 0 par défaut (D30).

**Reste à calibrer ou à décider :**
- les valeurs de latence des deux niveaux ;
- le débit et la rafale du seau ;
- les expériences où les échecs aléatoires sont activés ;
- la forme du pic et le contenu exact d'E08.

## 6. Pistes mises de côté

- **Redéploiement en pleine charge** (E03 et E04 vus comme le quotidien d'un développeur seul) : non retenu dans le récit, E03 et E04 restent des pannes isolées.
- **Mesure de la détectabilité d'une perte** (outbox visible, ligne de log, ou rien) : non retenue pour l'instant.
- **Courriel fantôme** (le courriel part, le paiement est annulé après coup) : voir `HYPOTHESES_ASSUMPTIONS.md`, section 6.
- **Doublons coûteux** (second effet de bord non idempotent) et **webhooks rejoués** par le fournisseur de paiement : cités comme extensions.
