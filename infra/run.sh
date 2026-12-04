#!/usr/bin/env bash
# Exécute un run d'expérience et archive tout dans results/<date>_<E>_<config>_r<n>/.
#
# Usage :
#   EXPERIMENT=E02 DELIVERY_MODE=outbox RATE=20 DURATION=60s \
#   FAULT_AT_S=15 DOWN_S=20 SETTLE_TIMEOUT_S=120 ./infra/run.sh [répétition]
#
# Variables obligatoires :
#   EXPERIMENT        E01 … E07, ou CAP (palier de capacité, sans panne)
#   DELIVERY_MODE     fire_and_forget | outbox | bullmq | outbox_relay_bullmq
#   RATE, DURATION    charge k6 (VUS facultatif, défaut RATE)
#   SETTLE_TIMEOUT_S  attente max du rattrapage après la charge
# Selon l'expérience :
#   E02, E04, E05     FAULT_AT_S (début de la panne), DOWN_S (durée)
#   E03, E06          FAULT_AT_S (armement), RESTART_AFTER_S (redémarrage après le crash)
#   E04               REDIS_FAULT=stop|kill ; REDIS_ARGS pour la persistance
#   E06               IDEMPOTENCY=on|off, BULL_KEEP_JOBS (rétention)
#                     E06_FAULT=crash (défaut : crash du relay, FAULT_AT_S et
#                     RESTART_AFTER_S) | lost (réponses perdues du tiers,
#                     MOCK_ACCEPT_LOST_P > 0, sans crash ; D54)
# Tiers réaliste (toutes expériences, D27 à D30 ; 0 ou absent = désactivé) :
#   MOCK_LATENCY_P50_MS, MOCK_LATENCY_P99_MS, MOCK_SEED,
#   MOCK_RATE_LIMIT_PER_S, MOCK_RATE_BURST, MOCK_FAIL_503_P, MOCK_ACCEPT_LOST_P
# Suivi du retard : BACKLOG_INTERVAL_S (défaut 1) → backlog.jsonl
# B×N : OUTBOX_WORKERS=N (défaut 1, mode outbox seulement, D38 et D39)
# Observabilité (D77) : Prometheus, Grafana et Adminer sont arrêtés au début
#   du run (hors mesures), sauf KEEP_OBSERVABILITY=1 (démonstration : on
#   regarde le run dans Grafana). Ils ne sont jamais comptés dans stats.jsonl.
# Validité (D73) : MAX_SAMPLE_GAP_S (défaut 5). Un trou plus long entre deux
#   relevés du retard (veille du Mac, VM suspendue) marque le run INVALIDE
#   dans summary.txt et context.json ("validity").
# Toutes les valeurs sont des paramètres de run : volumes et durées sont à
# calibrer, puis à figer dans docs/POC_CANVAS.md avant les runs officiels.
#
# ATTENTION : vide les tables, le journal du mock et Redis avant le run.

set -euo pipefail
cd "$(dirname "$0")/.."
source infra/lib.sh

need() { for v in "$@"; do [[ -n "${!v:-}" ]] || { echo "Variable obligatoire manquante : $v" >&2; exit 2; }; done; }
need EXPERIMENT DELIVERY_MODE RATE DURATION SETTLE_TIMEOUT_S
REP=${1:-1}
export DELIVERY_MODE RATE DURATION
export BACKLOG_INTERVAL_S=${BACKLOG_INTERVAL_S:-1}
export MAX_SAMPLE_GAP_S=${MAX_SAMPLE_GAP_S:-5}
# Nombre de workers B (D38, D39) : 1 = B tel que conçu, 10 = B×10.
export OUTBOX_WORKERS=${OUTBOX_WORKERS:-1}
[[ $OUTBOX_WORKERS =~ ^[1-9][0-9]*$ ]] || { echo "OUTBOX_WORKERS : entier >= 1 attendu" >&2; exit 2; }
if (( OUTBOX_WORKERS > 1 )) && [[ $DELIVERY_MODE != outbox ]]; then
  echo "OUTBOX_WORKERS > 1 n'a de sens qu'avec DELIVERY_MODE=outbox" >&2; exit 2
fi

