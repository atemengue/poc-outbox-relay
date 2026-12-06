// Figures SVG de l'ADR, calculées depuis les runs officiels avec les mêmes
// définitions que l'analyse (infra/official-lib.mjs).
//
// Usage : node infra/adr-figures.mjs results/official_s*/runs.txt
// Produit : docs/img/*.svg (versionnés ; les runs ne le sont pas).

import fs from 'node:fs';
import { loadRuns, mean, pooled } from './official-lib.mjs';

const lists = process.argv.slice(2);
if (!lists.length) { console.error('usage : node infra/adr-figures.mjs <runs.txt> [...]'); process.exit(2); }
const runs = loadRuns(lists);
const OUT = 'docs/img';
fs.mkdirSync(OUT, { recursive: true });

// ── Style (fond blanc : lisible aussi sur une page sombre) ─────────────────
const INK = '#1f2328', QUIET = '#59636e', AXIS = '#9aa1a9', REF = '#59636e';
const ACCENT = '#2563eb', CRIT = '#d1242f';
const FILL = { A: '#e3e6ea', B: '#cdd2d8', 'B×10': '#959da7', C: '#b3b9c1', D: ACCENT };
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const fr = (v, d = 0) => Number(v).toLocaleString('fr-CA', { minimumFractionDigits: d, maximumFractionDigits: d });
const text = (x, y, s, o = {}) =>
  `<text x="${x}" y="${y}" font-size="${o.size ?? 12}"${o.anchor ? ` text-anchor="${o.anchor}"` : ''}${o.bold ? ' font-weight="600"' : ''} fill="${o.fill ?? INK}">${esc(s)}</text>`;
const svg = (h, body, label) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 760 ${h}" width="760" height="${h}" role="img" aria-label="${esc(label)}" font-family="Helvetica, Arial, sans-serif">\n<rect width="760" height="${h}" fill="#ffffff"/>\n${body}\n</svg>\n`;
const write = (name, content) => { fs.writeFileSync(`${OUT}/${name}`, content); console.log(`${OUT}/${name}`); };
const sel = (f) => runs.filter(f);
const avg = (rs, k) => mean(rs.map((x) => x[k]).filter((v) => v !== null));

// ── Graphique en barres groupées, un ou plusieurs panneaux ────────────────
// panels : [{ name, max, ref?: {value, label}, groups: [{ label, bars: [{ name, value, lo?, hi? }] }] }]
function bars({ title, subtitle, panels, format, unit, source }) {
  const y0 = 118, base = 318, gap = 32, width = (712 - gap * (panels.length - 1)) / panels.length;
  const out = [text(24, 34, title, { size: 16, bold: true }), text(24, 56, subtitle, { size: 12, fill: QUIET })];
  panels.forEach((p, pi) => {
    const x0 = 24 + pi * (width + gap), left = p.ref ? 52 : 4, Y = (v) => base - (v / p.max) * (base - y0);
    if (p.name) out.push(text(x0 + left, 96, p.name, { size: 13, bold: true }));
    out.push(`<line x1="${x0 + left}" x2="${x0 + width}" y1="${base}" y2="${base}" stroke="${AXIS}"/>`);
    if (p.ref) {
      out.push(`<line x1="${x0 + left}" x2="${x0 + width}" y1="${Y(p.ref.value)}" y2="${Y(p.ref.value)}" stroke="${REF}" stroke-dasharray="4 4"/>`);
      p.ref.label.forEach((l, i) => out.push(text(x0 + left - 6, Y(p.ref.value) - 2 + i * 13, l, { size: 10.5, anchor: 'end', fill: QUIET })));
    }
    const gw = (width - left) / p.groups.length;
    p.groups.forEach((g, gi) => {
      const n = g.bars.length, step = Math.min(34, (gw - 16) / n), bw = step - 6;
      const gx = x0 + left + gi * gw + (gw - n * step) / 2;
      g.bars.forEach((b, i) => {
        const cx = gx + i * step + step / 2, top = Y(b.value);
        out.push(`<rect x="${cx - bw / 2}" y="${top}" width="${bw}" height="${base - top}" fill="${FILL[b.name] ?? FILL.B}"><title>${esc(`${b.name} : ${format(b.value)} ${unit}`)}</title></rect>`);
        if (b.lo !== undefined) {
          out.push(`<g stroke="${INK}" stroke-width="1"><line x1="${cx}" x2="${cx}" y1="${Y(b.lo)}" y2="${Y(b.hi)}"/><line x1="${cx - 4}" x2="${cx + 4}" y1="${Y(b.lo)}" y2="${Y(b.lo)}"/><line x1="${cx - 4}" x2="${cx + 4}" y1="${Y(b.hi)}" y2="${Y(b.hi)}"/></g>`);
        }
        // Valeur au-dessus de la barre ; si elle croiserait la ligne de limite,
        // dans le haut de la barre (en blanc sur la barre d'accent).
        const above = (b.hi !== undefined ? Y(b.hi) : top) - 6;
        const crosses = p.ref && above >= Y(p.ref.value) - 3 && above - 11 <= Y(p.ref.value) + 3;
        const inside = crosses && base - top > 30;
        out.push(text(cx, inside ? top + 15 : above, format(b.value), { size: 10.5, anchor: 'middle', bold: b.name === 'D', fill: inside && b.name === 'D' ? '#ffffff' : INK }));
        out.push(text(cx, base + 15, b.name, { size: 10.5, anchor: 'middle', fill: QUIET }));
      });
      out.push(text(gx + (n * step) / 2, base + 34, g.label, { size: 11.5, anchor: 'middle' }));
    });
  });
  out.push(text(24, base + 62, source, { size: 10.5, fill: QUIET }));
  return svg(base + 76, out.join('\n'), title);
}
const SRC = 'Source : campagne officielle du 2026-12-04, moyenne des 3 répétitions (docs/RESULTATS.md).';

