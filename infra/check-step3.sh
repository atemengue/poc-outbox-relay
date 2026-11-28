#!/usr/bin/env bash
# Preuve de l'étape 3 : le banc DÉTECTE les pertes de la config A.
#
# Lance le mock-mail et l'API (DELIVERY_MODE=fire_and_forget), puis envoie
# des paiements en trois phases : tiers disponible, tiers en panne, tiers
# rétabli. Attendu : chaque paiement envoyé pendant la panne est perdu, et la
# réconciliation le voit.
#
# ATTENTION : vide les tables (TRUNCATE) et le journal du mock, comme la
# remise à zéro entre deux runs.
#
# Usage : ./infra/check-step3.sh [N]   (N paiements par phase, défaut 10)
# Ce N est un paramètre de test du banc, pas un volume d'expérience.

set -euo pipefail
cd "$(dirname "$0")/.."

N=${1:-10}
LOGS=$(mktemp -d)
export $(grep -v '^#' .env | sed 's/ *#.*//' | xargs)
export DELIVERY_MODE=fire_and_forget

PIDS=()
cleanup() {
  for pid in "${PIDS[@]}"; do kill -INT "$pid" 2>/dev/null || true; done
  wait 2>/dev/null || true
}
trap cleanup EXIT

wait_http() { # attend qu'un port réponde (n'importe quel code HTTP)
  for _ in $(seq 1 50); do
    curl -s -o /dev/null "$1" && return 0
    sleep 0.2
  done
  echo "Pas de réponse sur $1 (logs : $LOGS)" >&2
  exit 1
}

pay() {
  curl -s -o /dev/null -w '%{http_code}' -X POST "localhost:$PORT/webhooks/payment" \
    -H 'content-type: application/json' \
    -d '{"paymentId":"'"$(uuidgen)"'","userId":"'"$(uuidgen)"'","courseId":"'"$(uuidgen)"'","amountCents":7900}'
}

phase() { # phase <libellé> : envoie N paiements, vérifie que l'API répond 200
  local codes=()
  for _ in $(seq 1 "$N"); do codes+=("$(pay)"); done
  echo "  $1 : $N paiements, codes HTTP : $(printf '%s\n' "${codes[@]}" | sort | uniq -c | awk '{printf "%s×%s ", $1, $2}')"
}

echo "Préparation"
ROLE=mock-mail npx tsx src/main.ts > "$LOGS/mock.log" 2>&1 & PIDS+=($!)
ROLE=api       npx tsx src/main.ts > "$LOGS/api.log"  2>&1 & PIDS+=($!)
wait_http "$MAIL_URL/admin/receptions"
wait_http "localhost:$PORT/"
docker compose exec -T postgres psql -U poc -d poc -qc 'TRUNCATE payments, outbox, processed_messages'
curl -s -o /dev/null -X POST "$MAIL_URL/admin/reset"
echo "  mock-mail et API démarrés, base et journal vidés"

echo "Envoi"
phase "1. tiers disponible"
curl -s -o /dev/null -X POST "$MAIL_URL/admin/chaos" -d '{"downForS":3600}'
phase "2. tiers en panne  "
curl -s -o /dev/null -X POST "$MAIL_URL/admin/chaos" -d '{"downForS":0}'
phase "3. tiers rétabli   "

echo "Réconciliation"
REPORT=$(ROLE=reconcile npx tsx src/main.ts --json 2>/dev/null)
ROLE=reconcile npx tsx src/main.ts 2>/dev/null | sed 's/^/  /'

echo "Vérifications"
node -e '
const r = JSON.parse(process.argv[1]); const n = Number(process.argv[2]);
const checks = [
  ["paiements créés = 3N",                    r.created,            3 * n],
  ["livrés = 2N (phases 1 et 3)",             r.delivered,          2 * n],
  ["perdus = N (phase 2) : pertes détectées", r.lost,               n],
  ["perdus = refus 503 du mock",              r.lost,               r.mockRejected],
  ["aucun doublon (A ne retente pas)",        r.duplicatedPayments, 0],
  ["aucune réception inconnue",               r.unknownReceptions,  0],
];
let fail = 0;
for (const [label, got, want] of checks) {
  const ok = got === want; if (!ok) fail++;
  console.log(`  ${ok ? "\x1b[32mOK\x1b[0m   " : "\x1b[31mÉCHEC\x1b[0m"}  ${label}${ok ? "" : ` (attendu ${want}, obtenu ${got})`}`);
}
console.log(`\nRésultat : ${checks.length - fail} OK, ${fail} échec(s)`);
process.exit(fail ? 1 : 0);
' "$REPORT" "$N"
