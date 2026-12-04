// Agrège une liste de dossiers de run en un tableau comparatif (Markdown).
// Usage : node infra/campaign-report.mjs <fichier-liste> > rapport.md
// Le fichier-liste contient un chemin de dossier de run par ligne.

import fs from 'node:fs';

const listFile = process.argv[2];
if (!listFile) {
  console.error('usage : node infra/campaign-report.mjs <fichier-liste>');
  process.exit(2);
}
const dirs = fs.readFileSync(listFile, 'utf8').split('\n').map((l) => l.trim()).filter(Boolean);

const readJson = (p) => (fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null);
const readJsonl = (p) =>
  fs.existsSync(p) ? fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
const lsn = (s) => {
  const [h, l] = s.split('/');
  return parseInt(h, 16) * 2 ** 32 + parseInt(l, 16);
};
const toMiB = (s) => {
  const m = /([\d.]+)\s*([KMG]i?B|B)/.exec(s ?? '');
  if (!m) return 0;
  const f = { B: 1 / 2 ** 20, kB: 1 / 1024, KiB: 1 / 1024, KB: 1 / 1024, MiB: 1, MB: 1, GiB: 1024, GB: 1024 }[m[2]] ?? 1;
  return Number(m[1]) * f;
};
const fmt = (v, d = 0) => (v === null || v === undefined || Number.isNaN(v) ? '-' : Number(v).toFixed(d));
const APP = new Set(['api', 'mock-mail', 'outbox-worker', 'bull-worker', 'relay']);

