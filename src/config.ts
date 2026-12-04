// Variables d'environnement, validées une seule fois au démarrage.
// Une valeur manquante ou invalide arrête le processus avec un message clair.

export const DELIVERY_MODES = [
  'fire_and_forget',
  'outbox',
  'bullmq',
  'outbox_relay_bullmq',
] as const;
export type DeliveryMode = (typeof DELIVERY_MODES)[number];

export const ROLES = [
  'api',
  'mock-mail',
  'relay',
  'outbox-worker',
  'bull-worker',
  'reconcile',
] as const;
export type Role = (typeof ROLES)[number];

export interface Config {
  role: Role;
  deliveryMode: DeliveryMode;
  databaseUrl: string;
  redisUrl: string;
  mailUrl: string;
  /** Timeout de l'appel au tiers. Valeur provisoire, à calibrer. */
  mailTimeoutMs: number;
  /** Worker B : pause entre deux lectures de l'outbox quand il n'y a rien à faire. Provisoire. */
  outboxPollIntervalMs: number;
  /** Worker B : lignes verrouillées et envoyées par transaction. Provisoire. */
  outboxBatchSize: number;
  /** Tentatives au total avant `failed` (B, C, D). Provisoire. */
  retryMaxAttempts: number;
  /** Délai avant le 2e essai ; doublé à chaque échec (B, C, D). Provisoire. */
  retryBackoffBaseMs: number;
  /** Worker BullMQ (C, D) : jobs traités en parallèle par processus. Provisoire. */
  bullConcurrency: number;
  /** Jobs terminés (et échoués) conservés dans Redis (C, D). 0 = supprimés tout de suite. Provisoire. */
  bullKeepJobs: number;
  /** Relay D : pause entre deux lectures de l'outbox quand il n'y a rien à faire. Provisoire. */
  relayPollIntervalMs: number;
  /** Relay D : lignes publiées par transaction. Provisoire. */
  relayBatchSize: number;
  /** Worker D : idempotence par processed_messages (IDEMPOTENCY=on|off, pour E06). */
  idempotency: boolean;
  /** Port HTTP de l'API (PORT). */
  apiPort: number;
  /** Port HTTP du mock-mail, déduit de MAIL_URL pour éviter deux sources. */
  mockMailPort: number;
  /** Port de GET /metrics des workers et du relay (METRICS_PORT, défaut 9464, D77). */
  metricsPort: number;
}

function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value.trim() === '') {
    throw new Error(`Variable d'environnement manquante : ${name}`);
  }
  return value.trim();
}

function oneOf<T extends string>(name: string, allowed: readonly T[]): T {
  const value = required(name);
  if (!(allowed as readonly string[]).includes(value)) {
    throw new Error(`${name}="${value}" invalide. Valeurs possibles : ${allowed.join(', ')}`);
  }
  return value as T;
}

function port(name: string, raw: string): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 65535) {
    throw new Error(`${name} : port invalide "${raw}"`);
  }
  return n;
}

function positiveInt(name: string): number {
  const raw = required(name);
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error(`${name} : entier > 0 attendu, obtenu "${raw}"`);
  }
  return n;
}

function nonNegativeInt(name: string): number {
  const raw = required(name);
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) {
    throw new Error(`${name} : entier >= 0 attendu, obtenu "${raw}"`);
  }
  return n;
}

function url(name: string): URL {
  const raw = required(name);
  try {
    return new URL(raw);
  } catch {
    throw new Error(`${name} : URL invalide "${raw}"`);
  }
}

function load(): Config {
  const mailUrl = url('MAIL_URL');
  return {
    role: oneOf('ROLE', ROLES),
    deliveryMode: oneOf('DELIVERY_MODE', DELIVERY_MODES),
    databaseUrl: url('DATABASE_URL').toString(),
    redisUrl: url('REDIS_URL').toString(),
    mailUrl: mailUrl.toString().replace(/\/$/, ''),
    mailTimeoutMs: positiveInt('MAIL_TIMEOUT_MS'),
    outboxPollIntervalMs: positiveInt('OUTBOX_POLL_INTERVAL_MS'),
    outboxBatchSize: positiveInt('OUTBOX_BATCH_SIZE'),
    retryMaxAttempts: positiveInt('RETRY_MAX_ATTEMPTS'),
    retryBackoffBaseMs: positiveInt('RETRY_BACKOFF_BASE_MS'),
    bullConcurrency: positiveInt('BULL_CONCURRENCY'),
    bullKeepJobs: nonNegativeInt('BULL_KEEP_JOBS'),
    relayPollIntervalMs: positiveInt('RELAY_POLL_INTERVAL_MS'),
    relayBatchSize: positiveInt('RELAY_BATCH_SIZE'),
    idempotency: oneOf('IDEMPOTENCY', ['on', 'off'] as const) === 'on',
    apiPort: port('PORT', required('PORT')),
    mockMailPort: port('MAIL_URL', mailUrl.port || (mailUrl.protocol === 'https:' ? '443' : '80')),
    metricsPort: port('METRICS_PORT', process.env.METRICS_PORT?.trim() || '9464'),
  };
}

function loadOrExit(): Config {
  try {
    return load();
  } catch (err) {
    console.error(`[config] ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}

export const config: Config = loadOrExit();
