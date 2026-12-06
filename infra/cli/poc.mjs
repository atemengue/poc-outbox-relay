// CLI du POC : ./poc <commande> [options]   (./poc help pour la liste)
// Node 24, sans dépendance ajoutée. La CLI pilote Docker Compose, le mock et
// les scripts existants ; les mesures officielles restent dans infra/ (D84).

import { parseArgs } from 'node:util';
import { createInterface } from 'node:readline/promises';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ROOT, CONFIGS, APP_SERVICES, URLS, sh, compose, containers, activeConfig, requireActive, http, sleep,
} from './stack.mjs';

// Sortie coupée par un pipe (./poc status | head) : on s'arrête sans erreur.
process.stdout.on('error', (e) => { if (e.code === 'EPIPE') process.exit(0); throw e; });

const ok = (b) => (b ? '✓' : '✗');
const say = (msg = '') => console.log(msg);
const usage = (name) => new Error(`usage : ./poc ${name} ${COMMANDS[name].usage ?? ''}`.trim());

// Réglages nommés du tiers réaliste (D28, D43).
const TIERS = {
  lent: { latencyP50Ms: 170, latencyP99Ms: 450, rateLimitPerS: 24 },
  rapide: { latencyP50Ms: 15, latencyP99Ms: 100, rateLimitPerS: 224 },
  instant: { latencyP50Ms: 0, latencyP99Ms: 0, rateLimitPerS: 0 },
};

// ------------------------------------------------------------------ pilotage

async function cmdUp([name], opts) {
  const cfg = CONFIGS[name];
  if (!cfg) throw usage('up');
  const current = await activeConfig();
  if (current) {
    say(`arrêt de ${current} (une configuration à la fois ; les bases sont conservées)…`);
    await compose(['rm', '-sf', ...APP_SERVICES]);
  }
  const profiles = [cfg.mode, ...(opts.obs ? ['observability'] : [])].join(',');
  const args = ['up', '-d', '--wait', ...(opts.build ? ['--build'] : []), ...(cfg.mode === 'outbox' ? ['--scale', `outbox-worker=${cfg.workers}`] : [])];
  say(`démarrage de ${name} : ${cfg.label}${opts.obs ? ', avec Prometheus et Grafana' : ''}…`);
  const r = await compose(args, { live: true, env: { COMPOSE_PROFILES: profiles, DELIVERY_MODE: cfg.mode, OUTBOX_WORKERS: String(cfg.workers) } });
  if (r.code) throw new Error(`${name} n'a pas démarré (voir ./poc logs <service>)`);
  say(`\n${name} prêt. Suite : ./poc check${opts.obs ? `   ·   Grafana : ${URLS.grafana}` : ''}`);
}

async function cmdDown(_args, opts) {
  if (opts.volumes) {
    say('ATTENTION : --volumes efface la base PostgreSQL (paiements, outbox) et le volume Redis.');
    if (!opts.yes) {
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      const answer = await rl.question('Confirmer en tapant « oui » : ');
      rl.close();
      if (answer.trim().toLowerCase() !== 'oui') { say('annulé'); return; }
    }
    await compose(['down', '--volumes'], { live: true });
    say('tout est arrêté, volumes effacés');
    return;
  }
  const services = [...APP_SERVICES, 'postgres', 'redis', 'adminer', ...(opts.obs ? ['prometheus', 'grafana'] : [])];
  await compose(['rm', '-sf', ...services]);
  say(opts.obs ? 'tout est arrêté, observabilité comprise' : 'configuration arrêtée (observabilité laissée en marche ; --obs pour l\'arrêter)');
}

