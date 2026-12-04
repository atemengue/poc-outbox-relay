// Client HTTP vers le service tiers de courriel (contrat : POST /send).
// Toute réponse hors 2xx, erreur réseau ou dépassement du timeout lève
// une MailError : c'est à l'appelant (la stratégie de livraison) de décider
// quoi en faire (avaler en A, retenter en B/C/D).

import { config } from '../config.js';

export interface MailMessage {
  messageId: string;
  paymentId: string;
  type: string;
  payload: Record<string, unknown>;
}

export class MailError extends Error {
  constructor(
    message: string,
    /** Nature de l'échec (sert aux métriques, D77). */
    readonly reason: 'http' | 'timeout' | 'network',
    /** Code HTTP reçu, absent pour une erreur réseau ou un timeout. */
    readonly status?: number,
  ) {
    super(message);
  }
}

export async function sendMail(message: MailMessage): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`${config.mailUrl}/send`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(message),
      signal: AbortSignal.timeout(config.mailTimeoutMs),
    });
  } catch (err) {
    const timedOut = err instanceof Error && err.name === 'TimeoutError';
    throw new MailError(
      timedOut
        ? `timeout après ${config.mailTimeoutMs} ms`
        : `erreur réseau : ${err instanceof Error ? err.message : String(err)}`,
      timedOut ? 'timeout' : 'network',
    );
  }
  // Vider le body pour libérer la connexion (keep-alive).
  await res.arrayBuffer().catch(() => {});
  if (!res.ok) throw new MailError(`HTTP ${res.status}`, 'http', res.status);
}
