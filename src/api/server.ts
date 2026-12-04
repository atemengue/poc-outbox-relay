// API : POST /webhooks/payment.
//   200 {"status":"recorded"}  paiement enregistré (même si le courriel échoue en A)
//   400                        body invalide
//   409                        paymentId déjà enregistré

import { createServer } from 'node:http';
import { config } from '../config.js';
import { closeDb } from '../db.js';
import { getDeliveryStrategy } from '../delivery/index.js';
import { FAULT_AFTER_COMMIT, parsePayment, recordPayment, ValidationError } from '../domain/payment.js';
import { registerFault } from '../fault.js';
import { HttpError, readJson, sendJson } from '../http.js';
import { handleMetrics, initMetrics, webhookDuration, webhookRequests } from '../metrics.js';

const PG_UNIQUE_VIOLATION = '23505';

export async function startApi(): Promise<void> {
  // Résolue au démarrage : un mode non implémenté arrête le processus tout de suite.
  const delivery = getDeliveryStrategy(config.deliveryMode);
  await delivery.start?.();
  registerFault(FAULT_AFTER_COMMIT, 'FAULT_API_CRASH_AFTER_COMMIT');
  initMetrics('api');
  webhookRequests();
  webhookDuration();

  const server = createServer((req, res) => {
    const route = `${req.method} ${(req.url ?? '/').split('?')[0]}`;
    if (handleMetrics(req, res)) return;
    if (route === 'POST /webhooks/payment') {
      const end = webhookDuration().startTimer();
      res.once('finish', () => {
        end();
        webhookRequests().inc({ status: String(res.statusCode) });
      });
    }

    (async () => {
      if (route === 'GET /health') return sendJson(res, 200, { status: 'ok' });
      if (route !== 'POST /webhooks/payment') {
        return sendJson(res, 404, { error: `route inconnue : ${route}` });
      }
      const payment = parsePayment(await readJson(req));
      await recordPayment(payment, delivery);
      sendJson(res, 200, { status: 'recorded', paymentId: payment.id });
    })().catch((err: unknown) => {
      if (res.headersSent) return;
      if (err instanceof ValidationError) return sendJson(res, 400, { error: err.message });
      if (err instanceof HttpError) return sendJson(res, err.status, { error: err.message });
      if ((err as { code?: string }).code === PG_UNIQUE_VIOLATION) {
        return sendJson(res, 409, { error: 'paymentId déjà enregistré' });
      }
      console.error('[api]', err);
      sendJson(res, 500, { error: 'erreur interne' });
    });
  });

  await new Promise<void>((resolve) => server.listen(config.apiPort, resolve));
  console.log(`[api] écoute sur :${config.apiPort} (DELIVERY_MODE=${config.deliveryMode})`);

  const stop = () =>
    server.close(() => {
      void Promise.allSettled([delivery.stop?.(), closeDb()]).finally(() => process.exit(0));
    });
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}
