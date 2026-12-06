// Lecture des runs de la campagne officielle, commune à l'analyse
// (infra/official-analysis.mjs, I39) et aux figures de l'ADR
// (infra/adr-figures.mjs). Une seule définition de chaque mesure.

import fs from 'node:fs';

// ── Lecture ──────────────────────────────────────────────────────────────
export const readJson = (p) => (fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null);
export const readJsonl = (p) =>
  fs.existsSync(p) ? fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
const pgTime = (s) => Date.parse(s.replace(' ', 'T').replace(/\+00$/, 'Z')) / 1000;
const lsn = (s) => { const [h, l] = s.split('/'); return parseInt(h, 16) * 2 ** 32 + parseInt(l, 16); };
const toMiB = (s) => {
  const m = /([\d.]+)\s*([KMG]i?B|B|kB)/.exec(s ?? '');
  if (!m) return 0;
  return Number(m[1]) * ({ B: 1 / 2 ** 20, kB: 1 / 1024, KiB: 1 / 1024, KB: 1 / 1024, MiB: 1, MB: 1, GiB: 1024, GB: 1024 }[m[2]] ?? 1);
};
export const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
export const quantile = (sorted, q) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)] : null);
export const fmt = (v, d = 0) => (v === null || v === undefined || Number.isNaN(v) ? '–' : Number(v).toFixed(d));

function at(series, t) {
  if (!series.length) return null;
  if (t <= series[0].t) return series[0].v;
  for (let i = 1; i < series.length; i++) {
    const a = series[i - 1], b = series[i];
    if (t <= b.t) return a.v + ((b.v - a.v) * (t - a.t)) / (b.t - a.t);
  }
  return series.at(-1).v;
}

const APP = ['api', 'outbox-worker', 'bull-worker', 'relay'];

function configOf(env) {
  const m = env.DELIVERY_MODE;
  if (m === 'fire_and_forget') return 'A';
  if (m === 'outbox') return Number(env.OUTBOX_WORKERS ?? 1) > 1 ? 'B×10' : 'B';
  if (m === 'bullmq') return 'C';
  return 'D';
}

