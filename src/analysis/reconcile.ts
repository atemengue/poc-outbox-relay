// Réconciliation : compare les paiements en base (ce qui devait partir) aux
// réceptions du mock-mail (ce qui est arrivé, source de vérité).
// Clé : paymentId (décision du 2026-11-28). Un paiement = un courriel attendu.
//
// Délai : created_at du paiement (horloge PostgreSQL) → première réception
// (horloge du mock). Les deux horloges sont sur la même machine ; un léger
// décalage entre le conteneur et l'hôte reste possible.

import { config } from '../config.js';
import { closeDb, pool } from '../db.js';
import type { Reception } from '../mock-mail/server.js';

export interface ReconcileReport {
  created: number;
  delivered: number;
  lost: number;
  /** Paiements reçus plus d'une fois. */
  duplicatedPayments: number;
  /** Réceptions en trop (au-delà de la première par paiement). */
  extraReceptions: number;
  /** Réceptions dont le paymentId n'existe pas en base. */
  unknownReceptions: number;
  /** Requêtes refusées en 503 par le mock (diagnostic). */
  mockRejected: number;
  /** Lignes outbox par statut (vide en A et C). Distingue « perdu » de « pas encore livré ». */
  outbox: Record<string, number>;
  latencyMs: { p50: number | null; p95: number | null; p99: number | null; max: number | null };
  lostPaymentIds: string[];
}

/** Percentile par la méthode du rang le plus proche, sur un tableau trié. */
function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(Math.max(rank, 1), sorted.length) - 1] ?? null;
}

export async function reconcile(): Promise<ReconcileReport> {
  const res = await fetch(`${config.mailUrl}/admin/receptions`, {
    signal: AbortSignal.timeout(config.mailTimeoutMs),
  });
  if (!res.ok) throw new Error(`mock-mail : HTTP ${res.status} sur /admin/receptions`);
  const mock = (await res.json()) as { rejected: number; receptions: Reception[] };

  const { rows } = await pool.query<{ id: string; created_at: Date }>(
    'SELECT id, created_at FROM payments',
  );
  const createdAt = new Map(rows.map((r) => [r.id, r.created_at.getTime()]));

  const statusRows = await pool.query<{ status: string; n: number }>(
    'SELECT status, count(*)::int AS n FROM outbox GROUP BY status ORDER BY status',
  );
  const outbox = Object.fromEntries(statusRows.rows.map((r) => [r.status, r.n]));

  const firstReception = new Map<string, number>();
  const receptionCount = new Map<string, number>();
  let unknownReceptions = 0;
  for (const r of mock.receptions) {
    if (!createdAt.has(r.paymentId)) {
      unknownReceptions++;
      continue;
    }
    receptionCount.set(r.paymentId, (receptionCount.get(r.paymentId) ?? 0) + 1);
    const t = Date.parse(r.receivedAt);
    const prev = firstReception.get(r.paymentId);
    if (prev === undefined || t < prev) firstReception.set(r.paymentId, t);
  }

  let duplicatedPayments = 0;
  let extraReceptions = 0;
  for (const n of receptionCount.values()) {
    if (n > 1) {
      duplicatedPayments++;
      extraReceptions += n - 1;
    }
  }

  const latencies = [...firstReception].map(([id, t]) => t - (createdAt.get(id) ?? t)).sort((a, b) => a - b);
  const lostPaymentIds = [...createdAt.keys()].filter((id) => !firstReception.has(id));

  return {
    created: createdAt.size,
    delivered: firstReception.size,
    lost: lostPaymentIds.length,
    duplicatedPayments,
    extraReceptions,
    unknownReceptions,
    mockRejected: mock.rejected,
    outbox,
    latencyMs: {
      p50: percentile(latencies, 50),
      p95: percentile(latencies, 95),
      p99: percentile(latencies, 99),
      max: latencies.at(-1) ?? null,
    },
    lostPaymentIds,
  };
}

function printReport(r: ReconcileReport): void {
  const ms = (v: number | null) => (v === null ? '-' : `${v} ms`);
  console.log(`Paiements créés           ${r.created}`);
  console.log(`Livrés (≥ 1 réception)    ${r.delivered}`);
  console.log(`Perdus                    ${r.lost}`);
  console.log(`Paiements dupliqués       ${r.duplicatedPayments} (${r.extraReceptions} réception(s) en trop)`);
  console.log(`Réceptions inconnues      ${r.unknownReceptions}`);
  console.log(`Refus 503 du mock         ${r.mockRejected}`);
  const statuses = Object.entries(r.outbox).map(([s, n]) => `${s} ${n}`).join(', ');
  console.log(`Outbox par statut         ${statuses || '-'}`);
  console.log(`Délai p50 / p95 / p99     ${ms(r.latencyMs.p50)} / ${ms(r.latencyMs.p95)} / ${ms(r.latencyMs.p99)} (max ${ms(r.latencyMs.max)})`);
}

/** Point d'entrée du ROLE=reconcile. `--json` : rapport JSON sur stdout. */
export async function runReconcile(argv: string[]): Promise<void> {
  try {
    const report = await reconcile();
    if (argv.includes('--json')) console.log(JSON.stringify(report));
    else printReport(report);
  } finally {
    await closeDb();
  }
}