const rows = [];
for (const dir of dirs) {
  const ctx = readJson(`${dir}/context.json`);
  const r = readJson(`${dir}/reconcile.json`);
  if (!ctx || !r) {
    rows.push({ dir, error: 'run incomplet' });
    continue;
  }
  const env = ctx.env;
  const events = readJsonl(`${dir}/events.jsonl`);
  const ev = (name) => events.find((e) => e.event === name);
  const rxFile = readJson(`${dir}/receptions.json`);
  const receptions = rxFile?.receptions ?? [];
  const k6 = readJson(`${dir}/k6-summary.json`)?.metrics ?? {};
  const a = readJson(`${dir}/pg_before.json`);
  const b = readJson(`${dir}/pg_after.json`);
  const stats = readJsonl(`${dir}/stats.jsonl`);
  const redis = readJsonl(`${dir}/redis.jsonl`);

  // Temps de rattrapage : parmi les paiements créés AVANT la fin de la panne,
  // la dernière première réception, moins fault_end (au minimum 0). C'est le
  // temps qu'il faut, après le retour à la normale, pour livrer le dernier
  // message touché par la panne. Les messages perdus ne comptent pas (voir
  // « Perdus »).
  const faultEnd = ev('fault_end')?.t;
  const firstRx = new Map();
  for (const x of receptions) {
    const t = Date.parse(x.receivedAt) / 1000;
    if (!firstRx.has(x.paymentId) || t < firstRx.get(x.paymentId)) firstRx.set(x.paymentId, t);
  }
  const payments = fs.existsSync(`${dir}/payments.csv`)
    ? fs.readFileSync(`${dir}/payments.csv`, 'utf8').trim().split('\n').slice(1)
        .map((l) => { const [id, created] = l.split(','); return { id, t: Date.parse(created.replace(' ', 'T').replace(/\+00$/, 'Z')) / 1000 }; })
    : [];
  let catchUp = null;
  if (faultEnd) {
    const hit = payments.filter((p) => p.t <= faultEnd && firstRx.has(p.id)).map((p) => firstRx.get(p.id));
    catchUp = hit.length ? Math.max(0, Math.max(...hit) - faultEnd) : null;
  }
  const lastRx = receptions.length ? Math.max(...receptions.map((x) => Date.parse(x.receivedAt) / 1000)) : null;
  const loadEnd = ev('load_end')?.t;
  // Retard après la fin de la charge : combien de temps la livraison continue.
  const tail = loadEnd && lastRx ? Math.max(0, lastRx - loadEnd) : null;

  // Débit de livraison : réceptions par seconde entre la première et la dernière.
  const rxTimes = receptions.map((x) => Date.parse(x.receivedAt) / 1000).sort((x, y) => x - y);
  const rxSpan = rxTimes.length > 1 ? rxTimes.at(-1) - rxTimes[0] : null;
  const throughput = rxSpan ? rxTimes.length / rxSpan : null;

  // Ressources des processus applicatifs (somme des moyennes / des maxima par conteneur).
  // Par service : somme des répliques à chaque instant (B×N a N workers).
  const byT = {};
  for (const s of stats) {
    const name = s.Name.replace(/^poc-outbox-relay-/, '').replace(/-\d+$/, '');
    const x = ((byT[name] ??= {})[s.t] ??= { cpu: 0, mem: 0 });
    x.cpu += parseFloat(s.CPUPerc);
    x.mem += toMiB(s.MemUsage?.split('/')[0]);
  }
  const per = {};
  for (const [name, m] of Object.entries(byT)) {
    per[name] = { cpu: Object.values(m).map((x) => x.cpu), mem: Object.values(m).map((x) => x.mem) };
  }
  const avg = (xs) => (xs.length ? xs.reduce((x, y) => x + y, 0) / xs.length : 0);
  let appCpu = 0, appMem = 0;
  for (const [n, p] of Object.entries(per)) {
    if (!APP.has(n) || n === 'mock-mail') continue; // le mock est le banc, pas le système mesuré
    appCpu += avg(p.cpu);
    appMem += Math.max(...p.mem);
  }

  const wal = a && b ? (lsn(b.wal_lsn) - lsn(a.wal_lsn)) / 1024 : null;
  rows.push({
    dir,
    exp: env.EXPERIMENT,
    mode: env.DELIVERY_MODE,
    variant: [
      { '170': 'lent', '15': 'rapide' }[env.MOCK_LATENCY_P50_MS ?? ''] ?? (Number(env.MOCK_LATENCY_P50_MS || 0) > 0 ? `latence ${env.MOCK_LATENCY_P50_MS} ms` : null),
      Number(env.OUTBOX_WORKERS ?? 1) > 1 && `${env.OUTBOX_WORKERS} workers`, env.REDIS_FAULT && `redis ${env.REDIS_FAULT}`, env.REDIS_ARGS?.includes('appendonly yes') && 'AOF',
      env.EXPERIMENT === 'E06' && (env.E06_FAULT === 'lost' ? `réponses perdues ${Number(env.MOCK_ACCEPT_LOST_P) * 100} %` : `keep ${env.BULL_KEEP_JOBS}`),
      env.EXPERIMENT === 'E06' && `idem ${env.IDEMPOTENCY}`,
      `r${ctx.repetition ?? 1}`].filter(Boolean).join(', '),
    rate: Number(env.RATE),
    created: r.created,
    delivered: r.delivered,
    lost: r.lost,
    dup: r.duplicatedPayments,
    rejected: r.mockRejected,
    rateLimited: rxFile?.rateLimited ?? 0,
    p50: r.latencyMs.p50,
    p95: r.latencyMs.p95,
    p99: r.latencyMs.p99,
    apiP95: k6.http_req_duration?.['p(95)'] ?? null,
    dropped: k6.dropped_iterations?.count ?? 0,
    httpFail: k6.http_req_failed?.passes ?? k6.http_req_failed?.fails ?? null,
    catchUp,
    tail,
    throughput,
    settled: !!ev('settled'),
    // Validité (D73) : absente pour les runs antérieurs au garde-fou.
    valid: ctx.validity ? (ctx.validity.valid ? 'oui' : `**non** (trou ${ctx.validity.maxGapS} s)`) : '?',
    walPerMsg: wal !== null && r.created ? wal / r.created : null,
    commitsPerMsg: a && b && r.created ? (b.xact_commit - a.xact_commit) / r.created : null,
    updPerMsg: a && b && r.created ? (b.tup_updated - a.tup_updated) / r.created : null,
    appCpu,
    appMem,
    pgCpu: avg(per.postgres?.cpu ?? []),
    redisMaxMiB: redis.length ? Math.max(...redis.map((x) => x.used_memory ?? 0)) / 2 ** 20 : null,
    sampleGap: (() => {
      const ts = [...new Set(stats.map((s) => s.t))].sort((x, y) => x - y);
      return ts.length > 1 ? (ts.at(-1) - ts[0]) / (ts.length - 1) : null;
    })(),
  });
}