# ── Compatibilité expérience / configuration (CLAUDE.md, « Expériences ») ──
allowed() {
  case $EXPERIMENT in
    E01|E02|E03) echo "fire_and_forget outbox bullmq outbox_relay_bullmq" ;;
    E04) echo "bullmq outbox_relay_bullmq" ;;
    E05|E06) echo "outbox_relay_bullmq" ;;
    E07) echo "outbox bullmq outbox_relay_bullmq" ;;
    CAP) echo "outbox bullmq outbox_relay_bullmq" ;;   # palier de capacité, phase 1 (D34 à D37)
    *) echo "" ;;
  esac
}
[[ " $(allowed) " == *" $DELIVERY_MODE "* ]] || {
  echo "$EXPERIMENT ne s'applique pas à DELIVERY_MODE=$DELIVERY_MODE (autorisés : $(allowed))" >&2; exit 2; }
case $EXPERIMENT in
  E02|E05) need FAULT_AT_S DOWN_S ;;
  E04) need FAULT_AT_S DOWN_S REDIS_FAULT ;;
  E03) need FAULT_AT_S RESTART_AFTER_S ;;
  E06)
    export E06_FAULT=${E06_FAULT:-crash}
    case $E06_FAULT in
      crash) need FAULT_AT_S RESTART_AFTER_S ;;
      lost) awk -v p="${MOCK_ACCEPT_LOST_P:-0}" 'BEGIN { exit !(p > 0) }' \
              || { echo "E06_FAULT=lost exige MOCK_ACCEPT_LOST_P > 0" >&2; exit 2; } ;;
      *) echo "E06_FAULT : crash ou lost" >&2; exit 2 ;;
    esac ;;
esac

VARIANT=$DELIVERY_MODE; (( OUTBOX_WORKERS > 1 )) && VARIANT="${DELIVERY_MODE}x${OUTBOX_WORKERS}"
RUN_ID="$(date +%Y%m%d-%H%M%S)_${EXPERIMENT}_${VARIANT}_r${REP}"
RUN="results/$RUN_ID"
mkdir -p "$RUN/logs"
T0=$(date +%s)
event() { # event <nom> [détail] : journal horodaté des phases et pannes
  printf '{"t":%s,"elapsed_s":%s,"event":"%s","detail":"%s"}\n' \
    "$(python3 -c 'import time; print(f"{time.time():.3f}")')" "$(( $(date +%s) - T0 ))" "$1" "${2:-}" >> "$RUN/events.jsonl"
  echo "  [$(( $(date +%s) - T0 ))s] $1 ${2:-}"
}
psql_json() { docker compose exec -T postgres psql -U poc -d poc -tAc "$1"; }

echo "Run $RUN_ID"

# ── 1. Démarrage et remise à zéro ───────────────────────────────────────
# Redis repart d'un volume VIDE à chaque run (I33) : sinon un dump.rdb ou un
# AOF laissé par un run précédent est rechargé au redémarrage de Redis en
# E04 (clés d'un autre run injectées en pleine mesure).
docker compose rm -sf redis > /dev/null 2>&1
docker volume rm -f "${COMPOSE_PROJECT_NAME:-$(basename "$PWD")}_redisdata" > /dev/null 2>&1
docker compose up -d --wait postgres redis > /dev/null 2>&1
TOOLS="prometheus grafana adminer"
if [[ ${KEEP_OBSERVABILITY:-0} != 1 ]]; then
  docker compose --profile observability --profile tools stop $TOOLS > /dev/null 2>&1 || true
fi
SCALE=(); [[ $DELIVERY_MODE == outbox ]] && SCALE=(--scale "outbox-worker=$OUTBOX_WORKERS")
COMPOSE_PROFILES=$DELIVERY_MODE docker compose up -d --wait ${SCALE[@]+"${SCALE[@]}"} > /dev/null 2>&1
reset_all
psql_json "SELECT pg_stat_reset()" > /dev/null
event start "profil $DELIVERY_MODE"

# ── 2. Contexte du run ──────────────────────────────────────────────────
git_dirty=$([[ -n "$(git status --porcelain -- src docker-compose.yml Dockerfile load)" ]] && echo true || echo false)
node -e '
  const keys = process.argv[1].split(" ");
  const env = Object.fromEntries(keys.map((k) => [k, process.env[k] ?? null]));
  console.log(JSON.stringify({ ...JSON.parse(process.argv[2]), env }, null, 2));
