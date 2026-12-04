// Worker BullMQ (configs C et D) : consomme la file `mail` et envoie au tiers.
// Un envoi qui échoue lève une erreur : BullMQ retente selon mailJobOptions()
// (même politique que B), puis passe le job en `failed`.
//
// En D, le worker tient aussi l'outbox à jour :
//   succès        → outbox `sent`
//   chaque échec  → outbox.attempts = échecs ; dernier échec → `failed`
// et, si IDEMPOTENCY=on, il saute un message déjà présent dans
// processed_messages, puis l'y inscrit après l'envoi (même transaction que
// le passage à `sent`).
//
// Reste « au moins une fois » : un crash entre l'envoi et cette transaction
// fait renvoyer le message (point de vigilance de CLAUDE.md).

import { Worker, type Job } from 'bullmq';
import { config } from '../config.js';
import { closeDb, pool, withTransaction } from '../db.js';
import { initMetrics, initSendMetrics, sendMailObserved, startMetricsServer } from '../metrics.js';
import { registerQueueGauges } from '../metrics-sources.js';
import { createWorkerConnection, MAIL_QUEUE, openMailQueue, type MailJobData } from '../queue.js';

const isD = () => config.deliveryMode === 'outbox_relay_bullmq';

async function alreadyProcessed(messageId: string): Promise<boolean> {
  const { rowCount } = await pool.query('SELECT 1 FROM processed_messages WHERE message_id = $1', [messageId]);
  return (rowCount ?? 0) > 0;
}

async function markSent(messageId: string): Promise<void> {
  await withTransaction(async (client) => {
    if (config.idempotency) {
      await client.query(
        'INSERT INTO processed_messages (message_id) VALUES ($1) ON CONFLICT DO NOTHING',
        [messageId],
      );
    }
    await client.query("UPDATE outbox SET status = 'sent', sent_at = now() WHERE id = $1", [messageId]);
  });
}

async function processJob(job: Job<MailJobData>): Promise<void> {
  if (!isD()) {
    await sendMailObserved(job.data);
    return;
  }
  if (config.idempotency && (await alreadyProcessed(job.data.messageId))) {
    console.log(`[bull-worker] ${job.data.messageId} déjà traité : envoi sauté (idempotence)`);
    await markSent(job.data.messageId);
    return;
  }
  await sendMailObserved(job.data);
  await markSent(job.data.messageId);
}

async function recordFailure(job: Job<MailJobData>, final: boolean): Promise<void> {
  await pool.query(
    `UPDATE outbox SET attempts = $2, status = CASE WHEN $3 THEN 'failed' ELSE status END WHERE id = $1`,
    [job.data.messageId, job.attemptsMade, final],
  );
}

export async function startBullWorker(): Promise<void> {
  if (config.deliveryMode !== 'bullmq' && !isD()) {
    throw new Error(`ROLE=bull-worker ne sert qu'en DELIVERY_MODE=bullmq ou outbox_relay_bullmq (actuel : ${config.deliveryMode})`);
  }

  // Observabilité (D77) : /metrics, et une file « lecture seule » (connexion
  // producteur : échoue vite si Redis est coupé) pour compter les jobs.
  initMetrics('bull-worker');
  initSendMetrics();
  const metricsQueue = await openMailQueue('bull-worker');
  registerQueueGauges(metricsQueue.queue);
  const stopMetrics = startMetricsServer(config.metricsPort, 'bull-worker');

  const connection = createWorkerConnection();
  connection.on('error', (err) => console.error('[bull-worker] redis :', err.message));

  const worker = new Worker<MailJobData>(MAIL_QUEUE, processJob, {
    connection,
    concurrency: config.bullConcurrency,
  });

  worker.on('error', (err) => console.error('[bull-worker] erreur :', err.message));
  worker.on('failed', (job, err) => {
    if (!job) return;
    // Appelé à chaque échec ; seul le dernier rend le job définitivement failed.
    const final = job.attemptsMade >= (job.opts.attempts ?? 1);
    if (final) {
      console.warn(`[bull-worker] ${job.data.messageId} failed après ${job.attemptsMade} tentative(s) : ${err.message}`);
    }
    if (isD()) {
      recordFailure(job, final).catch((e: Error) => console.error('[bull-worker] maj outbox :', e.message));
    }
  });

  console.log(
    `[bull-worker] démarré (${config.deliveryMode}, concurrence ${config.bullConcurrency}, ` +
      `${config.retryMaxAttempts} tentatives, backoff ${config.retryBackoffBaseMs} ms × 2^n` +
      (isD() ? `, idempotence ${config.idempotency ? 'on' : 'off'})` : ')'),
  );

  const stop = async () => {
    console.log('[bull-worker] arrêt');
    await worker.close(); // attend la fin des jobs en cours
    await connection.quit().catch(() => {});
    await stopMetrics();
    await metricsQueue.close().catch(() => {});
    await closeDb();
    process.exit(0);
  };
  process.once('SIGINT', () => void stop());
  process.once('SIGTERM', () => void stop());
}
