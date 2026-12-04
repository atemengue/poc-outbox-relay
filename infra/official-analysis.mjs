// Analyse de la campagne OFFICIELLE : applique les critères figés de
// docs/POC_CANVAS.md (§ 4 et § 5) aux runs valides des sessions.
//
// Usage : node infra/official-analysis.mjs results/official_s1_*/runs.txt [...] > analyse.md
//
// Règles appliquées (rien n'est ajusté ici : tout vient du canvas) :
//   - comparaison D63 : « X fait mieux que Y » si les étendues des 3
//     répétitions ne se chevauchent pas ET si l'écart des moyennes vaut au
//     moins 10 % de la moyenne de Y (la référence) ; sinon « pas de différence » ;
//   - latence (D65) : p50 et p95 sur les messages des 3 répétitions réunies ;
//   - seuils métier (D67) : p95 E01 ≤ 5 s, rattrapage E02/E05 ≤ 60 s,
//     doublons 0 (sans réponse perdue) ou ≤ 1 par réponse perdue,
//     surcoût mémoire de D sur B ≤ 200 Mio ;
//   - perte = paiement jamais reçu dans un run rattrapé ; un run non rattrapé
//     d'E02, E03, E05 ou E06 est signalé comme anomalie.
// Une hypothèse dont les données manquent (session pas encore jouée) est
// marquée « en attente ».

import fs from 'node:fs';

const RULE = { minGap: 0.10 };
const LIMITS = { p95E01Ms: 5000, catchUpS: 60, memOverheadMiB: 200 };
const H5_RANGE_MS = [250, 1000];

// ── Lecture ──────────────────────────────────────────────────────────────
const readJson = (p) => (fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null);
const readJsonl = (p) =>
  fs.existsSync(p) ? fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
const pgTime = (s) => Date.parse(s.replace(' ', 'T').replace(/\+00$/, 'Z')) / 1000;
const lsn = (s) => { const [h, l] = s.split('/'); return parseInt(h, 16) * 2 ** 32 + parseInt(l, 16); };
const toMiB = (s) => {
  const m = /([\d.]+)\s*([KMG]i?B|B|kB)/.exec(s ?? '');
  if (!m) return 0;
  return Number(m[1]) * ({ B: 1 / 2 ** 20, kB: 1 / 1024, KiB: 1 / 1024, KB: 1 / 1024, MiB: 1, MB: 1, GiB: 1024, GB: 1024 }[m[2]] ?? 1);
};
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const quantile = (sorted, q) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)] : null);
const fmt = (v, d = 0) => (v === null || v === undefined || Number.isNaN(v) ? '–' : Number(v).toFixed(d));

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

