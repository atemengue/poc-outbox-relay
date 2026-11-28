// Faux service tiers de courriel : source de vérité de la livraison.
//
// Contrat (décidé le 2026-11-28) :
//   POST /send  {messageId, paymentId, type, payload}  → 202 {"status":"accepted"}
//   En panne (après POST /admin/chaos) : 503 immédiat, rien n'est journalisé
//   comme reçu.
//
// Le mock ne déduplique PAS : chaque requête acceptée est une réception,
// doublons compris. La réconciliation compte par paymentId.
// Le journal est en mémoire : un redémarrage du mock le vide.

import { createServer, type Server } from 'node:http';
import { HttpError, isObject, isUuid, readJson, sendJson } from '../http.js';

export interface Reception {
  /** Ordre d'arrivée, 1, 2, 3… */
  seq: number;
  receivedAt: string;
  messageId: string;
  paymentId: string;
  type: string;
}

interface State {
  receptions: Reception[];
  /** Requêtes /send refusées en 503 pendant une panne (diagnostic). */
  rejected: number;
  /** Fin de la panne en cours (epoch ms), 0 si aucune. */
  downUntil: number;
}

const state: State = { receptions: [], rejected: 0, downUntil: 0 };

function isDown(now: number): boolean {
  return now < state.downUntil;
}

async function handleSend(body: unknown): Promise<Reception> {
  if (!isObject(body)) throw new HttpError(400, 'body JSON objet attendu');
  const { messageId, paymentId, type } = body;
  if (!isUuid(messageId)) throw new HttpError(400, 'messageId : UUID attendu');
  if (!isUuid(paymentId)) throw new HttpError(400, 'paymentId : UUID attendu');
  if (typeof type !== 'string' || type === '') throw new HttpError(400, 'type : chaîne attendue');

  const reception: Reception = {
    seq: state.receptions.length + 1,
    receivedAt: new Date().toISOString(),
    // Minuscules : PostgreSQL renvoie les UUID en minuscules, uuidgen (macOS)
    // en majuscules. Sans ça, la réconciliation ne retrouverait pas les ids.
    messageId: messageId.toLowerCase(),
    paymentId: paymentId.toLowerCase(),
    type,
  };
  state.receptions.push(reception);
  return reception;
}

function handleChaos(body: unknown, now: number): { downUntil: string | null } {
  const downForS = isObject(body) ? body.downForS : undefined;
  if (typeof downForS !== 'number' || !Number.isFinite(downForS) || downForS < 0) {
    throw new HttpError(400, 'downForS : nombre de secondes >= 0 attendu');
  }
  // downForS = 0 met fin à une panne en cours.
  state.downUntil = downForS === 0 ? 0 : now + downForS * 1000;
  return { downUntil: state.downUntil === 0 ? null : new Date(state.downUntil).toISOString() };
}

export function createMockMailServer(): Server {
  return createServer((req, res) => {
    const route = `${req.method} ${(req.url ?? '/').split('?')[0]}`;
    const now = Date.now();

    (async () => {
      switch (route) {
        case 'POST /send': {
          const body = await readJson(req);
          if (isDown(now)) {
            state.rejected++;
            return sendJson(res, 503, { status: 'unavailable' });
          }
          await handleSend(body);
          return sendJson(res, 202, { status: 'accepted' });
        }
        case 'GET /health':
          return sendJson(res, 200, { status: 'ok' });
        case 'GET /admin/receptions':
          return sendJson(res, 200, {
            count: state.receptions.length,
            rejected: state.rejected,
            down: isDown(now),
            receptions: state.receptions,
          });
        case 'POST /admin/chaos':
          return sendJson(res, 200, handleChaos(await readJson(req), now));
        case 'POST /admin/reset':
          state.receptions = [];
          state.rejected = 0;
          state.downUntil = 0;
          return sendJson(res, 200, { status: 'reset' });
        default:
          return sendJson(res, 404, { error: `route inconnue : ${route}` });
      }
    })().catch((err: unknown) => {
      const status = err instanceof HttpError ? err.status : 500;
      const message = err instanceof Error ? err.message : String(err);
      if (status === 500) console.error('[mock-mail]', err);
      if (!res.headersSent) sendJson(res, status, { error: message });
    });
  });
}

export async function startMockMail(port: number): Promise<void> {
  const server = createMockMailServer();
  await new Promise<void>((resolve) => server.listen(port, resolve));
  console.log(`[mock-mail] écoute sur :${port}`);

  const stop = () => server.close(() => process.exit(0));
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}