' "EXPERIMENT DELIVERY_MODE RATE DURATION VUS SETTLE_TIMEOUT_S FAULT_AT_S DOWN_S RESTART_AFTER_S REDIS_FAULT REDIS_ARGS IDEMPOTENCY BULL_KEEP_JOBS BULL_CONCURRENCY RETRY_MAX_ATTEMPTS RETRY_BACKOFF_BASE_MS MAIL_TIMEOUT_MS OUTBOX_POLL_INTERVAL_MS OUTBOX_BATCH_SIZE RELAY_POLL_INTERVAL_MS RELAY_BATCH_SIZE E06_FAULT SAMPLE_INTERVAL_S BACKLOG_INTERVAL_S MAX_SAMPLE_GAP_S KEEP_OBSERVABILITY OUTBOX_WORKERS MOCK_LATENCY_P50_MS MOCK_LATENCY_P99_MS MOCK_SEED MOCK_RATE_LIMIT_PER_S MOCK_RATE_BURST MOCK_FAIL_503_P MOCK_ACCEPT_LOST_P" \
  "$(printf '{"run_id":"%s","repetition":%s,"started_at":"%s","git_commit":"%s","git_dirty":%s,"docker":{"version":"%s","ncpu":%s,"mem_bytes":%s,"os":"%s"},"image":"%s","redis_config":{"appendonly":"%s","save":"%s"},"mock_behavior":%s}' \
    "$RUN_ID" "$REP" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$(git rev-parse HEAD)" "$git_dirty" \
    "$(docker version --format '{{.Server.Version}}')" "$(docker info --format '{{.NCPU}}')" \
    "$(docker info --format '{{.MemTotal}}')" "$(docker info --format '{{.OperatingSystem}}')" \
    "$(docker image inspect -f '{{.Id}}' poc-outbox-relay-app)" \
    "$(docker compose exec -T redis redis-cli CONFIG GET appendonly | tail -1)" \
    "$(docker compose exec -T redis redis-cli CONFIG GET save | tail -1)" \
    "$(curl -s "$MAIL_URL/admin/behavior")")" > "$RUN/context.json"

PG_SNAPSHOT="SELECT json_build_object(
  'wal_lsn', pg_current_wal_lsn()::text,
  'db_size_bytes', pg_database_size('poc'),
  'outbox_size_bytes', pg_total_relation_size('outbox'),
  'payments_size_bytes', pg_total_relation_size('payments'),
  'xact_commit', (SELECT xact_commit FROM pg_stat_database WHERE datname = 'poc'),
  'xact_rollback', (SELECT xact_rollback FROM pg_stat_database WHERE datname = 'poc'),
  'tup_inserted', (SELECT tup_inserted FROM pg_stat_database WHERE datname = 'poc'),
  'tup_updated', (SELECT tup_updated FROM pg_stat_database WHERE datname = 'poc'),
  'tup_deleted', (SELECT tup_deleted FROM pg_stat_database WHERE datname = 'poc'),
  'tables', (SELECT json_object_agg(relname, json_build_object(
      'seq_scan', seq_scan, 'idx_scan', idx_scan, 'n_tup_ins', n_tup_ins,
      'n_tup_upd', n_tup_upd, 'n_tup_hot_upd', n_tup_hot_upd, 'n_dead_tup', n_dead_tup))
    FROM pg_stat_user_tables))"
psql_json "$PG_SNAPSHOT" > "$RUN/pg_before.json"

# ── 3. Échantillonnage des ressources (arrière-plan) ────────────────────
SAMPLE_INTERVAL_S=${SAMPLE_INTERVAL_S:?}
(
  set +e
  while :; do
    ts=$(date +%s)
    # Conteneurs mesurés : tout sauf les outils hors mesures (D77) et k6.
    ids=$(docker compose ps --format '{{.Service}} {{.ID}}' 2>/dev/null | awk '$1 !~ /^(prometheus|grafana|adminer|k6)$/ {print $2}')
    docker stats --no-stream --format '{{json .}}' $ids 2>/dev/null \
      | sed "s/^{/{\"t\":$ts,/" >> "$RUN/stats.jsonl" || true
    mem=$(docker compose exec -T redis redis-cli INFO memory 2>/dev/null | tr -d '\r' | awk -F: '/^used_memory:/{print $2}')
    keys=$(docker compose exec -T redis redis-cli DBSIZE 2>/dev/null | tr -d '\r')
    echo "{\"t\":$ts,\"used_memory\":${mem:-null},\"keys\":${keys:-null}}" >> "$RUN/redis.jsonl"
    sleep "$SAMPLE_INTERVAL_S"
  done
) &
SAMPLER=$!
disown "$SAMPLER"   # pas de message « Terminated » à l'arrêt

