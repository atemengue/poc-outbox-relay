// Config D : côté API, exactement comme B. La ligne outbox est écrite dans
// la transaction du paiement. Ensuite, le relay (src/relay/relay.ts) la publie
// dans BullMQ et le worker BullMQ l'envoie (src/worker/bull-worker.ts).

import type { DeliveryStrategy } from '../domain/payment.js';
import { insertOutbox } from './outbox.js';

export const outboxRelayBullmq: DeliveryStrategy = {
  inTransaction: insertOutbox,
  async afterCommit() {},
};
