#!/usr/bin/env bash
# Preuve de l'étape 5 : la config C (commit, puis queue.add BullMQ).
#
# Scénario 1 : panne du tiers puis rattrapage.
#   Attendu : 0 perte, les retries BullMQ rattrapent la panne.
# Scénario 2 : Redis arrêté pendant les webhooks (faiblesse VOULUE de C).
#   Attendu : l'API répond 200 (paiement commité) mais queue.add() échoue
#   tout de suite : chaque paiement de la coupure est perdu. Après le retour
#   de Redis, les nouveaux paiements sont de nouveau livrés.
# Scénario 3 : panne plus longue que les tentatives.
#   Attendu : jobs failed après RETRY_MAX_ATTEMPTS tentatives = perdus.
#
# Délais de retry raccourcis : paramètres de test, pas valeurs d'expérience.
# Processus dans des conteneurs (docker-compose.yml), PostgreSQL et Redis lancés.
# ATTENTION : vide les tables, le journal du mock et Redis (FLUSHALL), et
# arrête puis redémarre le conteneur Redis.
# Usage : ./infra/check-step5.sh [N]   (défaut 10)

set -euo pipefail
cd "$(dirname "$0")/.."
source infra/lib.sh

N=${1:-10}
export DELIVERY_MODE=bullmq

start_all() { # start_all <RETRY_MAX_ATTEMPTS> <RETRY_BACKOFF_BASE_MS>
  start mock-mail
  start api RETRY_MAX_ATTEMPTS="$1" RETRY_BACKOFF_BASE_MS="$2"
  start bull-worker RETRY_MAX_ATTEMPTS="$1" RETRY_BACKOFF_BASE_MS="$2"
  wait_http "$MAIL_URL/admin/receptions"
  wait_http "localhost:$PORT/"
  reset_all
}

echo "Scénario 1 : panne du tiers puis rattrapage (backoff 200 ms × 2^n, 10 tentatives)"
start_all 10 200
phase "1. tiers disponible" "$N"
chaos 3600
phase "2. tiers en panne  " "$N"
sleep 2
chaos 0
phase "3. tiers rétabli   " "$N"
wait_queue_drained 60
report_text
check_report "$(report_json)" "$N" '[
  ["paiements créés = 3N",                       r.created,            3 * n],
  ["livrés = 3N : aucune perte malgré la panne", r.delivered,          3 * n],
  ["des envois ont été refusés puis retentés",   r.mockRejected > 0,   true],
  ["aucun doublon",                              r.duplicatedPayments, 0],
]'
stop_all

echo
echo "Scénario 2 : Redis arrêté pendant les webhooks"
start_all 10 200
phase "1. Redis disponible" "$N"
docker compose stop redis > /dev/null 2>&1
SECONDS_BEFORE=$SECONDS
phase "2. Redis arrêté    " "$N"
echo "     (durée de la phase 2 : $((SECONDS - SECONDS_BEFORE)) s : échec immédiat, pas d'attente)"
docker compose start redis > /dev/null 2>&1
docker compose exec -T redis sh -c 'until redis-cli ping | grep -q PONG; do sleep 0.2; done'
sleep 3   # laisser l'API et le worker se reconnecter
phase "3. Redis revenu    " "$N"
wait_queue_drained 60
report_text
check_report "$(report_json)" "$N" '[
  ["paiements créés = 3N (le commit a lieu même sans Redis)", r.created,   3 * n],
  ["perdus = N : la coupure de Redis perd les courriels",     r.lost,      n],
  ["livrés = 2N (phases 1 et 3)",                             r.delivered, 2 * n],
]'
echo "  Extrait du log de l'API pendant la coupure :"
logs api | grep -m 2 'queue.add échoué' | sed 's/^/    /' || true
stop_all

echo
echo "Scénario 3 : panne plus longue que les tentatives (backoff 100 ms × 2^n, 3 tentatives)"
start_all 3 100
chaos 3600
phase "tiers en panne" "$N"
wait_queue_drained 30
report_text
check_report "$(report_json)" "$N" '[
  ["perdus = N (job failed = perdu)",        r.lost,         n],
  ["3 tentatives par job = 3N refus 503",     r.mockRejected, 3 * n],
]'
chaos 0
finish
