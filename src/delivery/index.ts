// Choix de la stratégie de livraison selon DELIVERY_MODE.

import type { DeliveryMode } from '../config.js';
import type { DeliveryStrategy } from '../domain/payment.js';
import { fireAndForget } from './fire-and-forget.js';
import { bullmq } from './bullmq.js';
import { outbox } from './outbox.js';
import { outboxRelayBullmq } from './outbox-relay-bullmq.js';

export function getDeliveryStrategy(mode: DeliveryMode): DeliveryStrategy {
  switch (mode) {
    case 'fire_and_forget':
      return fireAndForget;
    case 'outbox':
      return outbox;
    case 'bullmq':
      return bullmq;
    case 'outbox_relay_bullmq':
      return outboxRelayBullmq;
  }
}
