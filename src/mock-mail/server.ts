// Faux service tiers de courriel : source de vérité de la livraison.
//
// Contrat (décidé le 2026-11-28) :
//   POST /send  {messageId, paymentId, type, payload}  → 202 {"status":"accepted"}
//   En panne (après POST /admin/chaos) : 503 immédiat, rien n'est journalisé
//   comme reçu.
//
// Tiers réaliste (D27 à D30, voir behavior.ts), dans cet ordre :
//   1. panne en cours            → 503 immédiat
//   2. seau à jetons vide        → 429 immédiat
//   3. latence log-normale
//   4. 503 isolé (probabilité)   → rien n'est journalisé
//   5. réception journalisée
//   6. réponse perdue (probabilité) : la connexion est coupée sans réponse ;
//      l'appelant voit une erreur réseau et retentera → doublon attendu.
//
// Le mock ne déduplique PAS : chaque requête acceptée est une réception,
// doublons compris. La réconciliation compte par paymentId.
// Le journal est en mémoire : un redémarrage du mock le vide.

import { createServer, type Server } from 'node:http';
import { HttpError, isObject, isUuid, readJson, sendJson } from '../http.js';
import { collectedGauge, handleMetrics, initMetrics } from '../metrics.js';
import {
  type Behavior,
  behaviorFromEnv,
  makeRng,
  mergeBehavior,
  sampleLatencyMs,
  TokenBucket,
} from './behavior.js';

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
  /** Requêtes refusées en 429 par le seau à jetons. */
  rateLimited: number;
  /** 503 isolés tirés au hasard (hors panne). */
  randomFailures: number;
  /** Réceptions journalisées dont la réponse a été « perdue » (connexion coupée). */
  lostResponses: number;
  /** paymentId distincts reçus : livrés au moins une fois (suivi du retard). */
  paymentIds: Set<string>;
}

const state: State = {
  receptions: [],
  rejected: 0,
  downUntil: 0,
  rateLimited: 0,
  randomFailures: 0,
  lostResponses: 0,
  paymentIds: new Set(),
};

/** Comportement de départ (variables MOCK_*), restauré par /admin/reset. */
let baseline: Behavior;
let behavior: Behavior;
let rng: () => number;
let bucket: TokenBucket;

