// Worker de la config B : polling de l'outbox.
//
// Un tour = une transaction :
//   BEGIN
//   SELECT … WHERE status = 'pending' AND next_attempt_at <= now()
//            LIMIT batch FOR UPDATE SKIP LOCKED
//   pour chaque ligne : envoi au tiers, puis UPDATE (sent, ou attempts + 1)
//   COMMIT
//
// Les lignes restent verrouillées pendant l'envoi (décision du 2026-11-28) ;
// le timeout de mailClient borne la durée du verrou. SKIP LOCKED permet de
// lancer plusieurs workers sans qu'ils prennent les mêmes lignes.
//
// Livraison AU MOINS UNE FOIS : un crash avant COMMIT annule les UPDATE du
// lot entier, donc les lignes déjà envoyées de ce lot seront renvoyées.
//
// `attempts` compte les échecs. Après RETRY_MAX_ATTEMPTS échecs, la ligne
// passe `failed` et n'est plus retentée.

import type pg from 'pg';
import { config } from '../config.js';
import { closeDb, withTransaction } from '../db.js';
import { initMetrics, initSendMetrics, sendMailObserved, startMetricsServer } from '../metrics.js';
import { registerOutboxGauges } from '../metrics-sources.js';
import { backoffDelayMs, isExhausted } from './retry.js';

interface OutboxRow {
  id: string;
  aggregate_id: string;
  type: string;
  payload: Record<string, unknown>;
  attempts: number;
}

export interface BatchResult {
  claimed: number;
  sent: number;
  retried: number;
  failed: number;
}

async function processRow(client: pg.PoolClient, row: OutboxRow, result: BatchResult): Promise<void> {
  try {
    await sendMailObserved({
      messageId: row.id,
      paymentId: row.aggregate_id,
      type: row.type,
      payload: row.payload,
    });
    await client.query("UPDATE outbox SET status = 'sent', sent_at = now() WHERE id = $1", [row.id]);
    result.sent++;
  } catch (err) {
    const failures = row.attempts + 1;
    if (isExhausted(failures)) {
      await client.query("UPDATE outbox SET status = 'failed', attempts = $2 WHERE id = $1", [row.id, failures]);
      result.failed++;
      console.warn(`[outbox-worker] ${row.id} failed après ${failures} échec(s) : ${(err as Error).message}`);
    } else {
      await client.query(
        `UPDATE outbox
            SET attempts = $2,
                next_attempt_at = now() + $3 * interval '1 millisecond'
          WHERE id = $1`,
        [row.id, failures, backoffDelayMs(failures)],
      );
      result.retried++;
    }
  }
}

/** Traite un lot. Exporté pour pouvoir le tester isolément. */
export async function processBatch(): Promise<BatchResult> {
  return withTransaction(async (client) => {
    const { rows } = await client.query<OutboxRow>(
      `SELECT id, aggregate_id, type, payload, attempts
         FROM outbox
        WHERE status = 'pending' AND next_attempt_at <= now()
        ORDER BY next_attempt_at
        LIMIT $1
        FOR UPDATE SKIP LOCKED`,
      [config.outboxBatchSize],
    );
    const result: BatchResult = { claimed: rows.length, sent: 0, retried: 0, failed: 0 };
    // Envois séquentiels : un seul client PostgreSQL par transaction.
    for (const row of rows) await processRow(client, row, result);
    return result;
  });
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function startOutboxWorker(): Promise<void> {
  if (config.deliveryMode !== 'outbox') {
    // En D, c'est le relay qui lit les `pending` : les deux en même temps
    // se disputeraient les lignes.
    throw new Error(`ROLE=outbox-worker ne sert qu'en DELIVERY_MODE=outbox (actuel : ${config.deliveryMode})`);
  }

  initMetrics('outbox-worker');
  initSendMetrics();
  registerOutboxGauges();
  const stopMetrics = startMetricsServer(config.metricsPort, 'outbox-worker');

  let stopping = false;
  const stop = () => {
    stopping = true;
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);

  console.log(
    `[outbox-worker] démarré (lot ${config.outboxBatchSize}, pause ${config.outboxPollIntervalMs} ms, ` +
      `${config.retryMaxAttempts} tentatives, backoff ${config.retryBackoffBaseMs} ms × 2^n)`,
  );

  while (!stopping) {
    try {
      const r = await processBatch();
      if (r.claimed > 0) {
        console.log(`[outbox-worker] lot : ${r.sent} envoyé(s), ${r.retried} à retenter, ${r.failed} failed`);
      }
      // Lot plein : il reste probablement du travail, on enchaîne sans pause.
      if (r.claimed < config.outboxBatchSize) await sleep(config.outboxPollIntervalMs);
    } catch (err) {
      // Ex. PostgreSQL indisponible : on réessaie au tour suivant.
      console.error('[outbox-worker] erreur :', (err as Error).message);
      await sleep(config.outboxPollIntervalMs);
    }
  }

  console.log('[outbox-worker] arrêt');
  await stopMetrics();
  await closeDb();
}
