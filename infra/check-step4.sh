#!/usr/bin/env bash
# Preuve de l'étape 4 : la config B (outbox + worker en polling).
#
# Scénario 1 : panne du tiers puis rattrapage, avec 2 workers en parallèle.
#   Attendu : 0 perte, 0 doublon, des refus 503 retentés.
#   (SKIP LOCKED évite surtout qu'un worker ATTENDE les lignes de l'autre ;
#   ce test ne mesure pas cette attente.)
# Scénario 2 : panne plus longue que les tentatives.
#   Attendu : les lignes passent `failed` après RETRY_MAX_ATTEMPTS échecs,
#   et la réconciliation les compte comme perdues.
#
# Les délais de retry sont raccourcis pour que le test dure quelques
# secondes : ce sont des paramètres de test, pas des valeurs d'expérience.
#
# ATTENTION : vide les tables et le journal du mock.
# Usage : ./infra/check-step4.sh [N]   (défaut 10)

set -euo pipefail
cd "$(dirname "$0")/.."
source infra/lib.sh

N=${1:-10}
export DELIVERY_MODE=outbox

echo "Scénario 1 : panne puis rattrapage (2 workers, backoff 200 ms × 2^n, 10 tentatives)"
start mock mock-mail
start api api
start worker1 outbox-worker RETRY_BACKOFF_BASE_MS=200 RETRY_MAX_ATTEMPTS=10
start worker2 outbox-worker RETRY_BACKOFF_BASE_MS=200 RETRY_MAX_ATTEMPTS=10
wait_http "$MAIL_URL/admin/receptions"
wait_http "localhost:$PORT/"
reset_all

phase "1. tiers disponible" "$N"
chaos 3600
phase "2. tiers en panne  " "$N"
sleep 2   # laisser les workers échouer et retenter pendant la panne
chaos 0
phase "3. tiers rétabli   " "$N"
wait_drained 60
report_text
check_report "$(report_json)" "$N" '[
  ["paiements créés = 3N",                    r.created,               3 * n],
  ["livrés = 3N : aucune perte malgré la panne", r.delivered,          3 * n],
  ["perdus = 0",                              r.lost,                  0],
  ["des envois ont été refusés puis retentés", r.mockRejected > 0,     true],
  ["aucun doublon avec 2 workers en parallèle", r.duplicatedPayments, 0],
  ["outbox : 3N lignes sent",                 r.outbox.sent,           3 * n],
]'
stop_all

echo
echo "Scénario 2 : panne plus longue que les tentatives (backoff 100 ms × 2^n, 3 tentatives)"
start mock mock-mail
start api api
start worker1 outbox-worker RETRY_BACKOFF_BASE_MS=100 RETRY_MAX_ATTEMPTS=3
wait_http "$MAIL_URL/admin/receptions"
wait_http "localhost:$PORT/"
reset_all

chaos 3600
phase "tiers en panne" "$N"
wait_drained 30
report_text
check_report "$(report_json)" "$N" '[
  ["outbox : N lignes failed",             r.outbox.failed, n],
  ["perdus = N (failed = perdu)",          r.lost,          n],
  ["3 tentatives par ligne = 3N refus 503", r.mockRejected, 3 * n],
]'
chaos 0
finish