function applyBehavior(b: Behavior, now: number): void {
  behavior = b;
  rng = makeRng(b.seed);
  bucket = new TokenBucket(b.rateLimitPerS, b.rateBurst, now);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function isDown(now: number): boolean {
  return now < state.downUntil;
}

function validateSend(body: unknown): { messageId: string; paymentId: string; type: string } {
  if (!isObject(body)) throw new HttpError(400, 'body JSON objet attendu');
  const { messageId, paymentId, type } = body;
  if (!isUuid(messageId)) throw new HttpError(400, 'messageId : UUID attendu');
  if (!isUuid(paymentId)) throw new HttpError(400, 'paymentId : UUID attendu');
  if (typeof type !== 'string' || type === '') throw new HttpError(400, 'type : chaîne attendue');
  return { messageId, paymentId, type };
}

function record({ messageId, paymentId, type }: { messageId: string; paymentId: string; type: string }): Reception {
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
  state.paymentIds.add(reception.paymentId);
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

let metricsOn = false;
/**
 * Vue du tiers pour les tableaux de bord (D77). Le mock fait partie du banc :
 * ces jauges suivent ses compteurs, remis à zéro par /admin/reset.
 */
function registerMockGauges(): void {
  if (metricsOn) return;
  metricsOn = true;
  initMetrics('mock-mail');
  collectedGauge({
    name: 'poc_mock_receptions',
    help: 'Tiers simulé : réceptions journalisées (doublons compris) et paiements distincts',
    labelNames: ['kind'] as const,
    async collect(g) {
      g.set({ kind: 'total' }, state.receptions.length);
      g.set({ kind: 'paiements_distincts' }, state.paymentIds.size);
    },
  });
  collectedGauge({
    name: 'poc_mock_refusals',
    help: 'Tiers simulé : refus par motif (panne 503, limite 429, 503 aléatoire, réponse perdue)',
    labelNames: ['reason'] as const,
    async collect(g) {
      g.set({ reason: 'panne' }, state.rejected);
      g.set({ reason: 'limite_429' }, state.rateLimited);
      g.set({ reason: 'aleatoire_503' }, state.randomFailures);
      g.set({ reason: 'reponse_perdue' }, state.lostResponses);
    },
  });
  collectedGauge({
    name: 'poc_mock_down',
    help: 'Tiers simulé en panne (1) ou non (0)',
    async collect(g) {
      g.set(isDown(Date.now()) ? 1 : 0);
    },
  });
}

export function createMockMailServer(initial: Behavior = behaviorFromEnv()): Server {
  baseline = initial;
  applyBehavior(initial, Date.now());
  registerMockGauges();
  return createServer((req, res) => {
    const route = `${req.method} ${(req.url ?? '/').split('?')[0]}`;
    if (handleMetrics(req, res)) return;
    const now = Date.now();

    (async () => {
      switch (route) {
        case 'POST /send': {
          const msg = validateSend(await readJson(req));
          if (isDown(now)) {
            state.rejected++;
            return sendJson(res, 503, { status: 'unavailable' });
          }
          if (!bucket.take(Date.now())) {
            state.rateLimited++;
            return sendJson(res, 429, { status: 'rate_limited' });
          }
          // Tirages faits avant l'attente : l'ordre des tirages suit l'ordre
          // d'arrivée des requêtes, pas celui de leur fin.
          const latency = sampleLatencyMs(behavior, rng);
          const fail = behavior.fail503P > 0 && rng() < behavior.fail503P;
          const lose = behavior.acceptLostP > 0 && rng() < behavior.acceptLostP;
          if (latency > 0) await sleep(latency);
          if (fail) {
            state.randomFailures++;
            return sendJson(res, 503, { status: 'unavailable' });
          }
          record(msg);
          if (lose) {
            state.lostResponses++;
            res.destroy();
            return;
          }
          return sendJson(res, 202, { status: 'accepted' });
        }
        case 'GET /health':
          return sendJson(res, 200, { status: 'ok' });
        case 'GET /admin/receptions':
          return sendJson(res, 200, {
            count: state.receptions.length,
            rejected: state.rejected,
            rateLimited: state.rateLimited,
            randomFailures: state.randomFailures,
            lostResponses: state.lostResponses,
            down: isDown(now),
            receptions: state.receptions,
          });
        case 'POST /admin/chaos':
          return sendJson(res, 200, handleChaos(await readJson(req), now));
        case 'GET /admin/stats':
          // Compteurs seuls, sans le journal : interrogé chaque seconde
          // pendant un run (suivi du retard, backlog.jsonl).
          return sendJson(res, 200, {
            count: state.receptions.length,
            distinctPayments: state.paymentIds.size,
            rejected: state.rejected,
            rateLimited: state.rateLimited,
            randomFailures: state.randomFailures,
            lostResponses: state.lostResponses,
            down: isDown(now),
          });
        case 'GET /admin/behavior':
          return sendJson(res, 200, behavior);
        case 'POST /admin/behavior': {
          const patch = await readJson(req);
          if (!isObject(patch)) throw new HttpError(400, 'body JSON objet attendu');
          let next: Behavior;
          try {
            next = mergeBehavior(behavior, patch);
          } catch (err) {
            throw new HttpError(400, err instanceof Error ? err.message : String(err));
          }
          applyBehavior(next, now);
          console.log('[mock-mail] comportement modifié', JSON.stringify(behavior));
          return sendJson(res, 200, behavior);
        }
        case 'POST /admin/reset':
          // Remet aussi le comportement de départ, la graine et le seau :
          // deux runs successifs voient la même séquence aléatoire.
          state.receptions = [];
          state.rejected = 0;
          state.downUntil = 0;
          state.rateLimited = 0;
          state.randomFailures = 0;
          state.lostResponses = 0;
          state.paymentIds = new Set();
          applyBehavior(baseline, now);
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
  let initial: Behavior;
  try {
    initial = behaviorFromEnv();
  } catch (err) {
    console.error(`[config] ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
  const server = createMockMailServer(initial);
  await new Promise<void>((resolve) => server.listen(port, resolve));
  console.log(`[mock-mail] écoute sur :${port}, comportement ${JSON.stringify(initial)}`);

  const stop = () => server.close(() => process.exit(0));
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}
