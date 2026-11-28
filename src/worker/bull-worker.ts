// Worker BullMQ (configs C et D) : consomme la file `mail` et envoie au tiers.
// Un envoi qui échoue lève une erreur : BullMQ retente selon mailJobOptions()
// (même politique que B), puis passe le job en `failed`.
//
// Config D (idempotence, marquage `sent` de l'outbox) : étape 6.

import { Worker } from 'bullmq';
import { config } from '../config.js';
import { sendMail } from '../mail/client.js';
import { createWorkerConnection, MAIL_QUEUE, type MailJobData } from '../queue.js';

export async function startBullWorker(): Promise<void> {
  if (config.deliveryMode !== 'bullmq') {
    throw new Error(`ROLE=bull-worker : DELIVERY_MODE=${config.deliveryMode} pas encore pris en charge (C seulement)`);
  }

  const connection = createWorkerConnection();
  connection.on('error', (err) => console.error('[bull-worker] redis :', err.message));

  const worker = new Worker<MailJobData>(
    MAIL_QUEUE,
    async (job) => {
      await sendMail(job.data);
    },
    { connection, concurrency: config.bullConcurrency },
  );

  worker.on('error', (err) => console.error('[bull-worker] erreur :', err.message));
  worker.on('failed', (job, err) => {
    // Appelé à chaque échec ; seul le dernier rend le job définitivement failed.
    if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) {
      console.warn(`[bull-worker] ${job.data.messageId} failed après ${job.attemptsMade} tentative(s) : ${err.message}`);
    }
  });

  console.log(
    `[bull-worker] démarré (concurrence ${config.bullConcurrency}, ` +
      `${config.retryMaxAttempts} tentatives, backoff ${config.retryBackoffBaseMs} ms × 2^n)`,
  );

  const stop = async () => {
    console.log('[bull-worker] arrêt');
    await worker.close(); // attend la fin des jobs en cours
    await connection.quit().catch(() => {});
    process.exit(0);
  };
  process.once('SIGINT', () => void stop());
  process.once('SIGTERM', () => void stop());
}
