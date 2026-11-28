// Transaction métier : enregistrer le paiement (ce qui ouvre l'accès au cours).
// Le mécanisme de livraison du courriel est injecté : c'est la seule partie
// qui change entre les configurations A, B, C et D.

import type pg from 'pg';
import { withTransaction } from '../db.js';
import { crashIfArmed } from '../fault.js';
import { isObject, isUuid } from '../http.js';

export interface Payment {
  id: string;
  userId: string;
  courseId: string;
  amountCents: number;
}

export interface DeliveryStrategy {
  /** Facultatif : ouvrir les connexions avant que l'API accepte des requêtes (C). */
  start?(): Promise<void>;
  /** Facultatif : fermer ces connexions à l'arrêt. */
  stop?(): Promise<void>;
  /** Dans la transaction du paiement : écrire l'outbox (B, D), ou rien (A, C). */
  inTransaction(client: pg.PoolClient, payment: Payment): Promise<void>;
  /** Après le COMMIT : appel direct (A), queue.add (C), ou rien (B, D). */
  afterCommit(payment: Payment): Promise<void>;
}

export class ValidationError extends Error {}

/** Valide le body du webhook. Les UUID sont normalisés en minuscules. */
export function parsePayment(body: unknown): Payment {
  if (!isObject(body)) throw new ValidationError('body JSON objet attendu');
  const { paymentId, userId, courseId, amountCents } = body;
  if (!isUuid(paymentId)) throw new ValidationError('paymentId : UUID attendu');
  if (!isUuid(userId)) throw new ValidationError('userId : UUID attendu');
  if (!isUuid(courseId)) throw new ValidationError('courseId : UUID attendu');
  if (typeof amountCents !== 'number' || !Number.isInteger(amountCents) || amountCents <= 0) {
    throw new ValidationError('amountCents : entier > 0 attendu');
  }
  return {
    id: paymentId.toLowerCase(),
    userId: userId.toLowerCase(),
    courseId: courseId.toLowerCase(),
    amountCents,
  };
}

/** Point de panne E03 : entre le COMMIT du paiement et afterCommit(). */
export const FAULT_AFTER_COMMIT = 'api-crash-after-commit';

export async function recordPayment(payment: Payment, delivery: DeliveryStrategy): Promise<void> {
  await withTransaction(async (client) => {
    await client.query(
      'INSERT INTO payments (id, user_id, course_id, amount_cents) VALUES ($1, $2, $3, $4)',
      [payment.id, payment.userId, payment.courseId, payment.amountCents],
    );
    await delivery.inTransaction(client, payment);
  });
  // E03 : un crash ici perd l'envoi en A et le queue.add() en C ; en B et D,
  // la ligne outbox est déjà commitée.
  crashIfArmed(FAULT_AFTER_COMMIT, `après le COMMIT du paiement ${payment.id}`);
  await delivery.afterCommit(payment);
}

export const CONFIRMATION_EMAIL = 'payment_confirmation_email';

/** Contenu du courriel de confirmation, identique dans toutes les configs. */
export function confirmationPayload(payment: Payment): Record<string, unknown> {
  return { userId: payment.userId, courseId: payment.courseId, amountCents: payment.amountCents };
}
