#!/usr/bin/env bash
# Recalibrage, PHASE 1 : capacité (docs/CALIBRAGE.md, D34 à D37).
#
# Pour chaque niveau de latence du tiers et chaque configuration (B, C, D) :
#   1. paliers géométriques (×2) à partir de START_RATE, jusqu'au premier
#      palier NON TENU au sens de D40 (ratio, pente, résorption) ;
#   2. affinage : 3 paliers entre le dernier palier tenu L et 2L
#      (1,25 L, 1,5 L, 1,75 L), là où se trouve la capacité.
# La règle d'arrêt est le critère de capacité lui-même (I31) : un ancien
# seuil séparé (ratio < 0,9) laissait passer un palier non tenu et
# envoyait l'affinage au-dessus de la capacité.
#
# Sans panne, limite de débit du mock désactivée, sans échec aléatoire.
#
# Usage : ./infra/phase1-capacity.sh
# Variables (toutes facultatives) :
#   LEVELS="rapide lent"   MODES="outbox bullmq outbox_relay_bullmq"
#     (« outbox@10 » = B avec 10 workers, D38 et D39)
#   START_RATE=4  MAX_RATE=1024
#   STEP_DURATION=60s (D36)  SETTLE_TIMEOUT_S=120
#   RATES="5 6 7"  : paliers imposés (pas de montée ni d'affinage), pour
#                    rejouer ou répéter des paliers précis.
# Produit : results/phase1_<date>/steps.tsv et report.md
#
# ATTENTION : chaque palier vide les tables et Redis.

set -uo pipefail
# Empêche la veille du Mac pendant toute la session (D73) : une veille suspend
# la VM Docker et fausse les runs. Le script se relance sous caffeinate.
if [[ -z ${CAFFEINATED:-} ]] && command -v caffeinate > /dev/null; then
  export CAFFEINATED=1; exec caffeinate -dimsu "$0" "$@"
fi

cd "$(dirname "$0")/.."

LEVELS=${LEVELS:-"rapide lent"}
MODES=${MODES:-"outbox bullmq outbox_relay_bullmq"}
START_RATE=${START_RATE:-4}
MAX_RATE=${MAX_RATE:-1024}
STEP_DURATION=${STEP_DURATION:-60s}
SETTLE_TIMEOUT_S=${SETTLE_TIMEOUT_S:-120}
RATES=${RATES:-}

# Niveaux de latence (D28) : p50 et p99 en ms.
latency() {
  case $1 in
    rapide) echo "15 100" ;;
    lent) echo "170 450" ;;
    *) echo "niveau inconnu : $1" >&2; exit 2 ;;
  esac
}

CAMPAIGN="results/phase1_$(date +%Y%m%d-%H%M%S)"
mkdir -p "$CAMPAIGN"
: > "$CAMPAIGN/steps.tsv"
echo "Phase 1 → $CAMPAIGN  (niveaux : $LEVELS ; configs : $MODES)"

# step <niveau> <config> <débit> : lance un palier, affiche le verdict D40,
# renvoie « oui », « non » ou « échec ».
step() {
  local p50 p99 log dir ratio mode=${2%@*} workers=1
  [[ $2 == *@* ]] && workers=${2#*@}
  read -r p50 p99 <<< "$(latency "$1")"
  log="$CAMPAIGN/$1_$2_$3.log"
  EXPERIMENT=CAP DELIVERY_MODE=$mode OUTBOX_WORKERS=$workers RATE=$3 DURATION=$STEP_DURATION SETTLE_TIMEOUT_S=$SETTLE_TIMEOUT_S \
    MOCK_LATENCY_P50_MS=$p50 MOCK_LATENCY_P99_MS=$p99 \
    MOCK_RATE_LIMIT_PER_S=0 MOCK_FAIL_503_P=0 MOCK_ACCEPT_LOST_P=0 \
    ./infra/run.sh 1 > "$log" 2>&1
  dir=$(grep -o 'results/[^ ]*' "$log" | tail -1)
  if [[ -z $dir || ! -f $dir/reconcile.json ]]; then
    echo "   $1 $2 $3 req/s : ÉCHEC du run (voir $log)" >&2
    echo "échec"; return
  fi
  printf '%s\t%s\t%s\t%s\n' "$1" "$2" "$3" "$dir" >> "$CAMPAIGN/steps.tsv"
  read -r verdict ratio <<< "$(node infra/capacity-report.mjs --held "$dir")"
  echo "   $1 $2 $3 req/s : ratio $ratio, tenu (D40) : $verdict" >&2
  grep -q '^  INVALIDE' "$log" && echo "   $(sed -n 's/^  INVALIDE/INVALIDE/p' "$log")" >&2
  echo "$verdict"
}

for level in $LEVELS; do
  for mode in $MODES; do
    echo "── $level / $mode"
    if [[ -n $RATES ]]; then
      for rate in $RATES; do step "$level" "$mode" "$rate" > /dev/null; done
      continue
    fi
    rate=$START_RATE; last_ok=""; rupture=""
    while (( rate <= MAX_RATE )); do
      if [[ $(step "$level" "$mode" "$rate") != oui ]]; then rupture=$rate; break; fi
      last_ok=$rate; rate=$(( rate * 2 ))
    done
    if [[ -z $rupture ]]; then
      echo "   pas de rupture jusqu'à $MAX_RATE req/s"
    elif [[ -z $last_ok ]]; then
      echo "   premier palier ($START_RATE req/s) non tenu ou en échec : voir le log, ou baisser START_RATE"
    else
      for f in 1.25 1.5 1.75; do
        step "$level" "$mode" "$(awk -v l="$last_ok" -v f="$f" 'BEGIN { printf "%d", l * f + 0.5 }')" > /dev/null
      done
    fi
  done
done

node infra/capacity-report.mjs "$CAMPAIGN/steps.tsv" > "$CAMPAIGN/report.md"
echo "Rapport : $CAMPAIGN/report.md"