const out = [];
out.push('# Campagne de calibrage');
out.push('');
out.push('> Runs de **calibrage** : ces chiffres servent à fixer les seuils et les paramètres des runs officiels ; ce ne sont **pas** des résultats. « Perdus » compte aussi les messages encore en attente quand le run n\'est pas rattrapé (colonne « Rattrapé » à non) : ce sont alors des messages **non livrés à la fin**, pas des pertes.');
out.push('');
out.push('## Livraison');
out.push('');
out.push('Valide (D73) : « non » si un trou de plus de `MAX_SAMPLE_GAP_S` sépare deux relevés du retard (veille du Mac, VM suspendue) ; le run est alors à refaire. « ? » : run antérieur au garde-fou.');
out.push('');
out.push('| Exp | Config | Variante | Débit (req/s) | Valide | Créés | Livrés | Perdus | Doublons | Refus 503 | Refus 429 | Rattrapage (s) | Retard après charge (s) | Débit livré (msg/s) | Rattrapé |');
out.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
for (const x of rows) {
  if (x.error) { out.push(`| ${x.dir} | ${x.error} |`); continue; }
  out.push(`| ${x.exp} | ${x.mode} | ${x.variant || ''} | ${x.rate} | ${x.valid} | ${x.created} | ${x.delivered} | ${x.lost} | ${x.dup} | ${x.rejected} | ${x.rateLimited} | ${fmt(x.catchUp, 1)} | ${fmt(x.tail, 1)} | ${fmt(x.throughput, 1)} | ${x.settled ? 'oui' : '**non**'} |`);
}
out.push('');
out.push('## Latence');
out.push('');
out.push('Délai de bout en bout : création du paiement → première réception par le mock. Webhook : durée de la requête HTTP vue par k6.');
out.push('');
out.push('| Exp | Config | Variante | Débit | Bout en bout p50 / p95 / p99 (ms) | Webhook p95 (ms) | Itérations k6 abandonnées |');
out.push('|---|---|---|---|---|---|---|');
for (const x of rows.filter((x) => !x.error)) {
  out.push(`| ${x.exp} | ${x.mode} | ${x.variant || ''} | ${x.rate} | ${fmt(x.p50)} / ${fmt(x.p95)} / ${fmt(x.p99)} | ${fmt(x.apiP95, 1)} | ${x.dropped} |`);
}
out.push('');
out.push('## Ressources');
out.push('');
out.push('Processus applicatifs = api + workers + relay (le mock-mail fait partie du banc et n\'est pas compté). CPU : somme des moyennes par conteneur. Mémoire : somme des maxima.');
out.push('');
out.push('| Exp | Config | Variante | Débit | CPU app (%) | Mém app max (Mio) | CPU PostgreSQL (%) | WAL / msg (Kio) | Commits / msg | Updates / msg | Redis max (Mio) | Intervalle réel (s) |');
out.push('|---|---|---|---|---|---|---|---|---|---|---|---|');
for (const x of rows.filter((x) => !x.error)) {
  out.push(`| ${x.exp} | ${x.mode} | ${x.variant || ''} | ${x.rate} | ${fmt(x.appCpu, 1)} | ${fmt(x.appMem, 1)} | ${fmt(x.pgCpu, 1)} | ${fmt(x.walPerMsg, 2)} | ${fmt(x.commitsPerMsg, 2)} | ${fmt(x.updPerMsg, 2)} | ${fmt(x.redisMaxMiB, 2)} | ${fmt(x.sampleGap, 1)} |`);
}
out.push('');
out.push('## Dossiers');
out.push('');
for (const x of rows) out.push(`- \`${x.dir}\``);
console.log(out.join('\n'));