async function cmdStatus() {
  const cfg = await activeConfig();
  say(`configuration active : ${cfg ? `${cfg} — ${CONFIGS[cfg]?.label ?? ''}` : 'aucune'}\n`);
  const list = await containers();
  if (!list.length) say('aucun conteneur');
  // Une ligne par service ; les répliques (B×10) sont regroupées.
  const byService = Map.groupBy(list, (c) => c.service);
  for (const [service, cs] of byService) {
    const up = cs.filter((c) => c.state === 'running').length;
    const label = cs.length > 1 ? `${service} ×${cs.length}` : service;
    say(`  ${ok(up === cs.length)} ${label.padEnd(18)} ${cs.length > 1 ? `${up}/${cs.length} en marche` : cs.at(0).status}`);
  }
  const b = await http(`${URLS.mock}/admin/behavior`);
  if (b.ok) {
    const preset = Object.entries(TIERS).find(([, t]) => t.latencyP50Ms === b.json.latencyP50Ms && t.rateLimitPerS === b.json.rateLimitPerS)?.[0];
    say(`\ntiers : ${preset ?? 'personnalisé'} — p50 ${b.json.latencyP50Ms} ms, p99 ${b.json.latencyP99Ms} ms, limite ${b.json.rateLimitPerS || 'aucune'}/s, 503 aléatoires ${b.json.fail503P}, réponses perdues ${b.json.acceptLostP}`);
    const s = await http(`${URLS.mock}/admin/stats`);
    if (s.ok) say(`journal du mock : ${s.json.count} réceptions, ${s.json.distinctPayments} paiements distincts, ${s.json.rateLimited} refus 429${s.json.down ? ', EN PANNE' : ''}`);
  }
  const t = await http(`${URLS.prometheus}/api/v1/targets?state=active`, { timeoutMs: 2000 });
  if (t.ok) {
    say('\ncibles Prometheus');
    for (const x of t.json.data.activeTargets) say(`  ${ok(x.health === 'up')} ${x.labels.job.padEnd(10)} ${x.labels.instance}`);
  }
}

async function cmdCheck() {
  const cfg = await requireActive();
  const mode = CONFIGS[cfg]?.mode;
  let failures = 0;
  const line = (good, label, detail = '') => { if (!good) failures += 1; say(`  ${ok(good)} ${label}${detail ? `  ${detail}` : ''}`); };

  say(`configuration : ${cfg}\n\nservices`);
  line((await http(`${URLS.api}/health`)).ok, 'api', URLS.api);
  line((await http(`${URLS.mock}/health`)).ok, 'mock-mail', URLS.mock);
  line((await compose(['exec', '-T', 'postgres', 'pg_isready', '-U', 'poc'])).code === 0, 'postgres');
  if (mode === 'bullmq' || mode === 'outbox_relay_bullmq') {
    line((await compose(['exec', '-T', 'redis', 'redis-cli', 'ping'])).out.trim() === 'PONG', 'redis');
  }
  const workers = (await containers()).filter((c) => c.state === 'running' && ['outbox-worker', 'bull-worker', 'relay'].includes(c.service));
  for (const w of workers) {
    const m = await sh('docker', ['exec', w.name, 'wget', '-qO-', '127.0.0.1:9464/metrics']);
    line(m.code === 0 && m.out.includes('poc_'), w.name.replace(/^poc-outbox-relay-/, ''), '/metrics');
  }

  say('\ncourriels témoins (à effacer ensuite avec ./poc reset)');
  const ids = [randomUUID(), randomUUID(), randomUUID()];
  for (const id of ids) {
    const r = await http(`${URLS.api}/webhooks/payment`, { method: 'POST', body: { paymentId: id, userId: randomUUID(), courseId: randomUUID(), amountCents: 7900 }, timeoutMs: 10000 });
    line(r.ok, `paiement ${id.slice(0, 8)}`, `HTTP ${r.status}`);
  }
  let seen = new Set();
  for (let i = 0; i < 60 && seen.size < ids.length; i += 1) {
    const rx = await http(`${URLS.mock}/admin/receptions`, { timeoutMs: 10000 });
    if (rx.ok) seen = new Set(rx.json.receptions.map((x) => x.paymentId.toLowerCase()).filter((p) => ids.includes(p)));
    if (seen.size < ids.length) await sleep(500);
  }
  line(seen.size === ids.length, 'courriels reçus par le mock', `${seen.size}/${ids.length} en moins de 30 s`);
  say(`\n${failures ? `${failures} contrôle(s) en échec` : 'tout est en ordre'}`);
  process.exitCode = failures ? 1 : 0;
}

async function cmdLogs([service], opts) {
  if (!service) throw usage('logs');
  await compose(['logs', '--no-log-prefix', '--tail', String(opts.tail ?? 50), ...(opts.follow ? ['--follow'] : []), service], { live: true });
}