# Suivi du retard (D34) : boucle séparée, plus rapide que docker stats.
# Une ligne par relevé dans backlog.jsonl :
#   outbox : lignes par statut ; queue : jobs BullMQ par état (C, D) ;
#   mock   : réceptions et paiements distincts reçus.
# Une source injoignable (Redis coupé en E04…) donne null, pas d'arrêt :
# le sous-shell hérite de « set -e », qu'il faut lever ici (I33).
(
  set +e
  while :; do
    t=$(python3 -c 'import time; print(f"{time.time():.3f}")')
    o=$(psql_json "SELECT json_build_object(
          'pending', count(*) FILTER (WHERE status = 'pending'),
          'published', count(*) FILTER (WHERE status = 'published'),
          'sent', count(*) FILTER (WHERE status = 'sent'),
          'failed', count(*) FILTER (WHERE status = 'failed')) FROM outbox" 2>/dev/null | tr -d '\r')
    q=null
    if [[ $DELIVERY_MODE == bullmq || $DELIVERY_MODE == outbox_relay_bullmq ]]; then
      q=$(docker compose exec -T redis redis-cli EVAL "return cjson.encode({
            wait = redis.call('LLEN', 'bull:mail:wait'),
            active = redis.call('LLEN', 'bull:mail:active'),
            delayed = redis.call('ZCARD', 'bull:mail:delayed'),
            prioritized = redis.call('ZCARD', 'bull:mail:prioritized')})" 0 2>/dev/null | tr -d '\r')
      [[ $q == \{* ]] || q=null
    fi
    m=$(curl -s --max-time 1 "$MAIL_URL/admin/stats" 2>/dev/null)
    [[ $o == \{* ]] || o=null
    [[ $m == \{* ]] || m=null
    echo "{\"t\":$t,\"outbox\":$o,\"queue\":$q,\"mock\":$m}" >> "$RUN/backlog.jsonl"
    sleep "$BACKLOG_INTERVAL_S"
  done
) &
BACKLOG=$!
disown "$BACKLOG"
trap 'kill $SAMPLER $BACKLOG 2>/dev/null || true; stop_all' EXIT

# ── 4. Panne programmée (arrière-plan) ──────────────────────────────────
wait_exit() { # wait_exit <service> : attend que le conteneur s'arrête (crash injecté)
  for _ in $(seq 1 600); do
    [[ "$(docker compose ps -q --status running "$1")" == "" ]] && return 0
    sleep 0.1
  done
  return 1
}
fault() {
  sleep "$FAULT_AT_S"
  case $EXPERIMENT in
    E02)
      chaos "$DOWN_S"; event fault_start "tiers en panne ${DOWN_S}s (503)"
      sleep "$DOWN_S"; event fault_end "tiers rétabli" ;;
    E03)
      docker compose kill -s SIGUSR2 api > /dev/null 2>&1; event fault_armed "api : crash après le prochain COMMIT"
      wait_exit api && event fault_start "api arrêtée (crash entre commit et envoi)" || event fault_missed "api toujours en vie"
      sleep "$RESTART_AFTER_S"; docker compose start api > /dev/null 2>&1; event fault_end "api redémarrée" ;;
    E04)
      if [[ $REDIS_FAULT == kill ]]; then docker compose kill redis > /dev/null 2>&1
      else docker compose stop redis > /dev/null 2>&1; fi
      event fault_start "redis $REDIS_FAULT"
      sleep "$DOWN_S"; docker compose start redis > /dev/null 2>&1; event fault_end "redis redémarré" ;;
    E05)
      docker compose stop relay > /dev/null 2>&1; event fault_start "relay arrêté"
      sleep "$DOWN_S"; docker compose start relay > /dev/null 2>&1; event fault_end "relay redémarré" ;;
    E06)
      docker compose kill -s SIGUSR2 relay > /dev/null 2>&1; event fault_armed "relay : crash après le prochain lot de add()"
      wait_exit relay && event fault_start "relay arrêté (crash entre add et marquage)" || event fault_missed "relay toujours en vie"
      sleep "$RESTART_AFTER_S"; docker compose start relay > /dev/null 2>&1; event fault_end "relay redémarré" ;;
  esac
}
FAULT_PID=""
# E06_FAULT=lost : pas de panne programmée, les réponses perdues viennent du mock.
if [[ $EXPERIMENT =~ ^E0[2-6]$ && ${E06_FAULT:-crash} != lost ]]; then fault & FAULT_PID=$!; fi

