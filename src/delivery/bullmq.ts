// Config C : après le commit, queue.add() dans BullMQ, qui gère retry et
// backoff (src/worker/bull-worker.ts).
//
// Faiblesse voulue : si Redis est indisponible au moment du queue.add(), le
// paiement est déjà commité et le courriel est PERDU. L'erreur est logguée
// (échec immédiat, décision du 2026-11-28) mais le webhook répond 200 : ne pas
// corriger, c'est ce que la config D doit résoudre.

import { randomUUID } from 'node:crypto';
import type { Queue } from 'bullmq';
import { CONFIRMATION_EMAIL, confirmationPayload, type DeliveryStrategy } from '../domain/payment.js';
import { openMailQueue, mailJobOptions, type MailJobData } from '../queue.js';

let queue: Queue<MailJobData> | undefined;

export const bullmq: DeliveryStrategy = {
  // La connexion doit être prête AVANT le premier add() : avec
  // enableOfflineQueue = false, une connexion encore en cours d'ouverture
  // ferait échouer l'initialisation de BullMQ, et tous les add() suivants.
  async start() {
    queue = await openMailQueue('api');
  },

  async stop() {
    await queue?.close();
  },

  async inTransaction() {},

  async afterCommit(payment) {
    const data: MailJobData = {
      messageId: randomUUID(),
      paymentId: payment.id,
      type: CONFIRMATION_EMAIL,
      payload: confirmationPayload(payment),
    };
    try {
      if (!queue) throw new Error('file non initialisée (start() non appelé)');
      await queue.add(CONFIRMATION_EMAIL, data, mailJobOptions());
    } catch (err) {
      console.error(`[api] queue.add échoué, courriel perdu (paiement ${payment.id}) :`, (err as Error).message);
    }
  },
};