// ── Pertes par panne (H1) ─────────────────────────────────────────────────
{
  const lost = (exp, cfg, f = () => true) => avg(sel((x) => x.exp === exp && x.cfg === cfg && f(x)), 'lost');
  const group = (label, exp, cfgs, f) => ({ label, bars: cfgs.map((c) => ({ name: c, value: lost(exp, c, f) })) });
  write('h1-pertes.svg', bars({
    title: 'Seules A et C perdent des courriels ; B et D n’en perdent aucun',
    subtitle: 'Courriels perdus par run, moyenne des 3 répétitions',
    panels: [{ max: 200, groups: [
      group('E02 : tiers en panne 10 s', 'E02', ['A', 'B', 'B×10', 'C', 'D']),
      group('E03 : crash de l’API', 'E03', ['A', 'B', 'C', 'D']),
      group('E04 : Redis tué, sans AOF', 'E04', ['C', 'D'], (x) => !x.aof),
      group('E04 : Redis tué, avec AOF', 'E04', ['C', 'D'], (x) => x.aof),
    ] }],
    format: (v) => fr(v), unit: 'perdus', source: SRC,
  }));
}

// ── Rattrapage (H4) ───────────────────────────────────────────────────────
{
  const g = (c) => { const xs = sel((x) => x.exp === 'E02' && x.cfg === c).map((x) => x.catchUpS); return { name: c, value: mean(xs), lo: Math.min(...xs), hi: Math.max(...xs) }; };
  write('h4-rattrapage.svg', bars({
    title: 'D rattrape plus vite que B, mais pas plus vite que B×10',
    subtitle: 'E02 : secondes entre la fin d’une panne du tiers de 10 s et la dernière livraison retardée (barre : moyenne ; trait : étendue)',
    panels: [{ max: 12, groups: [{ label: 'Panne du tiers de 10 s, 2,5 req/s', bars: ['B', 'B×10', 'C', 'D'].map(g) }] }],
    format: (v) => fr(v, 1), unit: 's', source: SRC + ' Seuil métier : 60 s.',
  }));
}

// ── Latence nominale (H5) ─────────────────────────────────────────────────
{
  const g = (level) => ({ label: level === 'lent' ? 'Tiers lent (p50 170 ms)' : 'Tiers rapide (p50 15 ms)',
    bars: ['A', 'B', 'B×10', 'C', 'D'].map((c) => ({ name: c, value: pooled(sel((x) => x.exp === 'E01' && x.cfg === c && x.level === level)).p50 })) });
  write('h5-latence.svg', bars({
    title: 'Le polling ajoute quelques centaines de millisecondes à B et D',
    subtitle: 'E01 : délai de bout en bout p50 en ms, messages des 3 répétitions réunis',
    panels: [{ max: 1000, groups: [g('lent'), g('rapide')] }],
    format: (v) => fr(v), unit: 'ms', source: SRC.replace('moyenne des 3 répétitions', '3 répétitions réunies') + ' Seuil métier : p95 ≤ 5 s.',
  }));
}

