#!/usr/bin/env bash
# Fonctions communes aux scripts de vérification (infra/check-step*.sh).
# À sourcer depuis la racine du projet : source infra/lib.sh

# Le .env ne fournit que des valeurs PAR DÉFAUT : une variable déjà définie
# dans le shell (ex. DELIVERY_MODE=outbox ./infra/run.sh) n'est pas écrasée.
while IFS='=' read -r key value; do
  [[ -z $key || $key == \#* ]] && continue
  [[ -n ${!key+x} ]] || export "$key=$value"
done < <(grep -v '^#' .env | sed 's/ *#.*//' | grep '=')

APP_SERVICES="mock-mail api outbox-worker bull-worker relay"

# Les processus applicatifs tournent dans des conteneurs (docker-compose.yml).
# L'image est construite une fois par script.
if ! out=$(docker compose build -q mock-mail 2>&1); then
  echo "$out" >&2; echo "Construction de l'image échouée" >&2; exit 1
fi

# start <service> [SCALE=n] [VAR=valeur…] : démarre (ou recrée) un service.
# Les VAR=valeur remplacent celles du .env pour ce service (interpolation
# Compose : le shell l'emporte sur le .env).
start() {
  local svc=$1 scale=1; shift
  local vars=()
  for kv in "$@"; do
    if [[ $kv == SCALE=* ]]; then scale=${kv#SCALE=}; else vars+=("$kv"); fi
  done
  env "${vars[@]+"${vars[@]}"}" docker compose up -d --no-deps --scale "$svc=$scale" "$svc" > /dev/null 2>&1
}

# logs <service> : journal du service (toutes ses instances).
logs() { docker compose logs --no-log-prefix "$1" 2>/dev/null; }

# stop_all : arrête et supprime les conteneurs applicatifs (SIGTERM, puis
# SIGKILL après 10 s). PostgreSQL et Redis restent lancés.
stop_all() {
  docker compose stop -t 10 $APP_SERVICES > /dev/null 2>&1 || true
  docker compose rm -f $APP_SERVICES > /dev/null 2>&1 || true
}
trap stop_all EXIT
stop_all

wait_http() { # attend qu'une URL réponde (n'importe quel code HTTP)
  for _ in $(seq 1 50); do
    curl -s -o /dev/null "$1" && return 0
    sleep 0.2
  done
  echo "Pas de réponse sur $1 (voir : docker compose logs)" >&2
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
  if (( FAILED == 0 )); then echo "Résultat : tout est OK"; else echo "Résultat : $FAILED échec(s) (voir : docker compose logs)"; fi
  (( FAILED == 0 ))
}