async function cmdReset() {
  const a = await compose(['exec', '-T', 'postgres', 'psql', '-U', 'poc', '-d', 'poc', '-qc', 'TRUNCATE payments, outbox, processed_messages']);
  say(`  ${ok(a.code === 0)} tables vidées (payments, outbox, processed_messages)`);
  const b = await http(`${URLS.mock}/admin/reset`, { method: 'POST' });
  say(`  ${ok(b.ok)} journal du mock vidé, réglages du tiers remis à leur valeur de départ`);
  const c = await compose(['exec', '-T', 'redis', 'redis-cli', 'FLUSHALL']);
  say(`  ${ok(c.code === 0)} Redis vidé`);
}

// ------------------------------------------------------------------ tiers et pannes

async function cmdTiers([preset], opts) {
  const patch = { ...(preset ? TIERS[preset] : {}) };
  if (preset && !TIERS[preset]) throw usage('tiers');
  if (opts.p50 !== undefined) patch.latencyP50Ms = Number(opts.p50);
  if (opts.p99 !== undefined) patch.latencyP99Ms = Number(opts.p99);
  if (opts.limit !== undefined) patch.rateLimitPerS = Number(opts.limit);
  if (opts.lost !== undefined) patch.acceptLostP = Number(opts.lost);
  if (opts.fail503 !== undefined) patch.fail503P = Number(opts.fail503);
  const r = Object.keys(patch).length
    ? await http(`${URLS.mock}/admin/behavior`, { method: 'POST', body: patch })
    : await http(`${URLS.mock}/admin/behavior`);
  if (!r.ok) throw new Error(`mock-mail : HTTP ${r.status} ${r.json?.error ?? r.error ?? ''}`);
  const b = r.json;
  say(`tiers : p50 ${b.latencyP50Ms} ms, p99 ${b.latencyP99Ms} ms, limite ${b.rateLimitPerS || 'aucune'}/s, 503 aléatoires ${b.fail503P}, réponses perdues ${b.acceptLostP}`);
}

async function cmdChaos([seconds], opts) {
  if (seconds === undefined && !opts.off) throw usage('chaos');
  const downForS = opts.off ? 0 : Number(seconds);
  const r = await http(`${URLS.mock}/admin/chaos`, { method: 'POST', body: { downForS } });
  if (!r.ok) throw new Error(`mock-mail : HTTP ${r.status}`);
  say(downForS ? `tiers en panne pendant ${downForS} s (503 immédiat)` : 'tiers rétabli');
}

const FAULT_SERVICES = ['api', 'relay', 'bull-worker', 'outbox-worker', 'redis', 'postgres', 'mock-mail'];
async function cmdFault([action, service]) {
  if (!['stop', 'start', 'kill'].includes(action) || !FAULT_SERVICES.includes(service)) throw usage('fault');
  if (service === 'mock-mail' && action !== 'start') say('note : le journal du mock est en mémoire ; l\'arrêter efface les réceptions');
  const r = await compose([action, service]);
  if (r.code) throw new Error(r.err.trim() || `${action} ${service} échoué`);
  say(`${service} : ${{ stop: 'arrêté', start: 'redémarré', kill: 'tué (SIGKILL)' }[action]}`);
}

// ------------------------------------------------------------------ trafic et mesure

async function cmdPay(_args, opts) {
  await requireActive();
  const n = Number(opts.n ?? 1), interval = Number(opts.interval ?? 0);
  let good = 0;
  for (let i = 0; i < n; i += 1) {
    const id = randomUUID();
    const r = await http(`${URLS.api}/webhooks/payment`, { method: 'POST', body: { paymentId: id, userId: randomUUID(), courseId: randomUUID(), amountCents: 7900 }, timeoutMs: 10000 });
    if (r.ok) good += 1;
    if (n <= 5) say(`  ${ok(r.ok)} ${id}  HTTP ${r.status}`);
    if (interval) await sleep(interval);
  }
  say(`${good}/${n} paiement(s) enregistré(s). Suite : ./poc reconcile`);
}

