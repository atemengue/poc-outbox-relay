// Jauges lues dans PostgreSQL (outbox) et Redis (file BullMQ), à la collecte
// seulement (D77). Séparé de metrics.ts pour que le mock-mail ne charge ni pg
// ni BullMQ.
//
//   B : outbox-worker → jauges de l'outbox (chaque réplique de B×10 publie
//       les mêmes valeurs : agréger par max dans Grafana)
//   D : relay         → jauges de l'outbox + lignes `published` sans job
//   C, D : bull-worker → jobs BullMQ par état

import type { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { pool } from './db.js';
import { collectedGauge } from './metrics.js';

const STATUSES = ['pending', 'published', 'sent', 'failed'] as const;

/** Lignes outbox par statut, et âge de la plus vieille ligne pending / published. */
export function registerOutboxGauges(): void {
  collectedGauge({
    name: 'poc_outbox_rows',
    help: 'Lignes outbox par statut',
    labelNames: ['status'] as const,
    async collect(g) {
      const { rows } = await pool.query<{ status: string; n: string }>(
        'SELECT status, count(*) AS n FROM outbox GROUP BY status',
      );
      for (const s of STATUSES) g.set({ status: s }, Number(rows.find((r) => r.status === s)?.n ?? 0));
    },
  });
  collectedGauge({
    name: 'poc_outbox_oldest_age_seconds',
    help: 'Âge de la plus vieille ligne outbox par statut (pending : retard de livraison ; published : D, job pas encore traité)',
    labelNames: ['status'] as const,
    async collect(g) {
      const { rows } = await pool.query<{ pending: number | null; published: number | null }>(
        `SELECT extract(epoch FROM now() - min(created_at) FILTER (WHERE status = 'pending'))::float AS pending,
                extract(epoch FROM now() - min(published_at) FILTER (WHERE status = 'published'))::float AS published
           FROM outbox WHERE status IN ('pending', 'published')`,
      );
      g.set({ status: 'pending' }, rows[0]?.pending ?? 0);
      g.set({ status: 'published' }, rows[0]?.published ?? 0);
    },
  });
}

/**
 * D : lignes `published` dont le job n'existe plus dans Redis. C'est la faille
 * H2 rendue visible : sans persistance, un redémarrage de Redis efface les
 * jobs, et ces lignes ne seront jamais reprises (le relay ne lit que pending).
 * On vérifie au plus les 1000 plus anciennes, puis on relit leur statut pour
 * écarter celles passées `sent` entre-temps.
 */
export function registerOrphanGauge(queue: Queue, redis: Redis): void {
  collectedGauge({
    name: 'poc_outbox_published_without_job',
    help: 'D : lignes published dont le job a disparu de Redis (jamais reprises, faille H2)',
    async collect(g) {
      const { rows } = await pool.query<{ id: string }>(
        "SELECT id FROM outbox WHERE status = 'published' ORDER BY published_at LIMIT 1000",
      );
      if (rows.length === 0) return g.set(0);
      const pipe = redis.pipeline();
      for (const r of rows) pipe.exists(queue.toKey(r.id));
      const res = (await pipe.exec()) ?? [];
      // Erreurs par commande (Redis coupé) : on signale l'échec au lieu de 0.
      const failed = res.find(([err]) => err);
      if (failed || res.length !== rows.length) throw failed?.[0] ?? new Error('réponse Redis incomplète');
      const missing = rows.filter((_, i) => res[i]?.[1] === 0).map((r) => r.id);
      if (missing.length === 0) return g.set(0);
      const { rows: still } = await pool.query<{ n: string }>(
        "SELECT count(*) AS n FROM outbox WHERE id = ANY($1::uuid[]) AND status = 'published'",
        [missing],
      );
      g.set(Number(still[0]?.n ?? 0));
    },
  });
}

/** C, D : jobs de la file BullMQ par état. */
export function registerQueueGauges(queue: Queue): void {
  collectedGauge({
    name: 'poc_bullmq_jobs',
    help: 'Jobs de la file BullMQ par état',
    labelNames: ['state'] as const,
    async collect(g) {
      const counts = await queue.getJobCounts('wait', 'active', 'delayed', 'prioritized', 'completed', 'failed');
      for (const [state, n] of Object.entries(counts)) g.set({ state }, n);
    },
  });
}
