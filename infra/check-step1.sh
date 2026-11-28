#!/usr/bin/env bash
# Vérifie l'étape 1 : conteneurs, schéma, limites, configuration Redis.
# Usage : ./infra/check-step1.sh   (depuis la racine du projet, stack lancée)

set -u
cd "$(dirname "$0")/.."

# Ports hôtes : ceux du .env s'il existe, sinon les défauts de docker-compose.yml.
POSTGRES_PORT=$(grep -E '^POSTGRES_PORT=' .env 2>/dev/null | cut -d= -f2)
POSTGRES_PORT=${POSTGRES_PORT:-5432}
REDIS_PORT=$(grep -E '^REDIS_PORT=' .env 2>/dev/null | cut -d= -f2)
REDIS_PORT=${REDIS_PORT:-6379}

pass=0
fail=0

check() {
  local label=$1 expected=$2 actual=$3
  if [[ "$actual" == "$expected" ]]; then
    printf '  \033[32mOK\033[0m     %s\n' "$label"
    pass=$((pass + 1))
  else
    printf '  \033[31mÉCHEC\033[0m  %s\n         attendu : %s\n         obtenu  : %s\n' "$label" "$expected" "$actual"
    fail=$((fail + 1))
  fi
}

psql_q() { docker compose exec -T postgres psql -U poc -d poc -tAc "$1" 2>&1; }
redis_q() { docker compose exec -T redis redis-cli "$@" 2>&1; }
container() { docker compose ps -q "$1" 2>/dev/null; }

echo "Conteneurs"
for svc in postgres redis; do
  id=$(container "$svc")
  status=$([[ -n "$id" ]] && docker inspect -f '{{.State.Health.Status}}' "$id" || echo "absent")
  check "$svc est healthy" "healthy" "$status"
done

echo "Limites de ressources"
pg=$(container postgres); rd=$(container redis)
check "postgres : 1 CPU"     "1000000000" "$(docker inspect -f '{{.HostConfig.NanoCpus}}' "$pg" 2>/dev/null)"
check "postgres : 512 Mo"    "536870912"  "$(docker inspect -f '{{.HostConfig.Memory}}' "$pg" 2>/dev/null)"
check "redis : 0,5 CPU"      "500000000"  "$(docker inspect -f '{{.HostConfig.NanoCpus}}' "$rd" 2>/dev/null)"
check "redis : 256 Mo"       "268435456"  "$(docker inspect -f '{{.HostConfig.Memory}}' "$rd" 2>/dev/null)"

echo "Schéma PostgreSQL"
check "tables payments, outbox, processed_messages" \
  "outbox,payments,processed_messages" \
  "$(psql_q "select string_agg(tablename, ',' order by tablename) from pg_tables where schemaname = 'public'")"
check "index outbox (status, created_at)" "1" \
  "$(psql_q "select count(*) from pg_indexes where tablename = 'outbox' and indexdef like '%(status, created_at)%'")"
check "outbox.status vaut 'pending' par défaut" "'pending'::text" \
  "$(psql_q "select column_default from information_schema.columns where table_name = 'outbox' and column_name = 'status'")"

echo "Configuration Redis"
check "maxmemory-policy = noeviction"        "noeviction" "$(redis_q CONFIG GET maxmemory-policy | tail -1)"
check "maxmemory = 0 (décision : pas de limite)" "0"      "$(redis_q CONFIG GET maxmemory | tail -1)"
check "appendonly (défaut : no)"             "no"         "$(redis_q CONFIG GET appendonly | tail -1)"

echo "Accès depuis l'hôte (ce que l'application utilisera)"
check "PostgreSQL joignable sur localhost:$POSTGRES_PORT" "ok" \
  "$( (exec 3<>"/dev/tcp/127.0.0.1/$POSTGRES_PORT") 2>/dev/null && echo ok || echo injoignable)"
check "Redis joignable sur localhost:$REDIS_PORT" "ok" \
  "$( (exec 3<>"/dev/tcp/127.0.0.1/$REDIS_PORT") 2>/dev/null && echo ok || echo injoignable)"

echo
echo "Résultat : $pass OK, $fail échec(s)"
[[ $fail -eq 0 ]]
