// Config A (baseline) : après le commit, appel direct au tiers.
// Aucun retry, et l'erreur est avalée : si le tiers est en panne, le courriel
// est perdu SANS TRACE. Cette faiblesse est voulue (point de comparaison) :
// ne pas la corriger.
//
// L'appel est attendu avant de répondre au webhook (décision du 2026-11-28) :
// la latence du tiers est donc comptée dans celle du webhook.

import { randomUUID } from 'node:crypto';
import { sendMail } from '../mail/client.js';
import { CONFIRMATION_EMAIL, confirmationPayload, type DeliveryStrategy } from '../domain/payment.js';

export const fireAndForget: DeliveryStrategy = {
  async inTransaction() {},

  async afterCommit(payment) {
    try {
      await sendMail({
        messageId: randomUUID(),
        paymentId: payment.id,
        type: CONFIRMATION_EMAIL,
        payload: confirmationPayload(payment),
      });
    } catch {
      // Échec silencieux, voulu.
    }
  },
};
