// Observabilité (D77) : métriques Prometheus de chaque processus (prom-client).
//
// - API et mock-mail : GET /metrics sur leur port HTTP.
// - Workers et relay : petit serveur HTTP dédié sur METRICS_PORT (défaut 9464).
//
// Les jauges qui interrogent PostgreSQL ou Redis (outbox, file BullMQ) sont
// calculées AU MOMENT DE LA COLLECTE (fonction collect de prom-client) : sans
// Prometheus qui collecte (pendant les runs officiels), elles ne coûtent rien.
//
// Config A : aucune métrique d'envoi, voulu (D78). Son courriel reste perdu
// sans trace ; seules les métriques génériques (Node, webhooks) existent.

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import client from 'prom-client';
import { MailError, sendMail, type MailMessage } from './mail/client.js';

export const registry = client.register;

/** Crée une métrique à la première utilisation : chaque processus n'expose que les siennes. */
function lazy<T>(make: () => T): () => T {
  let m: T | undefined;
  return () => (m ??= make());
}

let defaultsOn = false;
/** Métriques Node par défaut (mémoire, CPU, boucle d'événements), préfixées par le rôle. */
export function initMetrics(role: string): void {
  if (defaultsOn) return;
  defaultsOn = true;
  registry.setDefaultLabels({ role });
  client.collectDefaultMetrics({ register: registry });
  collectErrors(); // créé avant toute collecte, sinon il n'apparaît qu'à la suivante
}

/** Répond à GET /metrics. Renvoie false si la route ne correspond pas. */
export function handleMetrics(req: IncomingMessage, res: ServerResponse): boolean {
  if (req.method !== 'GET' || (req.url ?? '').split('?')[0] !== '/metrics') return false;
  registry
    .metrics()
    .then((body) => {
      res.writeHead(200, { 'content-type': registry.contentType });
      res.end(body);
    })
    .catch((err: Error) => {
      res.writeHead(500, { 'content-type': 'text/plain' });
      res.end(err.message);
    });
  return true;
}

/** Serveur /metrics pour les processus sans HTTP (workers, relay). */
export function startMetricsServer(port: number, owner: string): () => Promise<void> {
  const server = createServer((req, res) => {
    if (!handleMetrics(req, res)) {
      res.writeHead(404);
      res.end();
    }
  });
  server.on('error', (err) => console.error(`[${owner}] serveur /metrics :`, err.message));
  server.listen(port, () => console.log(`[${owner}] /metrics sur :${port}`));
  return () => new Promise<void>((resolve) => server.close(() => resolve()));
}

// ── API ─────────────────────────────────────────────────────────────────

export const webhookRequests = lazy(() =>
  new client.Counter({
    name: 'poc_webhook_requests_total',
    help: 'Webhooks de paiement reçus, par code HTTP de réponse',
    labelNames: ['status'] as const,
  }),
);

export const webhookDuration = lazy(() =>
  new client.Histogram({
    name: 'poc_webhook_duration_seconds',
    help: 'Durée de traitement d\'un webhook de paiement',
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5],
  }),
);

/** C : queue.add() en échec, donc courriel perdu (faiblesse voulue, désormais visible). */
export const queueAddFailures = lazy(() =>
  new client.Counter({
    name: 'poc_queue_add_failures_total',
    help: 'C : queue.add() en échec après le commit (courriel perdu)',
  }),
);

// ── Envois au tiers (workers B, C, D) ───────────────────────────────────

export const mailSends = lazy(() =>
  new client.Counter({
    name: 'poc_mail_send_total',
    help: 'Envois au tiers par les workers, par résultat (ok, http_503, http_429, http_autre, timeout, reseau)',
    labelNames: ['result'] as const,
  }),
);

export const mailSendDuration = lazy(() =>
  new client.Histogram({
    name: 'poc_mail_send_duration_seconds',
    help: 'Durée d\'un appel au tiers, par résultat',
    labelNames: ['result'] as const,
    buckets: [0.01, 0.025, 0.05, 0.1, 0.2, 0.3, 0.5, 1, 2],
  }),
);

function sendResult(err: unknown): string {
  if (!(err instanceof MailError)) return 'reseau';
  if (err.reason === 'timeout') return 'timeout';
  if (err.reason === 'network') return 'reseau';
  return err.status === 503 || err.status === 429 ? `http_${err.status}` : 'http_autre';
}

/** Expose les métriques d'envoi à 0 dès le démarrage d'un worker. */
export function initSendMetrics(): void {
  mailSends();
  mailSendDuration();
}

/** sendMail instrumenté : utilisé par les workers B, C et D, jamais par A (D78). */
export async function sendMailObserved(message: MailMessage): Promise<void> {
  const end = mailSendDuration().startTimer();
  try {
    await sendMail(message);
    mailSends().inc({ result: 'ok' });
    end({ result: 'ok' });
  } catch (err) {
    const result = sendResult(err);
    mailSends().inc({ result });
    end({ result });
    throw err;
  }
}

// ── Relay (D) ───────────────────────────────────────────────────────────

export const relayBatches = lazy(() =>
  new client.Counter({
    name: 'poc_relay_batches_total',
    help: 'D : lots du relay, par issue (publie, vide, annule)',
    labelNames: ['outcome'] as const,
  }),
);

export const relayPublished = lazy(() =>
  new client.Counter({
    name: 'poc_relay_published_total',
    help: 'D : lignes outbox publiées dans BullMQ (passées published)',
  }),
);

export const relayBatchDuration = lazy(() =>
  new client.Histogram({
    name: 'poc_relay_batch_duration_seconds',
    help: 'D : durée d\'un lot non vide du relay (SELECT, add(), UPDATE, COMMIT)',
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1],
  }),
);

// ── Jauges calculées à la collecte ──────────────────────────────────────

/** Enregistre une jauge dont la valeur est lue à chaque collecte. */
export function collectedGauge<L extends string>(opts: {
  name: string;
  help: string;
  labelNames?: readonly L[];
  collect: (g: client.Gauge<L>) => Promise<void>;
}): void {
  new client.Gauge<L>({
    name: opts.name,
    help: opts.help,
    labelNames: (opts.labelNames ?? []) as L[],
    async collect() {
      try {
        await opts.collect(this);
      } catch {
        // Source injoignable (PostgreSQL, Redis) : la jauge garde sa dernière
        // valeur ; poc_metrics_collect_errors_total le signale.
        collectErrors().inc({ gauge: opts.name });
      }
    },
  });
}

export const collectErrors = lazy(() =>
  new client.Counter({
    name: 'poc_metrics_collect_errors_total',
    help: 'Échecs de lecture d\'une jauge à la collecte (source injoignable)',
    labelNames: ['gauge'] as const,
  }),
);
