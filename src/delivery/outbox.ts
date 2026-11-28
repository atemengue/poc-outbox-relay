// Config B : l'intention d'envoyer est écrite dans `outbox`, dans la MÊME
// transaction que le paiement. Rien n'est envoyé ici : le worker outbox
// (src/worker/outbox-worker.ts) lit les lignes `pending` et les envoie.
// Voir docs/POURQUOI_OUTBOX.md.

import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import {
  CONFIRMATION_EMAIL,
  confirmationPayload,
  type DeliveryStrategy,
  type Payment,
} from '../domain/payment.js';

/** Insère la ligne outbox du courriel de confirmation. Réutilisé par la config D. */
export async function insertOutbox(client: pg.PoolClient, payment: Payment): Promise<void> {
  await client.query(
    'INSERT INTO outbox (id, aggregate_id, type, payload) VALUES ($1, $2, $3, $4)',
    [randomUUID(), payment.id, CONFIRMATION_EMAIL, confirmationPayload(payment)],
  );
}

export const outbox: DeliveryStrategy = {
  inTransaction: insertOutbox,
  async afterCommit() {},
};
