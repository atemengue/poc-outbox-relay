// Indicateurs de capacité d'un palier (D34) et rapport de la phase 1.
//
// Usage :
//   node infra/capacity-report.mjs --ratio <dossier-de-run>   → affiche le ratio seul
//   node infra/capacity-report.mjs <steps.tsv> [STOP_RATIO]    → rapport Markdown
//
// steps.tsv : une ligne par palier, « niveau<TAB>config<TAB>débit<TAB>dossier ».
//
// Indicateurs, calculés sur la SECONDE MOITIÉ de la fenêtre de charge (la
// fenêtre va du premier au dernier paiement créé) :
//   - ratio livré / envoyé : paiements distincts livrés par seconde, divisés
//     par les paiements créés par seconde ;
//   - débit livré (msg/s) : en saturation, c'est une estimation de la capacité ;
//   - pente du retard (msg/s) : régression linéaire du retard ;
//   - résorption (s) : du dernier paiement créé au premier relevé où le
//     retard est nul (null si jamais nul avant la fin du run).
// Retard = outbox pending + published (B, D) ou jobs dans la file (C).
//
// Verdict (D40) : un palier est tenu si ratio >= 0,98, pente du retard
// <= 2 % du débit envoyé et résorption <= 5 s. Capacité = plus haut palier
// tenu.
const MARGINS = { ratio: 0.98, slopeShare: 0.02, drainS: 5 };
export const held = (x) =>
  x.ratio !== null && x.ratio >= MARGINS.ratio &&
  x.backlogSlope !== null && x.backlogSlope <= MARGINS.slopeShare * x.rate &&
  x.drainS !== null && x.drainS <= MARGINS.drainS;

import fs from 'node:fs';

const readJson = (p) => (fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null);
const readJsonl = (p) =>
  fs.existsSync(p) ? fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
const fmt = (v, d = 0) => (v === null || v === undefined || Number.isNaN(v) ? '-' : Number(v).toFixed(d));

/** Valeur interpolée linéairement à l'instant t dans une série [{t, v}] triée. */
function at(series, t) {
  if (!series.length) return null;
  if (t <= series[0].t) return series[0].v;
  for (let i = 1; i < series.length; i++) {
    const a = series[i - 1], b = series[i];
    if (t <= b.t) return a.v + ((b.v - a.v) * (t - a.t)) / (b.t - a.t);
  }
  return series.at(-1).v;
}

/** Pente (unités par seconde) par moindres carrés. */
function slope(points) {
  if (points.length < 2) return null;
  const n = points.length;
  const mt = points.reduce((s, p) => s + p.t, 0) / n;
  const mv = points.reduce((s, p) => s + p.v, 0) / n;
  let num = 0, den = 0;
  for (const p of points) { num += (p.t - mt) * (p.v - mv); den += (p.t - mt) ** 2; }
  return den ? num / den : null;
}

export function indicators(dir) {
  const ctx = readJson(`${dir}/context.json`);
  const r = readJson(`${dir}/reconcile.json`);
  if (!ctx || !r) return { dir, error: 'run incomplet' };
  const mode = ctx.env.DELIVERY_MODE;

  const created = fs.existsSync(`${dir}/payments.csv`)
    ? fs.readFileSync(`${dir}/payments.csv`, 'utf8').trim().split('\n').slice(1)
        .map((l) => Date.parse(l.split(',')[1].replace(' ', 'T').replace(/\+00$/, 'Z')) / 1000)
        .sort((a, b) => a - b)
    : [];
  if (created.length < 2) return { dir, mode, error: 'pas assez de paiements' };
  const c0 = created[0], c1 = created.at(-1), mid = (c0 + c1) / 2;

  const bl = readJsonl(`${dir}/backlog.jsonl`);
  const backlogOf = (x) => mode === 'bullmq'
    ? (x.queue ? x.queue.wait + x.queue.active + x.queue.delayed + x.queue.prioritized : null)
    : (x.outbox ? x.outbox.pending + x.outbox.published : null);
  const backlog = bl.map((x) => ({ t: x.t, v: backlogOf(x) })).filter((p) => p.v !== null);
  const delivered = bl.filter((x) => x.mock).map((x) => ({ t: x.t, v: x.mock.distinctPayments }));

  const offeredRate = created.filter((t) => t >= mid).length / (c1 - mid);
  const d0 = at(delivered, mid), d1 = at(delivered, c1);
  const deliveredRate = d0 !== null && d1 !== null ? (d1 - d0) / (c1 - mid) : null;
  const drainAt = backlog.find((p) => p.t >= c1 && p.v === 0);
  const k6 = readJson(`${dir}/k6-summary.json`)?.metrics ?? {};

  return {
    dir,
    mode,
    rate: Number(ctx.env.RATE),
    created: r.created,
    notDelivered: r.lost,
    ratio: deliveredRate !== null ? deliveredRate / offeredRate : null,
    offeredRate,
    deliveredRate,
    backlogSlope: slope(backlog.filter((p) => p.t >= mid && p.t <= c1)),
    backlogMax: backlog.length ? Math.max(...backlog.map((p) => p.v)) : null,
    drainS: drainAt ? drainAt.t - c1 : null,
    p50: r.latencyMs.p50,
    p95: r.latencyMs.p95,
    apiP95: k6.http_req_duration?.['p(95)'] ?? null,
    dropped: k6.dropped_iterations?.count ?? 0,
    samples: backlog.length,
  };
}

