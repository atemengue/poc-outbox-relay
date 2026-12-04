#!/usr/bin/env bash
# Recalibrage, PHASE 2 : E01 à E07 avec le tiers réaliste (docs/CALIBRAGE.md).
#
# Paramètres (décisions D41 à D51) :
#   niveaux de latence (D28)   lent : p50 170 / p99 450 ms, seau 24/s
#                              rapide : p50 15 / p99 100 ms, seau 224/s (D43)
#   E01 (D41)                  2,5 req/s (lent), 16 req/s (rapide), 2 niveaux
#   E02 à E06 (D44)            tiers lent, au débit nominal d'E01 (2,5 req/s),
#                              sauf E04 à 24 req/s (D52)
#   E07 (D42)                  24 et 60 req/s (lent), 224 et 560 req/s (rapide)
#   B×10 (D46)                 dans E01, E02 et E07
#   E06 (D45)                  rétention normale et BULL_KEEP_JOBS=0, idempotence on/off
#   E06 réponse perdue (D54)   MOCK_ACCEPT_LOST_P=0.05, sans crash, idempotence on/off
#   E04 attente (D53)          SETTLE_TIMEOUT_S=600 (traîne de backoff après les 429)
#   répétitions (D33, D50)     3 pour E01, E02 et E07 à 50 % ; 1 ailleurs et à 125 %
#   charge et pannes (D48)     60 s, panne à 20 s, 10 s (E02, E05), 5 s (E04),
#                              redémarrage après 3 s (E03, E06)
#   attente (D49)              SETTLE_TIMEOUT_S=180, au-delà « non livrés à la fin »
#   échecs aléatoires (D47)    aucun
#   E07 attente (D59)          SETTLE_TIMEOUT_S=600 (retard du pic, traîne de 429)
#   graine du mock (D56)       MOCK_SEED = n° de répétition (variance réelle)
#
# Usage : SESSION=1|2|3 ./infra/phase2.sh     (D51)
#   1 : E01 et E02     2 : E03 à E06     3 : E07
#   2b : rejeu d'E04 (banc corrigé, I33) et E06 « réponse perdue » (6 runs)
#   DRY_RUN=1 affiche la liste des runs sans rien lancer.
# Produit : results/phase2_s<N>_<date>/runs.txt et report.md
#
# ATTENTION : chaque run vide les tables et Redis.

set -uo pipefail
# Empêche la veille du Mac pendant toute la session (D73) : une veille suspend
# la VM Docker et fausse les runs. Le script se relance sous caffeinate.
if [[ -z ${CAFFEINATED:-} ]] && command -v caffeinate > /dev/null; then
  export CAFFEINATED=1; exec caffeinate -dimsu "$0" "$@"
fi

cd "$(dirname "$0")/.."

SESSION=${SESSION:?SESSION=1, 2, 2b ou 3}
COMMON="DURATION=60s SETTLE_TIMEOUT_S=180 MOCK_FAIL_503_P=0 MOCK_ACCEPT_LOST_P=0"
LENT="MOCK_LATENCY_P50_MS=170 MOCK_LATENCY_P99_MS=450 MOCK_RATE_LIMIT_PER_S=24"
RAPIDE="MOCK_LATENCY_P50_MS=15 MOCK_LATENCY_P99_MS=100 MOCK_RATE_LIMIT_PER_S=224"
NOMINAL_LENT=2.5
NOMINAL_RAPIDE=16

# Une config = DELIVERY_MODE et, pour B×10, OUTBOX_WORKERS.
cfg() {
  case $1 in
    A) echo "DELIVERY_MODE=fire_and_forget" ;;
    B) echo "DELIVERY_MODE=outbox OUTBOX_WORKERS=1" ;;
    Bx10) echo "DELIVERY_MODE=outbox OUTBOX_WORKERS=10" ;;
    C) echo "DELIVERY_MODE=bullmq" ;;
    D) echo "DELIVERY_MODE=outbox_relay_bullmq" ;;
  esac
}

# Une ligne = « répétition|variables » pour infra/run.sh.
RUNS=()
add() { RUNS+=("$1|$2"); }

# E04 (D52, D53) : 24 req/s, Redis tué 5 s, sans persistance puis avec AOF.
add_e04() {
  for c in C D; do
    add 1 "EXPERIMENT=E04 $(cfg $c) RATE=24 $LENT FAULT_AT_S=20 DOWN_S=5 REDIS_FAULT=kill SETTLE_TIMEOUT_S=600"
    add 1 "EXPERIMENT=E04 $(cfg $c) RATE=24 $LENT FAULT_AT_S=20 DOWN_S=5 REDIS_FAULT=kill SETTLE_TIMEOUT_S=600 REDIS_ARGS=--appendonly_yes"
  done
}
# E06 « réponse perdue » (D54) : le tiers envoie mais la réponse se perd.
add_e06_lost() {
  for idem in on off; do
    add 1 "EXPERIMENT=E06 $(cfg D) RATE=$NOMINAL_LENT $LENT E06_FAULT=lost MOCK_ACCEPT_LOST_P=0.05 IDEMPOTENCY=$idem"
  done
}

