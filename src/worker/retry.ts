// Politique de retry commune à B, C et D (décision du 2026-11-28), pour que
// les configurations restent comparables : même nombre de tentatives, même
// backoff exponentiel que BullMQ (`{ type: 'exponential', delay: base }`).

import { config } from '../config.js';

/**
 * Délai avant la prochaine tentative, après `failures` échecs (>= 1).
 * failures = 1 → base, 2 → 2 × base, 3 → 4 × base…
 */
export function backoffDelayMs(failures: number): number {
  return config.retryBackoffBaseMs * 2 ** (failures - 1);
}

/** Vrai si `failures` échecs épuisent les tentatives : la ligne passe `failed`. */
export function isExhausted(failures: number): boolean {
  return failures >= config.retryMaxAttempts;
}