// ── Débit livré (H6) ──────────────────────────────────────────────────────
{
  const g = (level, rate) => ({ label: `${rate} req/s envoyées`,
    bars: ['B', 'B×10', 'C', 'D'].map((c) => ({ name: c, value: avg(sel((x) => x.exp === 'E07' && x.cfg === c && x.level === level && x.rate === rate), 'deliveredRate') })) });
  write('h6-debit.svg', bars({
    title: 'D livre autant que B×10, environ 5 fois plus que B',
    subtitle: 'E07 : débit livré en msg/s ; à 125 % de la capacité, le fournisseur devient le goulot',
    panels: [
      { name: 'Tiers lent (p50 170 ms)', max: 30, ref: { value: 24, label: ['limite', '24/s'] }, groups: [g('lent', 24), g('lent', 60)] },
      { name: 'Tiers rapide (p50 15 ms)', max: 280, ref: { value: 224, label: ['limite', '224/s'] }, groups: [g('rapide', 224), g('rapide', 560)] },
    ],
    format: (v) => (v >= 100 ? fr(v) : fr(v, 1)), unit: 'msg/s', source: SRC,
  }));
}

// ── Mémoire (H7) ──────────────────────────────────────────────────────────
{
  const g = (level, rate) => ({ label: `${rate} req/s (tiers ${level})`,
    bars: ['B', 'B×10', 'C', 'D'].map((c) => ({ name: c, value: avg(sel((x) => x.exp === 'E07' && x.cfg === c && x.level === level && x.rate === rate), 'memMaxMiB') })) });
  write('h7-memoire.svg', bars({
    title: 'À 560 req/s, D tient en 536 Mio, B×10 monte à 1,9 Gio',
    subtitle: 'E07 : mémoire applicative maximale en Mio (Redis compté pour C et D)',
    panels: [{ max: 2300, ref: { value: 2048, label: ['VPS de', '2 Go'] }, groups: [g('lent', 24), g('lent', 60), g('rapide', 224), g('rapide', 560)] }],
    format: (v) => fr(v), unit: 'Mio', source: SRC,
  }));
}

// ── Schémas (sans données) ────────────────────────────────────────────────
const marker = (id, color) => `<marker id="${id}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="${color}"/></marker>`;
const box = (cx, cy, w, lines, kind = 'n') => {
  const stroke = kind === 'tx' ? ACCENT : kind === 'bad' ? CRIT : AXIS;
  const fill = kind === 'tx' ? '#e8effd' : kind === 'bad' ? '#fbe9ea' : '#ffffff';
  const t = lines.map((l, i) => text(cx, cy + 4 - (lines.length - 1) * 7.5 + i * 15, l, { size: 12.5, anchor: 'middle', bold: kind !== 'n' }));
  return `<rect x="${cx - w / 2}" y="${cy - 22}" width="${w}" height="44" rx="8" fill="${fill}" stroke="${stroke}" stroke-width="${kind === 'n' ? 1.25 : 2}"/>${t.join('')}`;
};
const arrow = (d, bad) => `<path d="${d}" fill="none" stroke="${bad ? CRIT : AXIS}" stroke-width="${bad ? 2 : 1.25}" marker-end="url(#${bad ? 'bad' : 'ok'})"/>`;

