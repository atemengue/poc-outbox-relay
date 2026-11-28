// File BullMQ partagée par les configs C et D : nom, connexions, options.
//
// Deux connexions ioredis aux options EXPLICITES (point de vigilance de
// CLAUDE.md) :
// - producteur (API en C, relay en D) : enableOfflineQueue = false.
//   Redis coupé → queue.add() échoue TOUT DE SUITE au lieu d'attendre la
//   reconnexion (décision du 2026-11-28).
// - worker : maxRetriesPerRequest = null, exigé par BullMQ pour ses
//   commandes bloquantes ; le worker attend donc que Redis revienne.

import { Redis } from 'ioredis';
import { Queue, type JobsOptions } from 'bullmq';
import { config } from './config.js';

export const MAIL_QUEUE = 'mail';

/** Données d'un job : le message à envoyer au tiers. */
export interface MailJobData {
  messageId: string;
  paymentId: string;
  type: string;
  payload: Record<string, unknown>;
}

export function createProducerConnection(): Redis {
  return new Redis(config.redisUrl, {
    enableOfflineQueue: false,
    // Une commande déjà partie quand Redis tombe échoue au lieu d'être rejouée.
    maxRetriesPerRequest: 0,
  });
}

export function createWorkerConnection(): Redis {
  return new Redis(config.redisUrl, { maxRetriesPerRequest: null });
}

/**
 * Options des jobs : même politique de retry que le worker B (src/worker/retry.ts).
 * BullMQ : attempts = nombre TOTAL de tentatives ; backoff exponentiel
 * = base × 2^(échecs - 1), la même formule que backoffDelayMs.
 *
 * Rétention (décision du 2026-11-28) : les BULL_KEEP_JOBS derniers jobs
 * terminés et échoués restent dans Redis. La déduplication par jobId (D) ne
 * vaut que pour un job encore présent : au-delà, seule l'idempotence du
 * worker évite un doublon.
 */
export function mailJobOptions(): JobsOptions {
  return {
    attempts: config.retryMaxAttempts,
    backoff: { type: 'exponential', delay: config.retryBackoffBaseMs },
    removeOnComplete: config.bullKeepJobs === 0 ? true : config.bullKeepJobs,
    removeOnFail: config.bullKeepJobs === 0 ? true : config.bullKeepJobs,
  };
}

/**
 * Ouvre la file côté producteur et attend que Redis soit prêt.
 * Échoue si Redis est injoignable au démarrage : le processus s'arrête avec
 * un message clair plutôt que de démarrer dans un état où tout add() échoue.
 */
export interface MailQueueHandle {
  queue: Queue<MailJobData>;
  /** Ferme la file ET la connexion : BullMQ ne ferme pas une connexion fournie. */
  close(): Promise<void>;
}

export async function openMailQueue(owner: string): Promise<MailQueueHandle> {
  const connection = createProducerConnection();
  // Sans listener, une erreur de connexion ferait planter le processus.
  connection.on('error', (err) => console.error(`[${owner}] redis :`, err.message));
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Redis injoignable (${config.redisUrl})`)), 5000);
    connection.once('ready', () => {
      clearTimeout(timer);
      resolve();
    });
  });
  const queue = new Queue<MailJobData>(MAIL_QUEUE, { connection });
  queue.on('error', (err) => console.error(`[${owner}] queue :`, err.message));
  await queue.waitUntilReady();
  return {
    queue,
    async close() {
      await queue.close();
      await connection.quit().catch(() => connection.disconnect());
    },
  };
}
