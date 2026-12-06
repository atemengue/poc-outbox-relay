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
import { fmt, loadRuns, mean, pooled } from './official-lib.mjs';

const RULE = { minGap: 0.10 };
const LIMITS = { p95E01Ms: 5000, catchUpS: 60, memOverheadMiB: 200 };
const H5_RANGE_MS = [250, 1000];

// ── Regroupement et règle D63 ─────────────────────────────────────────────
const lists = process.argv.slice(2);
if (!lists.length) { console.error('usage : node infra/official-analysis.mjs <runs.txt> [...]'); process.exit(2); }
const runs = loadRuns(lists);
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