async function cmdReconcile(_args, opts) {
  const r = await sh('npx', ['tsx', 'src/main.ts', ...(opts.json ? ['--json'] : [])], { env: { ROLE: 'reconcile' }, live: true });
  process.exitCode = r.code;
}

async function cmdLoad(_args, opts) {
  // Charge libre, hors protocole : rangée à part, jamais citée (D84).
  const cfg = await requireActive();
  const id = opts.run ?? `load-${cfg}-${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}`;
  mkdirSync(join(ROOT, 'results', 'dry-run', id), { recursive: true });
  const rate = opts.rate ?? '5', duration = opts.duration ?? '30s';
  say(`charge libre : ${rate} req/s pendant ${duration} sur ${cfg} (hors protocole, jamais citée)…`);
  const r = await compose(['run', '--rm', '-T', 'k6', 'run', '--quiet', '--summary-export', `/results/dry-run/${id}/k6-summary.json`, '/load/webhook.js'],
    { live: true, env: { RATE: rate, DURATION: duration, VUS: '' } });
  if (r.code) throw new Error(`k6 a échoué (code ${r.code})`);
  say(`\nrésumé k6 : results/dry-run/${id}/k6-summary.json ; pertes et délais : ./poc reconcile`);
}

// ------------------------------------------------------------------ mesures (relais des scripts de infra/)

// Paramètres du protocole figé (docs/POC_CANVAS.md, § 6) par expérience.
const TIER_ENV = {
  lent: { MOCK_LATENCY_P50_MS: '170', MOCK_LATENCY_P99_MS: '450', MOCK_RATE_LIMIT_PER_S: '24' },
  rapide: { MOCK_LATENCY_P50_MS: '15', MOCK_LATENCY_P99_MS: '100', MOCK_RATE_LIMIT_PER_S: '224' },
};
const PROTOCOL = {
  E01: { rate: { lent: '2.5', rapide: '16' }, configs: ['A', 'B', 'Bx10', 'C', 'D'] },
  E02: { rate: { lent: '2.5' }, env: { FAULT_AT_S: '20', DOWN_S: '10' }, configs: ['A', 'B', 'Bx10', 'C', 'D'] },
  E03: { rate: { lent: '2.5' }, env: { FAULT_AT_S: '20', RESTART_AFTER_S: '3' }, configs: ['A', 'B', 'C', 'D'] },
  E04: { rate: { lent: '24' }, env: { FAULT_AT_S: '20', DOWN_S: '5', REDIS_FAULT: 'kill', SETTLE_TIMEOUT_S: '600' }, configs: ['C', 'D'] },
  E05: { rate: { lent: '2.5' }, env: { FAULT_AT_S: '20', DOWN_S: '10' }, configs: ['D'] },
  E06: { rate: { lent: '2.5' }, configs: ['D'] },
  E07: { rate: {}, env: { SETTLE_TIMEOUT_S: '600' }, configs: ['B', 'Bx10', 'C', 'D'] },
};

/** Variables d'environnement de infra/run.sh pour un run du protocole. */
function runEnv(exp, opts) {
  const p = PROTOCOL[exp], cfg = CONFIGS[opts.config];
  if (!p || !cfg) throw usage('run');
  if (!p.configs.includes(opts.config)) throw new Error(`${exp} se joue avec ${p.configs.join(', ')} (protocole figé)`);
  const tiers = opts.tiers ?? 'lent';
  if (!TIER_ENV[tiers]) throw new Error('--tiers lent|rapide');
  const rate = opts.rate ?? p.rate[tiers];
  if (!rate) throw new Error(`${exp} avec le tiers ${tiers} : préciser --rate (E07 : 24 ou 60 en lent, 224 ou 560 en rapide)`);
  const rep = opts.rep ?? '1';
  const env = {
    EXPERIMENT: exp, DELIVERY_MODE: cfg.mode, OUTBOX_WORKERS: String(cfg.workers), RATE: rate,
    DURATION: opts.duration ?? '60s', SETTLE_TIMEOUT_S: '180',
    MOCK_FAIL_503_P: '0', MOCK_ACCEPT_LOST_P: '0', MOCK_SEED: rep, KEEP_OBSERVABILITY: opts.obs ? '1' : '0',
    ...TIER_ENV[tiers], ...(p.env ?? {}),
  };
  if (exp === 'E04' && opts.aof) env.REDIS_ARGS = '--appendonly yes';
  if (exp === 'E06') {
    const fault = opts.e06 ?? 'crash';
    Object.assign(env, { E06_FAULT: fault, IDEMPOTENCY: opts.idempotency ?? 'on' },
      fault === 'crash' ? { FAULT_AT_S: '20', RESTART_AFTER_S: '3', BULL_KEEP_JOBS: '1000' } : { MOCK_ACCEPT_LOST_P: '0.05' });
  }
  if (opts.settle) env.SETTLE_TIMEOUT_S = opts.settle;
  return { env, rep };
}

