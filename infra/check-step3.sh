#!/usr/bin/env bash
# Preuve de l'étape 3 : le banc DÉTECTE les pertes de la config A.
#
# Lance le mock-mail et l'API (DELIVERY_MODE=fire_and_forget), puis envoie
# des paiements en trois phases : tiers disponible, tiers en panne, tiers
# rétabli. Attendu : chaque paiement envoyé pendant la panne est perdu, et la
# réconciliation le voit.
#
# Processus dans des conteneurs (docker-compose.yml), PostgreSQL et Redis lancés.
# ATTENTION : vide les tables (TRUNCATE) et le journal du mock, comme la
# remise à zéro entre deux runs.
#
# Usage : ./infra/check-step3.sh [N]   (N paiements par phase, défaut 10)
# Ce N est un paramètre de test du banc, pas un volume d'expérience.

set -euo pipefail
cd "$(dirname "$0")/.."
source infra/lib.sh

N=${1:-10}
export DELIVERY_MODE=fire_and_forget

echo "Préparation"
start mock-mail
start api
wait_http "$MAIL_URL/admin/receptions"
wait_http "localhost:$PORT/"
reset_all
echo "  mock-mail et API démarrés, base et journal vidés"

echo "Envoi"
phase "1. tiers disponible" "$N"
chaos 3600
phase "2. tiers en panne  " "$N"
chaos 0
phase "3. tiers rétabli   " "$N"

echo "Réconciliation"
report_text

echo "Vérifications"
check_report "$(report_json)" "$N" '[
  ["paiements créés = 3N",                    r.created,            3 * n],
  ["livrés = 2N (phases 1 et 3)",             r.delivered,          2 * n],
  ["perdus = N (phase 2) : pertes détectées", r.lost,               n],
  ["perdus = refus 503 du mock",              r.lost,               r.mockRejected],
  ["aucun doublon (A ne retente pas)",        r.duplicatedPayments, 0],
  ["aucune réception inconnue",               r.unknownReceptions,  0],
]'
finish
