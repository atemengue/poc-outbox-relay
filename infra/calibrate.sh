#!/usr/bin/env bash
# Campagne de CALIBRAGE : une série de runs courts pour voir les ordres de
# grandeur avant de fixer les seuils et les paramètres des runs officiels.
# Les paramètres ci-dessous sont exploratoires ; ces runs ne comptent pas
# comme résultats.
#
# Usage : ./infra/calibrate.sh
# Produit : results/calibration_<date>/runs.txt (liste des dossiers de run)
#           results/calibration_<date>/report.md (tableau comparatif)
#
# ATTENTION : chaque run vide les tables et Redis.

set -uo pipefail
cd "$(dirname "$0")/.."

CAMPAIGN="results/calibration_$(date +%Y%m%d-%H%M%S)"
mkdir -p "$CAMPAIGN"
: > "$CAMPAIGN/runs.txt"

COMMON="DURATION=30s SETTLE_TIMEOUT_S=180"

# Une ligne = un run : variables d'environnement passées à infra/run.sh.
RUNS=()
for rate in 10 50 100; do
  for mode in fire_and_forget outbox bullmq outbox_relay_bullmq; do
    RUNS+=("EXPERIMENT=E01 DELIVERY_MODE=$mode RATE=$rate")
  done
done
for mode in fire_and_forget outbox bullmq outbox_relay_bullmq; do
  RUNS+=("EXPERIMENT=E02 DELIVERY_MODE=$mode RATE=20 FAULT_AT_S=10 DOWN_S=10")
done
for mode in fire_and_forget outbox bullmq outbox_relay_bullmq; do
  RUNS+=("EXPERIMENT=E03 DELIVERY_MODE=$mode RATE=20 FAULT_AT_S=10 RESTART_AFTER_S=3")
done
for mode in bullmq outbox_relay_bullmq; do
  RUNS+=("EXPERIMENT=E04 DELIVERY_MODE=$mode RATE=50 FAULT_AT_S=10 DOWN_S=5 REDIS_FAULT=kill")
  RUNS+=("EXPERIMENT=E04 DELIVERY_MODE=$mode RATE=50 FAULT_AT_S=10 DOWN_S=5 REDIS_FAULT=kill REDIS_ARGS=--appendonly_yes")
done
RUNS+=("EXPERIMENT=E05 DELIVERY_MODE=outbox_relay_bullmq RATE=20 FAULT_AT_S=10 DOWN_S=10")
RUNS+=("EXPERIMENT=E06 DELIVERY_MODE=outbox_relay_bullmq RATE=20 FAULT_AT_S=10 RESTART_AFTER_S=3 IDEMPOTENCY=on")
RUNS+=("EXPERIMENT=E06 DELIVERY_MODE=outbox_relay_bullmq RATE=20 FAULT_AT_S=10 RESTART_AFTER_S=3 IDEMPOTENCY=off")
for rate in 200 400; do
  for mode in outbox bullmq outbox_relay_bullmq; do
    RUNS+=("EXPERIMENT=E07 DELIVERY_MODE=$mode RATE=$rate")
  done
done

echo "Campagne de calibrage : ${#RUNS[@]} runs → $CAMPAIGN"
i=0
for spec in "${RUNS[@]}"; do
  i=$((i + 1))
  # « --appendonly_yes » : écrit sans espace dans la liste, remis en forme ici.
  spec=${spec//--appendonly_yes/--appendonly yes}
  echo "[$i/${#RUNS[@]}] $spec"
  log="$CAMPAIGN/run_$i.log"
  # shellcheck disable=SC2086
  if [[ $spec == *"REDIS_ARGS="* ]]; then
    env $COMMON ${spec%% REDIS_ARGS=*} REDIS_ARGS="${spec##*REDIS_ARGS=}" ./infra/run.sh 1 > "$log" 2>&1
  else
    env $COMMON $spec ./infra/run.sh 1 > "$log" 2>&1
  fi
  dir=$(grep -o 'results/[^ ]*' "$log" | tail -1)
  if [[ -n $dir && -f $dir/reconcile.json ]]; then
    echo "$dir" >> "$CAMPAIGN/runs.txt"
    sed -n 's/^  Créés/   Créés/p' "$log"
  else
    echo "   ÉCHEC du run (voir $log)"
  fi
done

node infra/campaign-report.mjs "$CAMPAIGN/runs.txt" > "$CAMPAIGN/report.md"
echo "Rapport : $CAMPAIGN/report.md"
