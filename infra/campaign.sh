#!/usr/bin/env bash
# Campagne OFFICIELLE (protocole figé : docs/POC_CANVAS.md, D76).
#
# 132 runs, 3 répétitions par combinaison (D57, D75), graine du mock =
# numéro de répétition (D56), en 4 sessions :
#   1 : E01 et E02                       45 runs, environ 1 h 15
#   2 : E03, E04, E05, E06               39 runs, environ 1 h 30
#   3 : E07 à 50 % (24 et 224 req/s)     24 runs, environ 1 h 05
#   4 : E07 à 125 % (60 et 560 req/s)    24 runs, environ 2 h 15
# Dans une session, les runs sont groupés par répétition (r1, puis r2, puis
# r3) : une dérive de la machine touche toutes les configs à peu près pareil.
#
# Garde-fous :
#   - refuse de démarrer si le dépôt a des modifications suivies non
#     commitées, ou si docs/POC_CANVAS.md n'est pas commité (protocole figé) ;
#   - un run INVALIDE (D73) est refait, deux fois au plus ; seuls les runs
#     valides vont dans runs.txt, les autres dans invalid.txt ;
#   - se relance sous caffeinate (D73) ; lancer sur secteur, capot ouvert.
#
# Usage : SESSION=1|2|3|4 ./infra/campaign.sh      DRY_RUN=1 : liste des runs
# Produit : results/official_s<N>_<date>/runs.txt, invalid.txt, campaign.json
#
# ATTENTION : chaque run vide les tables et Redis.

set -uo pipefail
if [[ -z ${CAFFEINATED:-} && ${DRY_RUN:-0} != 1 ]] && command -v caffeinate > /dev/null; then
  export CAFFEINATED=1; exec caffeinate -dimsu "$0" "$@"
fi
cd "$(dirname "$0")/.."

SESSION=${SESSION:?SESSION=1, 2, 3 ou 4}
COMMON="DURATION=60s SETTLE_TIMEOUT_S=180 MOCK_FAIL_503_P=0 MOCK_ACCEPT_LOST_P=0 KEEP_OBSERVABILITY=0"
LENT="MOCK_LATENCY_P50_MS=170 MOCK_LATENCY_P99_MS=450 MOCK_RATE_LIMIT_PER_S=24"
RAPIDE="MOCK_LATENCY_P50_MS=15 MOCK_LATENCY_P99_MS=100 MOCK_RATE_LIMIT_PER_S=224"
MAX_TRIES=3

cfg() {
  case $1 in
    A) echo "DELIVERY_MODE=fire_and_forget" ;;
    B) echo "DELIVERY_MODE=outbox OUTBOX_WORKERS=1" ;;
    Bx10) echo "DELIVERY_MODE=outbox OUTBOX_WORKERS=10" ;;
    C) echo "DELIVERY_MODE=bullmq" ;;
    D) echo "DELIVERY_MODE=outbox_relay_bullmq" ;;
  esac
}

RUNS=()
add() { RUNS+=("$1|$2"); }

for rep in 1 2 3; do
  case $SESSION in
    1)
      for c in A B Bx10 C D; do
        add "$rep" "EXPERIMENT=E01 $(cfg $c) RATE=2.5 $LENT"
        add "$rep" "EXPERIMENT=E01 $(cfg $c) RATE=16 $RAPIDE"
      done
      for c in A B Bx10 C D; do
        add "$rep" "EXPERIMENT=E02 $(cfg $c) RATE=2.5 $LENT FAULT_AT_S=20 DOWN_S=10"
      done ;;
    2)
      for c in A B C D; do
        add "$rep" "EXPERIMENT=E03 $(cfg $c) RATE=2.5 $LENT FAULT_AT_S=20 RESTART_AFTER_S=3"
      done
      for c in C D; do
        add "$rep" "EXPERIMENT=E04 $(cfg $c) RATE=24 $LENT FAULT_AT_S=20 DOWN_S=5 REDIS_FAULT=kill SETTLE_TIMEOUT_S=600"
        add "$rep" "EXPERIMENT=E04 $(cfg $c) RATE=24 $LENT FAULT_AT_S=20 DOWN_S=5 REDIS_FAULT=kill SETTLE_TIMEOUT_S=600 REDIS_ARGS=--appendonly_yes"
      done
      add "$rep" "EXPERIMENT=E05 $(cfg D) RATE=2.5 $LENT FAULT_AT_S=20 DOWN_S=10"
      for idem in on off; do
        add "$rep" "EXPERIMENT=E06 $(cfg D) RATE=2.5 $LENT E06_FAULT=crash FAULT_AT_S=20 RESTART_AFTER_S=3 BULL_KEEP_JOBS=1000 IDEMPOTENCY=$idem"
        add "$rep" "EXPERIMENT=E06 $(cfg D) RATE=2.5 $LENT E06_FAULT=lost MOCK_ACCEPT_LOST_P=0.05 IDEMPOTENCY=$idem"
      done ;;
    3)
      for c in B Bx10 C D; do
        add "$rep" "EXPERIMENT=E07 $(cfg $c) RATE=24 $LENT SETTLE_TIMEOUT_S=600"
        add "$rep" "EXPERIMENT=E07 $(cfg $c) RATE=224 $RAPIDE SETTLE_TIMEOUT_S=600"
      done ;;
    4)
      for c in B Bx10 C D; do
        add "$rep" "EXPERIMENT=E07 $(cfg $c) RATE=60 $LENT SETTLE_TIMEOUT_S=600"
        add "$rep" "EXPERIMENT=E07 $(cfg $c) RATE=560 $RAPIDE SETTLE_TIMEOUT_S=600"
      done ;;
    *) echo "SESSION=1, 2, 3 ou 4" >&2; exit 2 ;;
  esac
