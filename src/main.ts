// Point d'entrée unique : ROLE choisit le processus à démarrer.
// Chaque rôle est importé à la demande pour ne charger que ce qu'il utilise.

import { config } from './config.js';

async function start(): Promise<void> {
  console.log(`[main] ROLE=${config.role} DELIVERY_MODE=${config.deliveryMode}`);

  switch (config.role) {
    case 'mock-mail': {
      const { startMockMail } = await import('./mock-mail/server.js');
      return startMockMail(config.mockMailPort);
    }
    case 'api':
    case 'relay':
    case 'outbox-worker':
    case 'bull-worker':
      throw new Error(`ROLE=${config.role} pas encore implémenté`);
  }
}

start().catch((err: unknown) => {
  console.error('[main]', err instanceof Error ? err.message : err);
  process.exit(1);
});