case $SESSION in
  1)
    for rep in 1 2 3; do
      for c in A B Bx10 C D; do
        add "$rep" "EXPERIMENT=E01 $(cfg $c) RATE=$NOMINAL_LENT $LENT"
        add "$rep" "EXPERIMENT=E01 $(cfg $c) RATE=$NOMINAL_RAPIDE $RAPIDE"
      done
      for c in A B Bx10 C D; do
        add "$rep" "EXPERIMENT=E02 $(cfg $c) RATE=$NOMINAL_LENT $LENT FAULT_AT_S=20 DOWN_S=10"
      done
    done ;;
  2)
    for c in A B C D; do
      add 1 "EXPERIMENT=E03 $(cfg $c) RATE=$NOMINAL_LENT $LENT FAULT_AT_S=20 RESTART_AFTER_S=3"
    done
    add_e04
    add 1 "EXPERIMENT=E05 $(cfg D) RATE=$NOMINAL_LENT $LENT FAULT_AT_S=20 DOWN_S=10"
    for keep in 1000 0; do
      for idem in on off; do
        add 1 "EXPERIMENT=E06 $(cfg D) RATE=$NOMINAL_LENT $LENT FAULT_AT_S=20 RESTART_AFTER_S=3 BULL_KEEP_JOBS=$keep IDEMPOTENCY=$idem"
      done
    done
    add_e06_lost ;;
  2b)
    add_e04
    add_e06_lost ;;
  3)
    for rep in 1 2 3; do
      for c in B Bx10 C D; do
        add "$rep" "EXPERIMENT=E07 $(cfg $c) RATE=24 $LENT SETTLE_TIMEOUT_S=600"
        add "$rep" "EXPERIMENT=E07 $(cfg $c) RATE=224 $RAPIDE SETTLE_TIMEOUT_S=600"
      done
    done
    for c in B Bx10 C D; do
      add 1 "EXPERIMENT=E07 $(cfg $c) RATE=60 $LENT SETTLE_TIMEOUT_S=600"
      add 1 "EXPERIMENT=E07 $(cfg $c) RATE=560 $RAPIDE SETTLE_TIMEOUT_S=600"
    done ;;
  *) echo "SESSION=1, 2, 2b ou 3" >&2; exit 2 ;;
esac

if [[ ${DRY_RUN:-0} == 1 ]]; then
  printf '%s\n' "${RUNS[@]}"; echo "${#RUNS[@]} runs"; exit 0
fi

CAMPAIGN="results/phase2_s${SESSION}_$(date +%Y%m%d-%H%M%S)"
mkdir -p "$CAMPAIGN"
: > "$CAMPAIGN/runs.txt"
echo "Phase 2, session $SESSION : ${#RUNS[@]} runs → $CAMPAIGN"

i=0
for entry in "${RUNS[@]}"; do
  i=$((i + 1))
  rep=${entry%%|*}; spec=${entry#*|}
  # « --appendonly_yes » : écrit sans espace dans la liste, remis en forme ici.
  redis_args=""
  if [[ $spec == *"REDIS_ARGS="* ]]; then
    redis_args=${spec##*REDIS_ARGS=}; redis_args=${redis_args//--appendonly_yes/--appendonly yes}
    spec=${spec%% REDIS_ARGS=*}
  fi
  echo "[$i/${#RUNS[@]}] r$rep $spec${redis_args:+ REDIS_ARGS=$redis_args}"
  log="$CAMPAIGN/run_$i.log"
  # shellcheck disable=SC2086
  if [[ -n $redis_args ]]; then
    env $COMMON MOCK_SEED="$rep" $spec REDIS_ARGS="$redis_args" ./infra/run.sh "$rep" > "$log" 2>&1
  else
    env $COMMON MOCK_SEED="$rep" $spec ./infra/run.sh "$rep" > "$log" 2>&1
  fi
  dir=$(grep -o 'results/[^ ]*' "$log" | tail -1)
  if [[ -n $dir && -f $dir/reconcile.json ]]; then
    echo "$dir" >> "$CAMPAIGN/runs.txt"
    sed -n 's/^  Créés/   Créés/p; s/^  INVALIDE/   INVALIDE/p' "$log"
  else
    echo "   ÉCHEC du run (voir $log)"
  fi
done

node infra/campaign-report.mjs "$CAMPAIGN/runs.txt" > "$CAMPAIGN/report.md"
echo "Rapport : $CAMPAIGN/report.md"
