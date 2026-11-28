// Point d'entrée unique : ROLE choisit le processus à démarrer.
// Chaque rôle est importé à la demande pour ne charger que ce qu'il utilise.

import { config } from './config.js';

async function start(): Promise<void> {
  // Sur stderr pour garder stdout propre (ROLE=reconcile -- --json).
  console.error(`[main] ROLE=${config.role} DELIVERY_MODE=${config.deliveryMode}`);

  switch (config.role) {
    case 'mock-mail': {
      const { startMockMail } = await import('./mock-mail/server.js');
      return startMockMail(config.mockMailPort);
    }
    case 'api': {
      const { startApi } = await import('./api/server.js');
      return startApi();
    }
    case 'reconcile': {
      const { runReconcile } = await import('./analysis/reconcile.js');
      return runReconcile(process.argv.slice(2));
    }
    case 'outbox-worker': {
      const { startOutboxWorker } = await import('./worker/outbox-worker.js');
      return startOutboxWorker();
    }
    case 'bull-worker': {
      const { startBullWorker } = await import('./worker/bull-worker.js');
      return startBullWorker();
    }
    case 'relay': {
      const { startRelay } = await import('./relay/relay.js');
      return startRelay();
    }
  }
}

start().catch((err: unknown) => {
  console.error('[main]', err instanceof Error ? err.message : err);
  process.exit(1);
});