function loadRun(dir) {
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

// ── Regroupement et règle D63 ─────────────────────────────────────────────
const lists = process.argv.slice(2);
if (!lists.length) { console.error('usage : node infra/official-analysis.mjs <runs.txt> [...]'); process.exit(2); }
const runs = lists.flatMap((f) => fs.readFileSync(f, 'utf8').split('\n').filter(Boolean)).map(loadRun).filter(Boolean);
const select = (f) => runs.filter(f);
const pick = (exp, cfg, extra = () => true) => select((x) => x.exp === exp && x.cfg === cfg && extra(x));

/** D63 : X fait mieux que Y ? better = 'lower' ou 'higher'. */
function better(xs, ys, dir) {
  if (xs.length < 3 || ys.length < 3) return { verdict: null, note: 'moins de 3 répétitions' };
  const mx = mean(xs), my = mean(ys);
  const sep = dir === 'lower' ? Math.max(...xs) < Math.min(...ys) : Math.min(...xs) > Math.max(...ys);
  const gap = my !== 0 ? Math.abs(mx - my) / Math.abs(my) : (mx === my ? 0 : Infinity);
  const goodSide = dir === 'lower' ? mx < my : mx > my;
  return { verdict: sep && goodSide && gap >= RULE.minGap, sep, gap, mx, my };
}
const pctGap = (c) => (c.gap === undefined ? '–' : `${fmt(c.gap * 100, 0)} %`);
const range = (xs, d = 1) => (xs.length ? `${fmt(Math.min(...xs), d)} à ${fmt(Math.max(...xs), d)}` : '–');
const pooled = (rs) => {
  const d = rs.flatMap((x) => x.delaysMs).sort((a, b) => a - b);
  return { n: d.length, p50: quantile(d, 0.5), p95: quantile(d, 0.95), mean: mean(d) };
};
const verdictLabel = (v) => (v === null ? '**en attente**' : v ? '**confirmée**' : '**réfutée**');

// ── Rapport ──────────────────────────────────────────────────────────────
const out = [];
const P = (s = '') => out.push(s);
P('# Campagne officielle : analyse');
P();
P(`> Critères figés de \`docs/POC_CANVAS.md\` (§ 4 et § 5), appliqués sans ajustement. ${runs.length} runs valides lus (${lists.join(', ')}).`);
P(`> Règle D63 : X fait mieux que Y si les étendues des 3 répétitions ne se chevauchent pas et si l'écart des moyennes vaut au moins ${RULE.minGap * 100} % de la moyenne de Y.`);
P();

const invalid = runs.filter((x) => x.valid === false);
if (invalid.length) P(`**Attention : ${invalid.length} run(s) invalide(s) dans les listes** (ne devraient pas y être).`), P();
const anomalies = runs.filter((x) => ['E02', 'E03', 'E05', 'E06'].includes(x.exp) && !x.settled);
if (anomalies.length) {
  P('**Anomalies : runs non rattrapés en E02, E03, E05 ou E06** (à analyser, § 5) :');
  for (const x of anomalies) P(`- ${x.exp} ${x.cfg} r${x.rep} : \`${x.dir}\``);
  P();
}

// Synthèse remplie au fil des sections.
const summary = [];

// H1
{
  P('## H1 : fiabilité (E02 à E06)');
  P();
  P('| Exp | Config | Variante | Perdus (r1, r2, r3) | Rattrapé |');
  P('|---|---|---|---|---|');
  const groups = new Map();
  for (const x of select((x) => ['E02', 'E03', 'E04', 'E05', 'E06'].includes(x.exp))) {
    const k = `${x.exp}|${x.cfg}|${x.aof ? 'AOF' : x.exp === 'E04' ? 'sans persistance' : x.e06 ?? ''}`;
    (groups.get(k) ?? groups.set(k, []).get(k)).push(x);
  }
  let bad = [], seen = 0;
  for (const [k, rs] of [...groups].sort()) {
    const [exp, cfg, v] = k.split('|');
    rs.sort((a, b) => a.rep - b.rep);
    P(`| ${exp} | ${cfg} | ${v} | ${rs.map((x) => x.lost).join(', ')} | ${rs.every((x) => x.settled) ? 'oui' : '**non**'} |`);
    if (cfg === 'B' || cfg === 'B×10' || cfg === 'D') {
      const excluded = cfg === 'D' && exp === 'E04' && v === 'sans persistance';
      if (!excluded) { seen++; if (rs.some((x) => x.settled && x.lost > 0)) bad.push(`${exp} ${cfg} ${v}`); }
    }
  }
  const done = ['E02', 'E03', 'E04', 'E05', 'E06'].every((e) => runs.some((x) => x.exp === e));
  const v = bad.length ? false : done ? true : null;
  P();
  P(`Verdict H1 : ${verdictLabel(v)}${bad.length ? ` (pertes : ${bad.join(' ; ')})` : ''}${!done ? ' (expériences manquantes)' : ''}. Prédictions sur A et C : rapportées dans le tableau.`);
  P();
  summary.push(['H1', v]);
}

// H2
{
  P('## H2 : faille de D sans persistance Redis (E04)');
  P();
  P('Condition (canvas § 5) : lignes `published` au dernier relevé avant le kill. Répartition des jobs BullMQ au même relevé : en attente (wait + delayed + prioritized) / en cours (active).');
  P();
  P('| Variante | Lignes published au kill (r1, r2, r3) | Jobs en attente / en cours | Perdus (r1, r2, r3) |');
  P('|---|---|---|---|');
  const noAof = pick('E04', 'D', (x) => !x.aof).sort((a, b) => a.rep - b.rep);
  const aof = pick('E04', 'D', (x) => x.aof).sort((a, b) => a.rep - b.rep);
  for (const [name, rs] of [['sans persistance', noAof], ['AOF', aof]]) {
    const q = rs.map((x) => (x.queueAtKill ? `${x.queueAtKill.wait + x.queueAtKill.delayed + x.queueAtKill.prioritized} / ${x.queueAtKill.active}` : '?'));
    P(`| ${name} | ${rs.map((x) => x.jobsAtKill ?? '?').join(', ')} | ${q.join(' ; ')} | ${rs.map((x) => x.lost).join(', ')} |`);
  }
  let v = null;
  if (noAof.length >= 3 && aof.length >= 3) {
    const withJobs = noAof.filter((x) => (x.jobsAtKill ?? 0) > 0);
    const lostNoAof = withJobs.reduce((s, x) => s + x.lost, 0);
    v = aof.every((x) => x.lost === 0) && !(withJobs.length > 0 && lostNoAof === 0);
    if (withJobs.length === 0) P(), P('Aucun job dans Redis au moment du kill sans persistance : la condition de H2 n\'est pas réunie (signal faible, limite 2 du canvas).');
  }
  P();
  P(`Verdict H2 : ${verdictLabel(v)}.`);
  P();
  summary.push(['H2', v]);
}

// H3
{
  P('## H3 : doublons, limite du « au moins une fois » (E06)');
  P();
  P('| Variante | Doublons (r1, r2, r3) | Réponses perdues (r1, r2, r3) |');
  P('|---|---|---|');
  const groups = {};
  for (const x of pick('E06', 'D')) (groups[x.e06] ??= []).push(x);
  for (const [k, rs] of Object.entries(groups).sort()) {
    rs.sort((a, b) => a.rep - b.rep);
    P(`| ${k} | ${rs.map((x) => x.dup).join(', ')} | ${rs.map((x) => x.lostResponses).join(', ')} |`);
  }
  let v = null;
  const crash = Object.entries(groups).filter(([k]) => k.startsWith('crash')).flatMap(([, rs]) => rs);
  const lostOn = groups['lost, idem on'] ?? [], lostOff = groups['lost, idem off'] ?? [];
  if (crash.length >= 6 && lostOn.length >= 3 && lostOff.length >= 3) {
    const c1 = crash.every((x) => x.dup === 0);
    const c2 = [...lostOn, ...lostOff].every((x) => x.dup <= x.lostResponses);
    const reduces = better(lostOn.map((x) => x.dup), lostOff.map((x) => x.dup), 'lower');
    v = c1 && c2 && !reduces.verdict;
    P();
    P(`Crash sans doublon : ${c1 ? 'oui' : 'non'} ; doublons ≤ réponses perdues : ${c2 ? 'oui' : 'non'} ; l'idempotence réduit les doublons (D63) : ${reduces.verdict ? 'oui' : 'non'} (écart ${pctGap(reduces)}).`);
  }
  P();
  P(`Verdict H3 : ${verdictLabel(v)}.`);
  P();
  summary.push(['H3', v]);
}

// H4 + seuil de rattrapage
{
  P('## H4 : rattrapage après une panne du tiers (E02) ; seuil ≤ 60 s (E02, E05)');
  P();
  P('| Exp | Config | Rattrapage (s), étendue | Moyenne | ≤ 60 s |');
  P('|---|---|---|---|---|');
  for (const [exp, cfgs] of [['E02', ['B', 'B×10', 'C', 'D']], ['E05', ['D']]]) {
    for (const c of cfgs) {
      const xs = pick(exp, c).map((x) => x.catchUpS).filter((v) => v !== null);
      if (!xs.length) continue;
      P(`| ${exp} | ${c} | ${range(xs)} | ${fmt(mean(xs), 1)} | ${xs.every((v) => v <= LIMITS.catchUpS) ? 'oui' : '**non**'} |`);
    }
  }
  const d = pick('E02', 'D').map((x) => x.catchUpS), b = pick('E02', 'B').map((x) => x.catchUpS);
  const c = better(d, b, 'lower');
  P();
  P(`D rattrape plus vite que B (D63) : ${c.verdict === null ? 'en attente' : c.verdict ? 'oui' : 'non'} (étendues séparées : ${c.sep ? 'oui' : 'non'}, écart ${pctGap(c)}).`);
  P();
  P(`Verdict H4 : ${verdictLabel(c.verdict)}.`);
  P();
  summary.push(['H4', c.verdict]);
}

// H5 + seuil p95 E01
{
  P('## H5 : latence nominale (E01) ; seuil p95 ≤ 5 s');
  P();
  P('Messages des 3 répétitions réunis (D65).');
  P();
  P('| Niveau | Config | Messages | p50 (ms) | p95 (ms) | Moyenne (ms) | p95 ≤ 5 s | Surcoût p50 sur C (ms) |');
  P('|---|---|---|---|---|---|---|---|');
  let ok = true, any = false;
  for (const level of ['lent', 'rapide']) {
    const c = pooled(pick('E01', 'C', (x) => x.level === level));
    for (const cfg of ['A', 'B', 'B×10', 'C', 'D']) {
      const rs = pick('E01', cfg, (x) => x.level === level);
      if (!rs.length) continue;
      const p = pooled(rs);
      const over = c.n ? p.p50 - c.p50 : null;
      if ((cfg === 'B' || cfg === 'D') && over !== null) {
        any = true;
        if (over < H5_RANGE_MS[0] || over > H5_RANGE_MS[1]) ok = false;
      }
      P(`| ${level} | ${cfg} | ${p.n} | ${fmt(p.p50)} | ${fmt(p.p95)} | ${fmt(p.mean)} | ${p.p95 <= LIMITS.p95E01Ms ? 'oui' : '**non**'} | ${cfg === 'C' ? '–' : fmt(over)} |`);
    }
  }
  const v = any ? ok : null;
  P();
  P(`Verdict H5 (surcoût de B et D dans [${H5_RANGE_MS.join(' ; ')}] ms, deux niveaux) : ${verdictLabel(v)}.`);
  P();
  summary.push(['H5', v]);
}

// H6
{
  P('## H6 : charge élevée (E07), débit livré');
  P();
  P('Débit livré (msg/s) sur la seconde moitié de la fenêtre de charge.');
  P();
  P('| Niveau | Débit envoyé | B | B×10 | C | D | H6a : D mieux que B | H6b : D mieux que B×10 |');
  P('|---|---|---|---|---|---|---|---|');
  const v6a = [], v6b = [];
  for (const [level, rate] of [['lent', 24], ['lent', 60], ['rapide', 224], ['rapide', 560]]) {
    const g = (cfg) => pick('E07', cfg, (x) => x.level === level && x.rate === rate).map((x) => x.deliveredRate).filter((v) => v !== null);
    const [B, B10, C, D] = ['B', 'B×10', 'C', 'D'].map(g);
    if (!D.length) continue;
    const a = better(D, B, 'higher'), b = better(D, B10, 'higher');
    v6a.push(a.verdict); v6b.push(b.verdict);
    P(`| ${level} | ${rate} | ${range(B)} | ${range(B10)} | ${range(C)} | ${range(D)} | ${a.verdict === null ? '–' : a.verdict ? `oui (${pctGap(a)})` : `non (${pctGap(a)})`} | ${b.verdict === null ? '–' : b.verdict ? `oui (${pctGap(b)})` : `non (${pctGap(b)})`} |`);
  }
  const all = (vs) => (vs.length < 4 || vs.includes(null) ? null : vs.every(Boolean));
  const h6a = all(v6a);
  const h6b = v6b.length < 4 || v6b.includes(null) ? null : !v6b.some(Boolean);
  P();
  P(`Verdict H6a (D mieux que B partout) : ${verdictLabel(h6a)}. Verdict H6b (D jamais mieux que B×10) : ${verdictLabel(h6b)}.`);
  P();
  summary.push(['H6a', h6a], ['H6b', h6b]);
}

// H7
{
  P('## H7 : coût de D face à B (E01, E07) ; surcoût mémoire ≤ 200 Mio');
  P();
  P('Mémoire : maximum de la somme des conteneurs applicatifs (Redis compris pour C et D, mock exclu). CPU rapporté sans verdict (D66).');
  P();
  P('| Exp | Niveau | Débit | Mémoire B (Mio) | Mémoire D (Mio) | D plus que B | Surcoût moyen | WAL/msg B (Kio) | WAL/msg D (Kio) | D plus que B | CPU B / D (%) |');
  P('|---|---|---|---|---|---|---|---|---|---|---|');
  const combos = [['E01', 'lent', 2.5], ['E01', 'rapide', 16], ['E07', 'lent', 24], ['E07', 'lent', 60], ['E07', 'rapide', 224], ['E07', 'rapide', 560]];
  const refuted = [], seen = [], overBudget = [];
  for (const [exp, level, rate] of combos) {
    const g = (cfg, k) => pick(exp, cfg, (x) => x.level === level && x.rate === rate).map((x) => x[k]).filter((v) => v !== null);
    const mB = g('B', 'memMaxMiB'), mD = g('D', 'memMaxMiB'), wB = g('B', 'walKiBPerMsg'), wD = g('D', 'walKiBPerMsg');
    if (!mD.length || !mB.length) continue;
    const cm = better(mD, mB, 'higher'), cw = better(wD, wB, 'higher');
    const over = mean(mD) - mean(mB);
    if (over > LIMITS.memOverheadMiB) overBudget.push(`${exp} ${level} ${rate}`);
    if (cm.verdict !== null && cw.verdict !== null) { seen.push(1); if (!cm.verdict && !cw.verdict) refuted.push(`${exp} ${level} ${rate}`); }
    P(`| ${exp} | ${level} | ${rate} | ${range(mB)} | ${range(mD)} | ${cm.verdict ? 'oui' : 'non'} (${pctGap(cm)}) | ${fmt(over)} Mio | ${range(wB, 2)} | ${range(wD, 2)} | ${cw.verdict ? 'oui' : 'non'} (${pctGap(cw)}) | ${fmt(mean(g('B', 'cpuMean')), 1)} / ${fmt(mean(g('D', 'cpuMean')), 1)} |`);
  }
  const v = seen.length < combos.length ? (refuted.length ? false : null) : !refuted.length;
  P();
  P(`Verdict H7 : ${verdictLabel(v)}${refuted.length ? ` (D ne coûte pas plus que B en mémoire ni en WAL : ${refuted.join(' ; ')})` : ''}. Surcoût mémoire au-delà de 200 Mio : ${overBudget.length ? overBudget.join(' ; ') : 'aucun'}.`);
  P();
  summary.push(['H7', v]);
}

// Doublons hors E06 (seuil D67)
{
  const d = select((x) => x.exp !== 'E06' && (x.cfg === 'B' || x.cfg === 'B×10' || x.cfg === 'D') && x.dup > 0);
  P('## Seuil de doublons hors E06 (0 sans réponse perdue)');
  P();
  P(d.length ? d.map((x) => `- ${x.exp} ${x.cfg} r${x.rep} : ${x.dup} doublon(s)`).join('\n') : 'Aucun doublon en B, B×10 ou D hors E06.');
  P();
}

P('## Synthèse');
P();
P('| Hypothèse | Verdict |');
P('|---|---|');
for (const [h, v] of summary) P(`| ${h} | ${verdictLabel(v)} |`);
P('| H8 | voir `docs/GRILLE_COMPLEXITE.md` (décompte sur le code, D82) |');
P();
P('H3, H6a et H6b ont été reformulées après le calibrage : leur verdict est un constat confirmé, pas une prédiction vérifiée (canvas, § 4).');
console.log(out.join('\n'));
