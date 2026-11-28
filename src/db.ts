import pg from 'pg';
import { config } from './config.js';

// Pool partagé par le processus. Taille : défaut de pg (10), à calibrer.
export const pool = new pg.Pool({ connectionString: config.databaseUrl });

// Une erreur sur une connexion inactive (ex. PostgreSQL redémarré) ne doit
// pas faire planter le processus : pg la signale ici, la requête suivante
// ouvrira une nouvelle connexion.
pool.on('error', (err) => {
  console.error('[db] erreur sur une connexion inactive :', err.message);
});

/**
 * Exécute `fn` dans une transaction : COMMIT si `fn` réussit, ROLLBACK sinon.
 * C'est ce qui garantit que `payments` et `outbox` sont écrits ensemble (B, D).
 */
export async function withTransaction<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function closeDb(): Promise<void> {
  await pool.end();
}