done

if [[ ${DRY_RUN:-0} == 1 ]]; then
  printf '%s\n' "${RUNS[@]}"; echo "${#RUNS[@]} runs"; exit 0
fi

# Protocole figé et code propre (POC_CANVAS.md, § 7).
if ! git ls-files --error-unmatch docs/POC_CANVAS.md > /dev/null 2>&1; then
  echo "docs/POC_CANVAS.md n'est pas commité : le protocole n'est pas figé (D76)." >&2; exit 2
fi
if [[ -n "$(git status --porcelain --untracked-files=no)" ]]; then
  echo "Modifications locales non commitées : les runs officiels se font sur un commit propre." >&2
  git status --short --untracked-files=no >&2; exit 2
fi

CAMPAIGN="results/official_s${SESSION}_$(date +%Y%m%d-%H%M%S)"
mkdir -p "$CAMPAIGN"
: > "$CAMPAIGN/runs.txt"; : > "$CAMPAIGN/invalid.txt"
printf '{"session":%s,"commit":"%s","canvas_commit":"%s","started_at":"%s","runs":%s}\n' \
  "$SESSION" "$(git rev-parse HEAD)" "$(git log -1 --format=%H -- docs/POC_CANVAS.md)" \
  "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "${#RUNS[@]}" > "$CAMPAIGN/campaign.json"
echo "Campagne officielle, session $SESSION : ${#RUNS[@]} runs → $CAMPAIGN (commit $(git rev-parse --short HEAD))"

i=0
for entry in "${RUNS[@]}"; do
  i=$((i + 1))
  rep=${entry%%|*}; spec=${entry#*|}
  redis_args=""
  if [[ $spec == *"REDIS_ARGS="* ]]; then
    redis_args=${spec##*REDIS_ARGS=}; redis_args=${redis_args//--appendonly_yes/--appendonly yes}
    spec=${spec%% REDIS_ARGS=*}
  fi
  echo "[$i/${#RUNS[@]}] r$rep $spec${redis_args:+ REDIS_ARGS=$redis_args}"
  for try in $(seq 1 $MAX_TRIES); do
    log="$CAMPAIGN/run_${i}_try${try}.log"
    # shellcheck disable=SC2086
    if [[ -n $redis_args ]]; then
      env $COMMON MOCK_SEED="$rep" $spec REDIS_ARGS="$redis_args" ./infra/run.sh "$rep" > "$log" 2>&1
    else
      env $COMMON MOCK_SEED="$rep" $spec ./infra/run.sh "$rep" > "$log" 2>&1
    fi
    dir=$(grep -o 'results/[^ ]*' "$log" | tail -1)
    if [[ -z $dir || ! -f $dir/reconcile.json ]]; then
      echo "   ÉCHEC du run (voir $log)"; [[ -n $dir ]] && echo "$dir échec" >> "$CAMPAIGN/invalid.txt"; continue
    fi
    if grep -q '^  INVALIDE' "$log"; then
      echo "   $(sed -n 's/^  INVALIDE/INVALIDE/p' "$log") : run refait ($try/$MAX_TRIES)"
      echo "$dir invalide" >> "$CAMPAIGN/invalid.txt"; continue
    fi
    echo "$dir" >> "$CAMPAIGN/runs.txt"
    sed -n 's/^  Créés/   Créés/p' "$log"
    break
  done
done

node infra/campaign-report.mjs "$CAMPAIGN/runs.txt" > "$CAMPAIGN/report.md"
echo "Valides : $(wc -l < "$CAMPAIGN/runs.txt" | tr -d ' ') / ${#RUNS[@]} ; invalides ou en échec : $(wc -l < "$CAMPAIGN/invalid.txt" | tr -d ' ')"
echo "Rapport brut : $CAMPAIGN/report.md"
