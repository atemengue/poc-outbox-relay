// Relay de la config D : outbox (PostgreSQL) → file BullMQ (Redis).
//
// Un tour = une transaction :
//   BEGIN
//   SELECT … WHERE status = 'pending' ORDER BY created_at
//            LIMIT batch FOR UPDATE SKIP LOCKED
//   queue.add(…, { jobId: outbox.id }) pour chaque ligne
//   UPDATE … SET status = 'published', published_at = now()
//   COMMIT
//
// Redis indisponible : queue.add() échoue tout de suite (enableOfflineQueue
// = false), la transaction est annulée, les lignes restent `pending` et sont
// reprises au tour suivant. C'est ce que D apporte par rapport à C.
//
// Crash entre queue.add() et COMMIT (E06) : les lignes restent `pending` et
// seront republiées avec le même jobId. BullMQ ignore un jobId déjà présent ;
// si le job a déjà quitté Redis (rétention), c'est l'idempotence du worker
// qui évite le doublon.
//
// Décision du 2026-11-28 : le relay ne lit que `pending`. Une ligne
// `published` dont le job a disparu de Redis n'est pas reprise (E04 se joue
// avec et sans AOF).

import { config } from '../config.js';
import { closeDb, withTransaction } from '../db.js';
import { createProducerConnection, mailJobOptions, openMailQueue, type MailJobData } from '../queue.js';
import type { Queue } from 'bullmq';
import { crashIfArmed, registerFault } from '../fault.js';
import { initMetrics, relayBatchDuration, relayBatches, relayPublished, startMetricsServer } from '../metrics.js';
import { registerOrphanGauge, registerOutboxGauges } from '../metrics-sources.js';

interface OutboxRow {
  id: string;
  aggregate_id: string;
  type: string;
  payload: Record<string, unknown>;
}

// Injection de panne pour E06 (src/fault.ts) : une fois armé
// (FAULT_RELAY_CRASH_AFTER_ADD=1 ou SIGUSR2), le processus s'arrête net après
// les queue.add() du prochain lot non vide, AVANT le COMMIT qui marque `published`.
const FAULT = 'relay-crash-after-add';

async function publishBatch(queue: Queue<MailJobData>): Promise<number> {
  return withTransaction(async (client) => {
    const { rows } = await client.query<OutboxRow>(
      `SELECT id, aggregate_id, type, payload
         FROM outbox
        WHERE status = 'pending'
        ORDER BY created_at
        LIMIT $1
        FOR UPDATE SKIP LOCKED`,
      [config.relayBatchSize],
    );
    if (rows.length === 0) return 0;

    for (const row of rows) {
      const data: MailJobData = {
        messageId: row.id,
        paymentId: row.aggregate_id,
        type: row.type,
        payload: row.payload,
      };
      await queue.add(row.type, data, { ...mailJobOptions(), jobId: row.id });
    }

    crashIfArmed(FAULT, `après ${rows.length} add(), avant COMMIT`);

    await client.query(
      "UPDATE outbox SET status = 'published', published_at = now() WHERE id = ANY($1::uuid[])",
      [rows.map((r) => r.id)],
    );
    return rows.length;
  });
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function startRelay(): Promise<void> {
  if (config.deliveryMode !== 'outbox_relay_bullmq') {
    throw new Error(`ROLE=relay ne sert qu'en DELIVERY_MODE=outbox_relay_bullmq (actuel : ${config.deliveryMode})`);
  }

  registerFault(FAULT, 'FAULT_RELAY_CRASH_AFTER_ADD');
  const handle = await openMailQueue('relay');
  initMetrics('relay');
  relayBatches();
  relayPublished();
  relayBatchDuration();
  registerOutboxGauges();
  // Connexion dédiée aux métriques (producteur : échoue vite si Redis est coupé).
  const metricsRedis = createProducerConnection();
  metricsRedis.on('error', () => {});
  registerOrphanGauge(handle.queue, metricsRedis);
  const stopMetrics = startMetricsServer(config.metricsPort, 'relay');

  let stopping = false;
  process.once('SIGINT', () => (stopping = true));
  process.once('SIGTERM', () => (stopping = true));

  console.log(`[relay] démarré (lot ${config.relayBatchSize}, pause ${config.relayPollIntervalMs} ms)`);

  while (!stopping) {
    const end = relayBatchDuration().startTimer();
    try {
      const n = await publishBatch(handle.queue);
      if (n > 0) {
        end();
        relayBatches().inc({ outcome: 'publie' });
        relayPublished().inc(n);
        console.log(`[relay] ${n} ligne(s) publiée(s)`);
      } else {
        relayBatches().inc({ outcome: 'vide' });
      }
      if (n < config.relayBatchSize) await sleep(config.relayPollIntervalMs);
    } catch (err) {
      // Redis ou PostgreSQL indisponible : le lot est annulé, on réessaie.
      relayBatches().inc({ outcome: 'annule' });
      console.error('[relay] lot annulé :', (err as Error).message);
      await sleep(config.relayPollIntervalMs);
    }
  }

  console.log('[relay] arrêt');
  await stopMetrics();
  metricsRedis.disconnect();
  await handle.close();
  await closeDb();
}
