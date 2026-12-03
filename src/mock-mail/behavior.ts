// Comportement « tiers réaliste » du mock-mail (D27 à D30).
//
// Tous les paramètres valent 0 par défaut : le mock reste alors instantané,
// sans limite ni échec aléatoire (comportement d'origine).
//
//   MOCK_LATENCY_P50_MS / MOCK_LATENCY_P99_MS  latence log-normale (D28)
//   MOCK_SEED                                  graine du générateur aléatoire
//   MOCK_RATE_LIMIT_PER_S / MOCK_RATE_BURST    seau à jetons, 429 au-delà (D29)
//   MOCK_FAIL_503_P                            probabilité d'un 503 isolé (D30)
//   MOCK_ACCEPT_LOST_P                         probabilité « accepté mais
//                                              réponse perdue » (D30)
//
// Les mêmes paramètres se changent à chaud par POST /admin/behavior (E08 :
// le tiers se dégrade pendant le run).

export interface Behavior {
  latencyP50Ms: number;
  latencyP99Ms: number;
  seed: number;
  rateLimitPerS: number;
  rateBurst: number;
  fail503P: number;
  acceptLostP: number;
}

const KEYS: Record<keyof Behavior, string> = {
  latencyP50Ms: 'MOCK_LATENCY_P50_MS',
  latencyP99Ms: 'MOCK_LATENCY_P99_MS',
  seed: 'MOCK_SEED',
  rateLimitPerS: 'MOCK_RATE_LIMIT_PER_S',
  rateBurst: 'MOCK_RATE_BURST',
  fail503P: 'MOCK_FAIL_503_P',
  acceptLostP: 'MOCK_ACCEPT_LOST_P',
};

/** Vérifie la cohérence ; lève une Error au message clair. */
export function validateBehavior(b: Behavior): Behavior {
  const check = (ok: boolean, msg: string) => {
    if (!ok) throw new Error(msg);
  };
  for (const [k, env] of Object.entries(KEYS) as [keyof Behavior, string][]) {
    check(Number.isFinite(b[k]) && b[k] >= 0, `${env} : nombre >= 0 attendu, obtenu "${b[k]}"`);
  }
  check(Number.isInteger(b.seed), `MOCK_SEED : entier attendu, obtenu "${b.seed}"`);
  if (b.latencyP50Ms > 0) {
    check(b.latencyP99Ms >= b.latencyP50Ms, 'MOCK_LATENCY_P99_MS doit être >= MOCK_LATENCY_P50_MS');
  } else {
    check(b.latencyP99Ms === 0, 'MOCK_LATENCY_P99_MS sans MOCK_LATENCY_P50_MS');
  }
  if (b.rateLimitPerS > 0) check(b.rateBurst >= 1, 'MOCK_RATE_BURST doit être >= 1');
  check(b.fail503P <= 1, 'MOCK_FAIL_503_P : probabilité entre 0 et 1');
  check(b.acceptLostP <= 1, 'MOCK_ACCEPT_LOST_P : probabilité entre 0 et 1');
  return b;
}

export function behaviorFromEnv(env: NodeJS.ProcessEnv = process.env): Behavior {
  const num = (name: string, def: number) => {
    const raw = env[name]?.trim();
    return raw === undefined || raw === '' ? def : Number(raw);
  };
  const rateLimitPerS = num(KEYS.rateLimitPerS, 0);
  return validateBehavior({
    latencyP50Ms: num(KEYS.latencyP50Ms, 0),
    latencyP99Ms: num(KEYS.latencyP99Ms, 0),
    seed: num(KEYS.seed, 1),
    rateLimitPerS,
    // Par défaut, la rafale tolérée vaut une seconde de débit.
    rateBurst: num(KEYS.rateBurst, Math.max(1, Math.ceil(rateLimitPerS))),
    fail503P: num(KEYS.fail503P, 0),
    acceptLostP: num(KEYS.acceptLostP, 0),
  });
}

/** Mise à jour partielle (POST /admin/behavior) : seuls les champs fournis changent. */
export function mergeBehavior(current: Behavior, patch: Record<string, unknown>): Behavior {
  const next: Behavior = { ...current };
  for (const k of Object.keys(KEYS) as (keyof Behavior)[]) {
    if (k in patch) {
      const v = patch[k];
      if (typeof v !== 'number') throw new Error(`${k} : nombre attendu`);
      next[k] = v;
    }
  }
  if ('rateLimitPerS' in patch && !('rateBurst' in patch)) {
    next.rateBurst = Math.max(1, Math.ceil(next.rateLimitPerS));
  }
  return validateBehavior(next);
}

// ---------------------------------------------------------------------------
// Aléatoire reproductible

/** mulberry32 : petit générateur 32 bits, suffisant pour une simulation. */
export function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Quantile 0,99 de la loi normale centrée réduite. */
const Z99 = 2.326347874;

/**
 * Tire une latence log-normale : ln(X) ~ N(mu, sigma), avec
 * médiane = e^mu = p50 et p99 = e^(mu + Z99 × sigma).
 */
export function sampleLatencyMs(b: Behavior, rng: () => number): number {
  if (b.latencyP50Ms <= 0) return 0;
  const mu = Math.log(b.latencyP50Ms);
  const sigma = Math.log(b.latencyP99Ms / b.latencyP50Ms) / Z99;
  // Box-Muller (1 - u pour éviter log(0)).
  const u1 = 1 - rng();
  const u2 = rng();
  const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  return Math.exp(mu + sigma * z);
}

// ---------------------------------------------------------------------------
// Seau à jetons

export class TokenBucket {
  private tokens: number;
  private last: number;

  constructor(
    private ratePerS: number,
    private burst: number,
    now: number,
  ) {
    this.tokens = burst;
    this.last = now;
  }

  /** Change les réglages ; le seau est rempli (comme au démarrage). */
  reset(ratePerS: number, burst: number, now: number): void {
    this.ratePerS = ratePerS;
    this.burst = burst;
    this.tokens = burst;
    this.last = now;
  }

  /** true si la requête passe ; un débit de 0 veut dire « pas de limite ». */
  take(now: number): boolean {
    if (this.ratePerS <= 0) return true;
    this.tokens = Math.min(this.burst, this.tokens + ((now - this.last) * this.ratePerS) / 1000);
    this.last = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}