{
  const c = [88, 234, 380, 526, 672], y = [124, 220, 316, 412], W = 128, h = W / 2;
  const row = (i, name) => text(24, y[i] - 34, name, { size: 13, bold: true });
  const tiers = (i) => box(c[4], y[i], W, ['Fournisseur', 'de courriel']);
  const body = [
    `<defs>${marker('ok', AXIS)}${marker('bad', CRIT)}</defs>`,
    text(24, 34, 'Seules B et D écrivent le courriel dans la transaction du paiement', { size: 16, bold: true }),
    row(0, 'A · Appel direct (fire-and-forget)'), box(c[0], y[0], W, ['COMMIT', 'paiement']), tiers(0),
    arrow(`M${c[0] + h} ${y[0]}H${c[4] - h}`, true), text(380, y[0] - 8, 'appel direct, échec avalé', { size: 11.5, anchor: 'middle', fill: QUIET }),
    row(1, 'B · Outbox seule (B×N : N workers)'), box(c[0], y[1], W, ['paiement', '+ ligne outbox'], 'tx'), box(c[3], y[1], W, ['worker outbox', '(polling)']), tiers(1),
    arrow(`M${c[0] + h} ${y[1]}H${c[3] - h}`), arrow(`M${c[3] + h} ${y[1]}H${c[4] - h}`), text((c[0] + c[3]) / 2, y[1] - 8, 'lecture SKIP LOCKED', { size: 11.5, anchor: 'middle', fill: QUIET }),
    row(2, 'C · BullMQ seul'), box(c[0], y[2], W, ['COMMIT', 'paiement']), box(c[2], y[2], W, ['Redis', '(file BullMQ)']), box(c[3], y[2], W, ['bull-worker']), tiers(2),
    arrow(`M${c[0] + h} ${y[2]}H${c[2] - h}`, true), arrow(`M${c[2] + h} ${y[2]}H${c[3] - h}`), arrow(`M${c[3] + h} ${y[2]}H${c[4] - h}`),
    text((c[0] + c[2]) / 2, y[2] - 8, 'queue.add hors transaction', { size: 11.5, anchor: 'middle', fill: QUIET }),
    row(3, 'D · Outbox + relay + BullMQ'), box(c[0], y[3], W, ['paiement', '+ ligne outbox'], 'tx'), box(c[1], y[3], W, ['relay']), box(c[2], y[3], W, ['Redis', '(file BullMQ)']), box(c[3], y[3], W, ['bull-worker']), tiers(3),
    arrow(`M${c[0] + h} ${y[3]}H${c[1] - h}`), arrow(`M${c[1] + h} ${y[3]}H${c[2] - h}`), arrow(`M${c[2] + h} ${y[3]}H${c[3] - h}`), arrow(`M${c[3] + h} ${y[3]}H${c[4] - h}`),
    `<rect x="24" y="458" width="16" height="12" rx="3" fill="#e8effd" stroke="${ACCENT}" stroke-width="2"/>`, text(48, 468, 'Écrit dans la transaction du paiement : aucune perte mesurée', { size: 11.5 }),
    `<path d="M420 464H448" stroke="${CRIT}" stroke-width="2" marker-end="url(#bad)"/>`, text(460, 468, 'Hors transaction : courriel perdable', { size: 11.5 }),
  ];
  write('options.svg', svg(492, body.join('\n'), 'Seules B et D écrivent le courriel dans la transaction du paiement'));
}

