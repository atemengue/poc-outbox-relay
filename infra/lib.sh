#!/usr/bin/env bash
# Fonctions communes aux scripts de vérification (infra/check-step*.sh).
# À sourcer depuis la racine du projet : source infra/lib.sh

export $(grep -v '^#' .env | sed 's/ *#.*//' | xargs)

LOGS=$(mktemp -d)
PIDS=()

cleanup() {
  for pid in "${PIDS[@]}"; do kill -INT "$pid" 2>/dev/null || true; done
  # Arrêt propre attendu ; au-delà de 10 s, arrêt forcé (et signalé) pour
  # qu'un processus qui ne s'arrête pas ne bloque jamais le script.
  local deadline=$((SECONDS + 10)) alive
  while (( SECONDS < deadline )); do
    alive=0
    for pid in "${PIDS[@]}"; do kill -0 "$pid" 2>/dev/null && alive=1; done
    (( alive == 0 )) && break
    sleep 0.2
  done
  for pid in "${PIDS[@]}"; do
    if kill -0 "$pid" 2>/dev/null; then
      echo "  (processus $pid ne s'est pas arrêté : arrêt forcé)" >&2
      pkill -KILL -P "$pid" 2>/dev/null || true
      kill -KILL "$pid" 2>/dev/null || true
    fi
  done
  wait 2>/dev/null || true
}
trap cleanup EXIT

# start <nom> <ROLE> [VAR=valeur…] : lance un processus en arrière-plan.
# Les logs vont dans $LOGS/<nom>.log.
start() {
  local name=$1 role=$2; shift 2
  env "$@" ROLE="$role" npx tsx src/main.ts > "$LOGS/$name.log" 2>&1 &
  PIDS+=($!)
}

# stop_all : arrête proprement tous les processus lancés par start.
stop_all() {
  cleanup
  PIDS=()
}

wait_http() { # attend qu'une URL réponde (n'importe quel code HTTP)
  for _ in $(seq 1 50); do
    curl -s -o /dev/null "$1" && return 0
    sleep 0.2
  done
  echo "Pas de réponse sur $1 (logs : $LOGS)" >&2
  exit 1
}

reset_all() { # remise à zéro entre deux runs (tables, journal du mock, Redis)
  docker compose exec -T postgres psql -U poc -d poc -qc 'TRUNCATE payments, outbox, processed_messages'
  curl -s -o /dev/null -X POST "$MAIL_URL/admin/reset"
  docker compose exec -T redis redis-cli FLUSHALL > /dev/null
}

# Jobs BullMQ encore à traiter dans la file `mail` (attente, en cours, différés).
queue_pending() {
  docker compose exec -T redis redis-cli EVAL "
    return redis.call('LLEN', 'bull:mail:wait') + redis.call('LLEN', 'bull:mail:active')
         + redis.call('ZCARD', 'bull:mail:delayed') + redis.call('ZCARD', 'bull:mail:prioritized')" 0
}

# wait_queue_drained <timeout_s> : attend que la file `mail` soit vide.
wait_queue_drained() {
  local deadline=$((SECONDS + $1))
  while (( SECONDS < deadline )); do
    [[ "$(queue_pending)" == "0" ]] && return 0
    sleep 0.5
  done
  echo "  (encore $(queue_pending) job(s) dans la file après $1 s)"
}

chaos() { curl -s -o /dev/null -X POST "$MAIL_URL/admin/chaos" -d "{\"downForS\":$1}"; }

pay() {
  curl -s -o /dev/null -w '%{http_code}' -X POST "localhost:$PORT/webhooks/payment" \
    -H 'content-type: application/json' \
    -d '{"paymentId":"'"$(uuidgen)"'","userId":"'"$(uuidgen)"'","courseId":"'"$(uuidgen)"'","amountCents":7900}'
}

# phase <libellé> <n> : envoie n paiements et affiche les codes HTTP reçus.
phase() {
  local codes=()
  for _ in $(seq 1 "$2"); do codes+=("$(pay)"); done
  echo "  $1 : $2 paiements, codes HTTP : $(printf '%s\n' "${codes[@]}" | sort | uniq -c | awk '{printf "%s×%s ", $1, $2}')"
}

outbox_count() { # outbox_count <status>
  docker compose exec -T postgres psql -U poc -d poc -tAc "SELECT count(*) FROM outbox WHERE status = '$1'"
}

# wait_drained <timeout_s> : attend qu'il ne reste plus de ligne `pending`.
wait_drained() {
  local deadline=$((SECONDS + $1))
  while (( SECONDS < deadline )); do
    [[ "$(outbox_count pending)" == "0" ]] && return 0
    sleep 0.5
  done
  echo "  (encore $(outbox_count pending) ligne(s) pending après $1 s)"
}

# wait_outbox_settled <timeout_s> : attend qu'aucune ligne ne soit `pending`
# ni `published` (config D : publiée mais pas encore envoyée).
wait_outbox_settled() {
  local deadline=$((SECONDS + $1)) n
  while (( SECONDS < deadline )); do
    n=$(docker compose exec -T postgres psql -U poc -d poc -tAc \
      "SELECT count(*) FROM outbox WHERE status IN ('pending', 'published')")
    [[ "$n" == "0" ]] && return 0
    sleep 0.5
  done
  echo "  (encore $n ligne(s) pending/published après $1 s)"
}

psql_exec() { docker compose exec -T postgres psql -U poc -d poc -qc "$1"; }

report_json() { ROLE=reconcile npx tsx src/main.ts --json 2>/dev/null; }
report_text() { ROLE=reconcile npx tsx src/main.ts 2>/dev/null | sed 's/^/  /'; }

# check_report <json> <n> <checks-js>
# checks-js : tableau JS de [libellé, obtenu, attendu], avec r (rapport) et n.
# Incrémente FAILED en cas d'échec.
FAILED=0
check_report() {
  node -e '
    const r = JSON.parse(process.argv[1]); const n = Number(process.argv[2]);
    const checks = eval(process.argv[3]);
    let fail = 0;
    for (const [label, got, want] of checks) {
      const ok = got === want; if (!ok) fail++;
      console.log(`  ${ok ? "\x1b[32mOK\x1b[0m   " : "\x1b[31mÉCHEC\x1b[0m"}  ${label}${ok ? "" : ` (attendu ${want}, obtenu ${got})`}`);
    }
    process.exit(fail);
  ' "$1" "$2" "$3" || FAILED=$((FAILED + $?))
}

finish() {
  echo
  if (( FAILED == 0 )); then echo "Résultat : tout est OK"; else echo "Résultat : $FAILED échec(s) (logs : $LOGS)"; fi
  (( FAILED == 0 ))
}