async function cmdRun([exp], opts) {
  const { env, rep } = runEnv(exp, opts);
  const line = `${Object.entries(env).map(([k, v]) => `${k}=${/\s/.test(v) ? `'${v}'` : v}`).join(' ')} ./infra/run.sh ${rep}`;
  if (opts['dry-run']) { say(line); return; }
  say(`${exp}, config ${opts.config}, répétition ${rep} (paramètres du protocole figé ; vide les tables et Redis)\n${line}\n`);
  process.exitCode = (await sh('./infra/run.sh', [rep], { env, live: true })).code;
}

async function cmdCampaign([session], opts) {
  if (!['1', '2', '3', '4'].includes(session)) throw usage('campaign');
  process.exitCode = (await sh('./infra/campaign.sh', [], { env: { SESSION: session, ...(opts['dry-run'] ? { DRY_RUN: '1' } : {}) }, live: true })).code;
}

/** Les runs.txt de la campagne officielle (ou ceux passés en arguments). */
function officialLists(args) {
  if (args.length) return args;
  const lists = readdirSync(join(ROOT, 'results')).filter((d) => /^official_s\d_/.test(d)).sort().map((d) => `results/${d}/runs.txt`);
  if (!lists.length) throw new Error('aucune session officielle dans results/ (./poc campaign 1 à 4)');
  return lists;
}

async function cmdAnalyse(args, opts) {
  const r = await sh('node', ['infra/official-analysis.mjs', ...officialLists(args)], { live: !opts.out });
  if (opts.out) { writeFileSync(join(ROOT, opts.out), r.out); say(`analyse écrite dans ${opts.out}`); }
  process.exitCode = r.code;
}

async function cmdFigures(args) {
  process.exitCode = (await sh('node', ['infra/adr-figures.mjs', ...officialLists(args)], { live: true })).code;
}

async function cmdProve([step, n]) {
  if (!['1', '3', '4', '5', '6'].includes(step)) throw usage('prove');
  process.exitCode = (await sh(`./infra/check-step${step}.sh`, n ? [n] : [], { live: true })).code;
}

// ------------------------------------------------------------------ aide et routage