# ── 5. Charge ───────────────────────────────────────────────────────────
event load_start "RATE=$RATE DURATION=$DURATION"
docker compose run --rm -T k6 run --quiet --summary-export "/results/$RUN_ID/k6-summary.json" /load/webhook.js \
  > "$RUN/logs/k6.log" 2>&1 || event load_warning "k6 a signalé des erreurs (voir logs/k6.log)"
event load_end
[[ -n $FAULT_PID ]] && wait "$FAULT_PID"

# ── 6. Rattrapage ───────────────────────────────────────────────────────
inflight() { # lignes outbox pas encore terminées + jobs BullMQ en attente
  local o q=0
  o=$(psql_json "SELECT count(*) FROM outbox WHERE status IN ('pending', 'published')")
  [[ $DELIVERY_MODE == bullmq || $DELIVERY_MODE == outbox_relay_bullmq ]] && q=$(queue_pending | tr -d '\r')
  echo $(( o + q ))
}
deadline=$(( $(date +%s) + SETTLE_TIMEOUT_S ))
while (( $(date +%s) < deadline )) && (( $(inflight) > 0 )); do sleep 0.5; done
if (( $(inflight) > 0 )); then event settle_timeout "$(inflight) message(s) encore en cours"
else event settled; fi
sleep "$SAMPLE_INTERVAL_S"
kill $SAMPLER $BACKLOG 2>/dev/null || true

# ── 7. Collecte ─────────────────────────────────────────────────────────
psql_json "$PG_SNAPSHOT" > "$RUN/pg_after.json"
curl -s "$MAIL_URL/admin/receptions" > "$RUN/receptions.json"
docker compose exec -T postgres psql -U poc -d poc -c \
  "COPY (SELECT id, aggregate_id, status, attempts, created_at, published_at, sent_at, next_attempt_at FROM outbox ORDER BY created_at) TO STDOUT WITH CSV HEADER" \
  > "$RUN/outbox.csv"
docker compose exec -T postgres psql -U poc -d poc -c \
  "COPY (SELECT id, created_at FROM payments ORDER BY created_at) TO STDOUT WITH CSV HEADER" > "$RUN/payments.csv"
docker compose exec -T redis redis-cli INFO > "$RUN/redis_info.txt" 2>/dev/null || true
for svc in $APP_SERVICES; do logs "$svc" > "$RUN/logs/$svc.log" || true; done
report_json > "$RUN/reconcile.json"