export function loadRun(dir) {
  const ctx = readJson(`${dir}/context.json`);
  const r = readJson(`${dir}/reconcile.json`);
  if (!ctx || !r) return null;
  const env = ctx.env;
  const cfg = configOf(env);
  const level = env.MOCK_LATENCY_P50_MS === '15' ? 'rapide' : 'lent';
  const events = readJsonl(`${dir}/events.jsonl`);
  const ev = (n) => events.find((e) => e.event === n)?.t;
  const rx = readJson(`${dir}/receptions.json`) ?? { receptions: [] };

  const payments = fs.existsSync(`${dir}/payments.csv`)
    ? fs.readFileSync(`${dir}/payments.csv`, 'utf8').trim().split('\n').slice(1)
        .map((l) => { const [id, c] = l.split(','); return { id: id.toLowerCase(), t: pgTime(c) }; })
    : [];
  const firstRx = new Map();
  for (const x of rx.receptions) {
    const t = Date.parse(x.receivedAt) / 1000, id = x.paymentId.toLowerCase();
    if (!firstRx.has(id) || t < firstRx.get(id)) firstRx.set(id, t);
  }
  const delaysMs = payments.filter((p) => firstRx.has(p.id)).map((p) => (firstRx.get(p.id) - p.t) * 1000);

  // Rattrapage : dernière première réception d'un paiement créé avant la fin de la panne, moins fault_end.
  const faultEnd = ev('fault_end');
  let catchUpS = null;
  if (faultEnd) {
    const hit = payments.filter((p) => p.t <= faultEnd && firstRx.has(p.id)).map((p) => firstRx.get(p.id));
    catchUpS = hit.length ? Math.max(0, Math.max(...hit) - faultEnd) : null;
  }

  // Débit livré (H6) : seconde moitié de la fenêtre de charge (comme D34).
  const created = payments.map((p) => p.t).sort((a, b) => a - b);
  const bl = readJsonl(`${dir}/backlog.jsonl`);
  let deliveredRate = null;
  if (created.length > 1) {
    const c0 = created[0], c1 = created.at(-1), mid = (c0 + c1) / 2;
    const delivered = bl.filter((x) => x.mock).map((x) => ({ t: x.t, v: x.mock.distinctPayments }));
    const d0 = at(delivered, mid), d1 = at(delivered, c1);
    if (d0 !== null && d1 !== null) deliveredRate = (d1 - d0) / (c1 - mid);
  }

  // Jobs dans Redis au moment du kill (condition de H2, canvas § 5) : dernier
  // relevé avant la panne ; D : lignes `published` ; C : jobs de la file.
  // La répartition par état des jobs est rapportée à part (descriptif).
  const faultStart = ev('fault_start');
  let jobsAtKill = null, queueAtKill = null;
  if (env.EXPERIMENT === 'E04' && faultStart) {
    const before = bl.filter((x) => x.t < faultStart && x.queue).at(-1);
    if (before) {
      queueAtKill = before.queue;
      jobsAtKill = cfg === 'D'
        ? before.outbox?.published ?? null
        : before.queue.wait + before.queue.active + before.queue.delayed + before.queue.prioritized;
    }
  }

  // Ressources : maximum dans le temps de la somme des conteneurs applicatifs
  // (Redis compris pour C et D, qui l'utilisent ; mock-mail exclu).
  const withRedis = cfg === 'C' || cfg === 'D';
  const byT = new Map();
  for (const s of readJsonl(`${dir}/stats.jsonl`)) {
    const name = s.Name.replace(/^poc-outbox-relay-/, '').replace(/-\d+$/, '');
    if (!APP.includes(name) && !(withRedis && name === 'redis')) continue;
    const x = byT.get(s.t) ?? { mem: 0, cpu: 0 };
    x.mem += toMiB(s.MemUsage?.split('/')[0]);
    x.cpu += parseFloat(s.CPUPerc);
    byT.set(s.t, x);
  }
  const samples = [...byT.values()];
  const a = readJson(`${dir}/pg_before.json`), b = readJson(`${dir}/pg_after.json`);

  return {
    dir, cfg, level, exp: env.EXPERIMENT, rate: Number(env.RATE), rep: ctx.repetition,
    aof: (env.REDIS_ARGS ?? '').includes('appendonly yes'),
    e06: env.EXPERIMENT === 'E06' ? `${env.E06_FAULT ?? 'crash'}, idem ${env.IDEMPOTENCY}` : null,
    created: r.created, lost: r.lost, dup: r.duplicatedPayments, lostResponses: rx.lostResponses ?? 0,
    settled: events.some((e) => e.event === 'settled'),
    valid: ctx.validity ? ctx.validity.valid : null,
    delaysMs, catchUpS, deliveredRate, jobsAtKill, queueAtKill,
    memMaxMiB: samples.length ? Math.max(...samples.map((x) => x.mem)) : null,
    cpuMean: mean(samples.map((x) => x.cpu)),
    walKiBPerMsg: a && b && r.created ? (lsn(b.wal_lsn) - lsn(a.wal_lsn)) / 1024 / r.created : null,
  };
}

/** Runs valides listés dans des fichiers runs.txt. */
export const loadRuns = (lists) =>
  lists.flatMap((f) => fs.readFileSync(f, 'utf8').split('\n').filter(Boolean)).map(loadRun).filter(Boolean);

/** p50, p95 et moyenne des délais de bout en bout, messages de plusieurs runs réunis (D65). */
export const pooled = (rs) => {
  const d = rs.flatMap((x) => x.delaysMs).sort((a, b) => a - b);
  return { n: d.length, p50: quantile(d, 0.5), p95: quantile(d, 0.95), mean: mean(d) };
};
