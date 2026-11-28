#!/usr/bin/env bash
# Preuve de l'étape 6 : la config D (outbox + relay + BullMQ).
#
# 1. Panne du tiers puis rattrapage          → 0 perte (comme B et C).
# 2. Redis arrêté pendant les webhooks       → 0 perte (là où C perdait) :
#    les lignes restent `pending` et le relay les publie au retour de Redis.
# 3. Crash du relay après queue.add(), avant le marquage `published` (E06)
#                                            → 0 perte, 0 doublon.
# 4. Doublon de livraison, IDEMPOTENCY=off puis on :
#    une ligne déjà envoyée repasse `pending` alors que son job a quitté
#    Redis (BULL_KEEP_JOBS=0). C'est la condition du doublon en E06.
#                                            → off : N doublons ; on : 0.
# 5. Panne plus longue que les tentatives    → outbox `failed`, perdus.
#
# Délais raccourcis : paramètres de test, pas valeurs d'expérience.
# Processus dans des conteneurs (docker-compose.yml), PostgreSQL et Redis lancés.
# ATTENTION : vide les tables, le journal du mock et Redis, et arrête puis
# redémarre le conteneur Redis.
# Usage : ./infra/check-step6.sh [N]   (défaut 10)

set -euo pipefail
cd "$(dirname "$0")/.."
source infra/lib.sh

N=${1:-10}
export DELIVERY_MODE=outbox_relay_bullmq
export RETRY_MAX_ATTEMPTS=10 RETRY_BACKOFF_BASE_MS=200

start_base() { # mock + API + worker, base vidée
  start mock-mail
  start api
  start bull-worker "$@"
  wait_http "$MAIL_URL/admin/receptions"
  wait_http "localhost:$PORT/"
  reset_all
}

echo "1. Panne du tiers puis rattrapage"
start_base
start relay
phase "tiers disponible" "$N"
chaos 3600
phase "tiers en panne  " "$N"
sleep 2
chaos 0
phase "tiers rétabli   " "$N"
wait_outbox_settled 60
report_text
check_report "$(report_json)" "$N" '[
  ["livrés = 3N, aucune perte",                r.delivered,          3 * n],
  ["des envois refusés ont été retentés",      r.mockRejected > 0,   true],
  ["aucun doublon",                            r.duplicatedPayments, 0],
  ["outbox : 3N lignes sent",                  r.outbox.sent,        3 * n],
]'
stop_all

echo
echo "2. Redis arrêté pendant les webhooks (C perdait ces paiements)"
start_base
start relay
phase "Redis disponible" "$N"
docker compose stop redis > /dev/null 2>&1
phase "Redis arrêté    " "$N"
echo "     outbox pendant la coupure : $(outbox_count pending) ligne(s) pending, en attente du relay"
docker compose start redis > /dev/null 2>&1
docker compose exec -T redis sh -c 'until redis-cli ping | grep -q PONG; do sleep 0.2; done'
phase "Redis revenu    " "$N"
wait_outbox_settled 60
report_text
check_report "$(report_json)" "$N" '[
  ["paiements créés = 3N",                     r.created,            3 * n],
  ["livrés = 3N : la coupure de Redis ne perd rien", r.delivered,    3 * n],
  ["perdus = 0",                               r.lost,               0],
  ["aucun doublon",                            r.duplicatedPayments, 0],
]'
stop_all

echo
echo "3. Crash du relay entre queue.add() et le marquage published (E06)"
start_base
start relay FAULT_RELAY_CRASH_AFTER_ADD=1
phase "paiements" "$N"
sleep 2
logs relay | grep 'FAULT' | sed 's/^/     /' || true
echo "     après le crash : $(outbox_count pending) pending, $(outbox_count sent) sent (le worker a pu marquer sent après le ROLLBACK)"
start relay
wait_outbox_settled 60
report_text
check_report "$(report_json)" "$N" '[
  ["livrés = N, aucune perte",                 r.delivered,          n],
  ["aucun doublon (jobId + marquage par le worker)", r.duplicatedPayments, 0],
]'
stop_all

for IDEM in off on; do
  echo
  echo "4. Doublon de livraison, IDEMPOTENCY=$IDEM, BULL_KEEP_JOBS=0"
  start_base IDEMPOTENCY=$IDEM BULL_KEEP_JOBS=0
  start relay BULL_KEEP_JOBS=0
  phase "paiements" "$N"
  wait_outbox_settled 60
  psql_exec "UPDATE outbox SET status = 'pending' WHERE status = 'sent'"
  echo "     $N lignes sent remises en pending, leurs jobs ont déjà quitté Redis"
  wait_outbox_settled 60
  report_text
  if [[ $IDEM == off ]]; then
    check_report "$(report_json)" "$N" '[
      ["sans idempotence : N paiements reçus deux fois", r.duplicatedPayments, n],
    ]'
  else
    check_report "$(report_json)" "$N" '[
      ["avec idempotence : aucun doublon",       r.duplicatedPayments, 0],
      ["livrés = N",                             r.delivered,          n],
    ]'
    echo "     $(logs bull-worker | grep -c 'envoi sauté') envoi(s) sauté(s) par le worker (processed_messages)"
  fi
  stop_all
done

echo
echo "5. Panne plus longue que les tentatives (3 tentatives, backoff 100 ms × 2^n)"
export RETRY_MAX_ATTEMPTS=3 RETRY_BACKOFF_BASE_MS=100
start_base
start relay
chaos 3600
phase "tiers en panne" "$N"
wait_outbox_settled 30
report_text
check_report "$(report_json)" "$N" '[
  ["outbox : N lignes failed",                 r.outbox.failed, n],
  ["perdus = N (failed = perdu)",              r.lost,          n],
  ["3 tentatives par message = 3N refus 503",   r.mockRejected,  3 * n],
]'
chaos 0
finish