# ── 8. Résumé ───────────────────────────────────────────────────────────
node -e '
  const fs = require("fs"); const dir = process.argv[1];
  const r = JSON.parse(fs.readFileSync(`${dir}/reconcile.json`));
  const a = JSON.parse(fs.readFileSync(`${dir}/pg_before.json`)), b = JSON.parse(fs.readFileSync(`${dir}/pg_after.json`));
  const lsn = (s) => { const [h, l] = s.split("/"); return parseInt(h, 16) * 2 ** 32 + parseInt(l, 16); };
  const stats = fs.readFileSync(`${dir}/stats.jsonl`, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse);
  const toMiB = (s) => { const m = /([\d.]+)\s*([KMG]i?B|B)/.exec(s); if (!m) return 0;
    const f = { B: 1 / 2 ** 20, KiB: 1 / 1024, KB: 1 / 1024, MiB: 1, MB: 1, GiB: 1024, GB: 1024 }[m[2]] ?? 1; return Number(m[1]) * f; };
  // Par service : somme des répliques à chaque instant (B×N a N workers).
  const byT = {};
  for (const s of stats) {
    const name = s.Name.replace(/^poc-outbox-relay-/, "").replace(/-\d+$/, "");
    const k = (byT[name] ??= {}); const x = (k[s.t] ??= { cpu: 0, mem: 0 });
    x.cpu += parseFloat(s.CPUPerc); x.mem += toMiB(s.MemUsage.split("/")[0]);
  }
  const per = {};
  for (const [name, m] of Object.entries(byT)) {
    per[name] = { cpu: Object.values(m).map((x) => x.cpu), mem: Object.values(m).map((x) => x.mem) };
  }
  const avg = (xs) => xs.reduce((x, y) => x + y, 0) / xs.length;
  const out = [];
  out.push(`Créés ${r.created} | livrés ${r.delivered} | perdus ${r.lost} | dupliqués ${r.duplicatedPayments} (+${r.extraReceptions}) | refus 503 ${r.mockRejected}`);
  out.push(`Outbox : ${JSON.stringify(r.outbox)}`);
  out.push(`Délai p50/p95/p99 : ${r.latencyMs.p50}/${r.latencyMs.p95}/${r.latencyMs.p99} ms (max ${r.latencyMs.max})`);
  out.push(`PostgreSQL : WAL ${((lsn(b.wal_lsn) - lsn(a.wal_lsn)) / 2 ** 20).toFixed(2)} Mio, commits ${b.xact_commit - a.xact_commit}, ` +
    `insert ${b.tup_inserted - a.tup_inserted}, update ${b.tup_updated - a.tup_updated}, base ${(b.db_size_bytes / 2 ** 20).toFixed(1)} Mio`);
  const ts = [...new Set(stats.map((s) => s.t))].sort((x, y) => x - y);
  const gap = ts.length > 1 ? (ts.at(-1) - ts[0]) / (ts.length - 1) : null;
  out.push(`Échantillons : ${ts.length} instants × ${Object.keys(per).length} conteneurs, intervalle réel moyen ${gap === null ? "-" : gap.toFixed(1) + " s"} (demandé ${process.env.SAMPLE_INTERVAL_S} s)`);
  out.push("Conteneur        CPU moy/max %    Mém moy/max Mio");
  for (const [n, p] of Object.entries(per).sort()) {
    out.push(`${n.padEnd(16)} ${avg(p.cpu).toFixed(1).padStart(6)} / ${Math.max(...p.cpu).toFixed(1).padStart(6)}   ${avg(p.mem).toFixed(1).padStart(7)} / ${Math.max(...p.mem).toFixed(1).padStart(7)}`);
  }
  // Retard = messages pas encore livrés : outbox pending + published (B, D),
  // ou jobs dans la file (C). En D, les jobs sont déjà comptés par published.
  const bl = fs.existsSync(`${dir}/backlog.jsonl`)
    ? fs.readFileSync(`${dir}/backlog.jsonl`, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse) : [];
  const mode = process.env.DELIVERY_MODE;
  const backlogOf = (x) => mode === "bullmq"
    ? (x.queue ? x.queue.wait + x.queue.active + x.queue.delayed + x.queue.prioritized : null)
    : (x.outbox ? x.outbox.pending + x.outbox.published : null);
  const blv = bl.map(backlogOf).filter((v) => v !== null);
  const bgap = bl.length > 1 ? (bl.at(-1).t - bl[0].t) / (bl.length - 1) : null;
  out.push(`Retard : max ${blv.length ? Math.max(...blv) : "-"} message(s), ${bl.length} relevés, intervalle réel moyen ${bgap === null ? "-" : bgap.toFixed(1) + " s"} (demandé ${process.env.BACKLOG_INTERVAL_S} s)`);
  // Validité (D73) : plus grand trou entre deux relevés du retard, de
  // load_start à la fin. Une veille du Mac suspend la VM : délais, débit et
  // attente de fin de run sont alors faussés, sans autre trace visible.
  const ev = fs.readFileSync(`${dir}/events.jsonl`, "utf8").trim().split("\n").map(JSON.parse);
  const ls = ev.find((e) => e.event === "load_start")?.t ?? ev[0].t;
  const bt = bl.map((x) => x.t).filter((t) => t >= ls - 2);
  let maxGap = 0, gapAt = null;
  for (let i = 1; i < bt.length; i++) if (bt[i] - bt[i - 1] > maxGap) { maxGap = bt[i] - bt[i - 1]; gapAt = bt[i - 1]; }
  const limit = Number(process.env.MAX_SAMPLE_GAP_S);
  const validity = { valid: maxGap <= limit, maxGapS: Number(maxGap.toFixed(1)), gapAt, limitS: limit };
  const ctx = JSON.parse(fs.readFileSync(`${dir}/context.json`));
  fs.writeFileSync(`${dir}/context.json`, JSON.stringify({ ...ctx, validity }, null, 2) + "\n");
  out.unshift(validity.valid
    ? `Validité : oui (plus grand trou entre relevés ${validity.maxGapS} s, limite ${limit} s)`
    : `INVALIDE : trou de ${validity.maxGapS} s entre deux relevés (limite ${limit} s) : veille ou VM suspendue ?`);
  fs.writeFileSync(`${dir}/summary.txt`, out.join("\n") + "\n");
  console.log(out.map((l) => "  " + l).join("\n"));
' "$RUN"
event end
echo "Résultats : $RUN"