const args = process.argv.slice(2);
if (args[0] === '--ratio') {
  const x = indicators(args[1]);
  console.log(x.ratio === null || x.ratio === undefined ? 'NaN' : x.ratio.toFixed(3));
  process.exit(0);
}
if (!args[0]) {
  console.error('usage : node infra/capacity-report.mjs --ratio <dossier> | <steps.tsv> [STOP_RATIO]');
  process.exit(2);
}

const stopRatio = Number(args[1] ?? 'NaN');
const steps = fs.readFileSync(args[0], 'utf8').split('\n').filter(Boolean).map((l) => {
  const [level, mode, rate, dir] = l.split('\t');
  return { level, mode, rate: Number(rate), dir };
});

const out = [];
out.push('# Phase 1 : capacité');
out.push('');
out.push(`> Calibrage, pas des résultats. Verdict selon D40 : palier **tenu** si ratio ≥ ${MARGINS.ratio}, pente du retard ≤ ${MARGINS.slopeShare * 100} % du débit envoyé et résorption ≤ ${MARGINS.drainS} s. Capacité = plus haut palier tenu.`);
out.push('');
out.push('Indicateurs sur la seconde moitié de la fenêtre de charge. Ratio = débit livré / débit envoyé. Pente : évolution du retard (msg/s, positive = le retard grossit). Résorption : délai entre le dernier paiement créé et le premier relevé sans retard ; « non » = pas résorbé avant la fin du run.');
if (!Number.isNaN(stopRatio)) out.push(`\nRègle d'arrêt de la montée (heuristique, pas un verdict) : ratio < ${stopRatio}.`);
out.push('');

const groups = new Map();
for (const s of steps) {
  const k = `${s.level} | ${s.mode}`;
  (groups.get(k) ?? groups.set(k, []).get(k)).push(s);
}
for (const [k, list] of groups) {
  out.push(`## ${k}`);
  out.push('');
  out.push('| Débit envoyé (req/s) | Tenu (D40) | Créés | Ratio | Débit livré (msg/s) | Pente retard (msg/s) | Retard max | Résorption (s) | Non livrés à la fin | Bout en bout p50 / p95 (ms) | Webhook p95 (ms) | k6 abandonnées | Relevés |');
  out.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  let capacity = null;
  for (const s of list.sort((a, b) => a.rate - b.rate)) {
    const x = indicators(s.dir);
    if (x.error) { out.push(`| ${s.rate} | ${x.error} |`); continue; }
    const stop = !Number.isNaN(stopRatio) && x.ratio !== null && x.ratio < stopRatio ? ' (arrêt)' : '';
    const ok = held(x);
    if (ok) capacity = Math.max(capacity ?? 0, s.rate);
    out.push(`| ${s.rate}${stop} | ${ok ? 'oui' : '**non**'} | ${x.created} | ${fmt(x.ratio, 2)} | ${fmt(x.deliveredRate, 1)} | ${fmt(x.backlogSlope, 1)} | ${fmt(x.backlogMax)} | ${x.drainS === null ? 'non' : fmt(x.drainS, 1)} | ${x.notDelivered} | ${fmt(x.p50)} / ${fmt(x.p95)} | ${fmt(x.apiP95, 1)} | ${x.dropped} | ${x.samples} |`);
  }
  out.push('');
  out.push(`**Capacité (D40) : ${capacity === null ? 'aucun palier tenu' : capacity + ' req/s'}.**`);
  out.push('');
}
out.push('## Dossiers');
out.push('');
for (const s of steps) out.push(`- ${s.level} ${s.mode} ${s.rate} : \`${s.dir}\``);
console.log(out.join('\n'));