// Arbre des options : un webhook, une branche par config, le sort d'un échec d'envoi.
{
  const col = [104, 288, 472, 656], yHook = 74, yApi = 140, bus1 = 186, yCfg = 230, yOut = 330, bus2 = 396, yTiers = 446, W = 164;
  const line = (d, marker = true) => `<path d="${d}" fill="none" stroke="${AXIS}" stroke-width="1.25"${marker ? ' marker-end="url(#ok)"' : ''}/>`;
  const label = (x, y, s, anchor) => text(x, y, s, { size: 11.5, fill: QUIET, anchor });
  const body = [
    `<defs>${marker('ok', AXIS)}</defs>`,
    text(24, 34, 'Seules B et D gardent le message en base tant qu’il n’est pas livré', { size: 16, bold: true }),
    box(380, yHook, 200, ['Webhook de paiement reçu']),
    box(380, yApi, 260, ['API : transaction PostgreSQL', '(paiement commité)']),
    line(`M380 ${yHook + 22}V${yApi - 22}`),
    line(`M380 ${yApi + 22}V${bus1}`, false), line(`M${col[0]} ${bus1}H${col[3]}`, false),
    ...col.map((c) => line(`M${c} ${bus1}V${yCfg - 22}`)),
    box(col[0], yCfg, W, ['A · Appel direct', '(fire-and-forget)']),
    box(col[1], yCfg, W, ['B · Outbox', '(B×N : N workers)'], 'tx'),
    box(col[2], yCfg, W, ['C · File de jobs', 'seule (BullMQ)']),
    box(col[3], yCfg, W, ['D · Outbox + relay', '+ file de jobs (BullMQ)'], 'tx'),
    ...col.map((c) => line(`M${c} ${yCfg + 22}V${yOut - 22}`)),
    ...col.map((c) => label(c + 8, (yCfg + yOut) / 2 + 4, 'échec')),
    box(col[0], yOut, W, ['Perdu', 'sans trace'], 'bad'),
    box(col[1], yOut, W, ['Retry par polling', '(ligne gardée en base)']),
    box(col[2], yOut, W, ['Retry par backoff', '(job gardé dans Redis)']),
    box(col[3], yOut, W, ['Retry par backoff', '(ligne gardée en base)']),
    // A : en cas de succès, l'appel direct atteint le fournisseur.
    line(`M${col[0] + W / 2} ${yCfg}H196V${bus2}`, false),
    ...col.slice(1).map((c) => line(`M${c} ${yOut + 22}V${bus2}`, false)),
    line(`M196 ${bus2}H${col[3]}`, false), line(`M380 ${bus2}V${yTiers - 22}`),
    label(204, bus2 + 16, 'succès (A)', 'start'),
    box(380, yTiers, 240, ['Fournisseur de courriel']),
    `<rect x="24" y="494" width="16" height="12" rx="3" fill="#e8effd" stroke="${ACCENT}" stroke-width="2"/>`, text(48, 504, 'Écrit dans la transaction du paiement', { size: 11.5 }),
    `<rect x="306" y="494" width="16" height="12" rx="3" fill="#fbe9ea" stroke="${CRIT}" stroke-width="2"/>`, text(330, 504, 'Courriel perdu (A : échec d\u2019envoi ; C : Redis coupé au queue.add)', { size: 11.5 }),
  ];
  write('options-echec.svg', svg(524, body.join('\n'), 'Seules B et D gardent le message en base tant qu’il n’est pas livré'));
}

{
  const x = [104, 296, 488, 664], yA = 124, yB = 256;
  const body = [
    `<defs>${marker('ok', AXIS)}${marker('bad', CRIT)}</defs>`,
    text(24, 34, 'L’outbox met le courriel dans la transaction du paiement', { size: 16, bold: true }),
    text(24, yA - 44, 'Sans outbox : deux écritures séparées (dual write)', { size: 13, bold: true }),
    box(x[0], yA, 128, ['API (webhook)']), box(x[1], yA, 160, ['1. PostgreSQL', 'COMMIT paiement']), box(x[3], yA, 128, ['2. Fournisseur', 'de courriel']),
    arrow(`M${x[0] + 64} ${yA}H${x[1] - 80}`), arrow(`M${x[1] + 80} ${yA}H${x[3] - 64}`, true),
    `<g stroke="${CRIT}" stroke-width="2.5"><line x1="${x[2] - 8}" y1="${yA - 8}" x2="${x[2] + 8}" y2="${yA + 8}"/><line x1="${x[2] - 8}" y1="${yA + 8}" x2="${x[2] + 8}" y2="${yA - 8}"/></g>`,
    text(x[2], yA - 16, 'crash ou panne ici', { size: 11.5, anchor: 'middle', fill: QUIET }),
    text(x[2], yA + 34, 'paiement enregistré, courriel jamais parti', { size: 11.5, anchor: 'middle', fill: QUIET }),
    text(24, yB - 44, 'Avec outbox : une seule transaction', { size: 13, bold: true }),
    box(x[0], yB, 128, ['API (webhook)']), box(x[1], yB, 160, ['COMMIT paiement', '+ ligne outbox'], 'tx'), box(x[2], yB, 144, ['worker', 'lit les pending']), box(x[3], yB, 128, ['Fournisseur', 'de courriel']),
    arrow(`M${x[0] + 64} ${yB}H${x[1] - 80}`), arrow(`M${x[1] + 80} ${yB}H${x[2] - 72}`), arrow(`M${x[2] + 72} ${yB}H${x[3] - 64}`),
    arrow(`M${x[3]} ${yB + 22}V${yB + 48}H${x[2]}V${yB + 24}`),
    text((x[2] + x[3]) / 2, yB + 66, 'échec : la ligne reste pending, nouvelle tentative avec backoff', { size: 11.5, anchor: 'middle', fill: QUIET }),
  ];
  write('dual-write.svg', svg(340, body.join('\n'), 'L’outbox met le courriel dans la transaction du paiement'));
}