const COMMANDS = {
  help: { run: cmdHelp, summary: 'cette aide' },
  up: { run: cmdUp, usage: 'A|B|Bx10|C|D [--build] [--obs]', options: { build: { type: 'boolean' }, obs: { type: 'boolean' } }, summary: 'démarrer une configuration (arrête la précédente) ; --obs ajoute Prometheus et Grafana' },
  down: { run: cmdDown, usage: '[--obs] [--volumes [--yes]]', options: { obs: { type: 'boolean' }, volumes: { type: 'boolean' }, yes: { type: 'boolean' } }, summary: 'tout arrêter ; --volumes EFFACE la base et Redis' },
  status: { run: cmdStatus, summary: 'configuration active, conteneurs, réglages du tiers, cibles Prometheus' },
  check: { run: cmdCheck, summary: 'santé des services et trois courriels témoins livrés de bout en bout' },
  logs: { run: cmdLogs, usage: '<service> [--follow] [--tail N]', options: { follow: { type: 'boolean' }, tail: { type: 'string' } }, summary: 'journaux d\'un service' },
  reset: { run: cmdReset, summary: 'vider les tables, le journal du mock et Redis' },
  tiers: { run: cmdTiers, usage: '[lent|rapide|instant] [--p50 ms] [--p99 ms] [--limit req/s] [--lost p] [--fail503 p]', options: { p50: { type: 'string' }, p99: { type: 'string' }, limit: { type: 'string' }, lost: { type: 'string' }, fail503: { type: 'string' } }, summary: 'lire ou régler le tiers réaliste à chaud' },
  chaos: { run: cmdChaos, usage: '<secondes> | --off', options: { off: { type: 'boolean' } }, summary: 'mettre le tiers en panne (503), ou le rétablir' },
  fault: { run: cmdFault, usage: `stop|start|kill <${FAULT_SERVICES.join('|')}>`, summary: 'arrêter, redémarrer ou tuer un composant' },
  pay: { run: cmdPay, usage: '[--n 10] [--interval ms]', options: { n: { type: 'string' }, interval: { type: 'string' } }, summary: 'envoyer des webhooks de paiement' },
  reconcile: { run: cmdReconcile, usage: '[--json]', options: { json: { type: 'boolean' } }, summary: 'pertes, doublons et délais (base ↔ mock)' },
  run: { run: cmdRun, usage: '<E01…E07> --config A|B|Bx10|C|D [--tiers lent|rapide] [--rate r] [--rep n] [--aof] [--e06 crash|lost] [--idempotency on|off] [--duration 60s] [--settle s] [--obs] [--dry-run]', options: { config: { type: 'string' }, tiers: { type: 'string' }, rate: { type: 'string' }, rep: { type: 'string' }, aof: { type: 'boolean' }, e06: { type: 'string' }, idempotency: { type: 'string' }, duration: { type: 'string' }, settle: { type: 'string' }, obs: { type: 'boolean' }, 'dry-run': { type: 'boolean' } }, summary: 'un run complet avec les paramètres du protocole figé (infra/run.sh) ; vide les tables et Redis' },
  campaign: { run: cmdCampaign, usage: '<1|2|3|4> [--dry-run]', options: { 'dry-run': { type: 'boolean' } }, summary: 'une session de la campagne officielle (infra/campaign.sh) ; exige un dépôt sans modification' },
  analyse: { run: cmdAnalyse, usage: '[runs.txt…] [--out fichier]', options: { out: { type: 'string' } }, summary: 'verdicts des hypothèses (par défaut : toutes les sessions officielles de results/)' },
  figures: { run: cmdFigures, usage: '[runs.txt…]', summary: 'régénérer les figures SVG de l\'ADR dans docs/img/' },
  prove: { run: cmdProve, usage: '<1|3|4|5|6> [N]', summary: 'script de preuve d\'une étape de construction (infra/check-stepN.sh)' },
  load: { run: cmdLoad, usage: '[--rate 5] [--duration 30s] [--run <id>]', options: { rate: { type: 'string' }, duration: { type: 'string' }, run: { type: 'string' } }, summary: 'charge k6 libre, hors protocole (results/dry-run/)' },
};

function cmdHelp() {
  say('POC « livraison du courriel : Outbox seule ou Outbox + Relay + BullMQ » — usage : ./poc <commande> [options]\n');
  say('Configurations : A appel direct · B Outbox · Bx10 Outbox à 10 workers · C BullMQ seul · D Outbox + relay + BullMQ\n');
  for (const [name, c] of Object.entries(COMMANDS)) {
    say(`  ${`${name} ${c.usage ?? ''}`.trim()}`);
    say(`      ${c.summary}`);
  }
  say(`\nInterfaces : API ${URLS.api} · mock ${URLS.mock} · Grafana ${URLS.grafana} · Prometheus ${URLS.prometheus} · Adminer ${URLS.adminer}`);
  say('Rejouer la campagne : ./poc campaign 1 … 4, puis ./poc analyse et ./poc figures (docs/ADR.md, annexe C)');
}

const [name, ...argv] = process.argv.slice(2);
const command = COMMANDS[name ?? 'help'];
try {
  if (!command) throw new Error(`commande inconnue : ${name} (./poc help)`);
  const { values, positionals } = parseArgs({ args: argv, options: command.options ?? {}, allowPositionals: true });
  await command.run(positionals, values);
} catch (err) {
  console.error(`erreur : ${err.message}`);
  process.exitCode = 2;
}
