// Outils communs de la CLI (./poc) : environnement, Docker Compose, HTTP.
// La CLI pilote les conteneurs et les scripts existants ; elle ne réimplémente
// aucune mesure (D84).

import { spawn } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

// Le .env fournit des valeurs PAR DÉFAUT : le shell l'emporte (comme infra/lib.sh).
if (existsSync(join(ROOT, '.env'))) {
  for (const line of readFileSync(join(ROOT, '.env'), 'utf8').split('\n')) {
    const m = /^([A-Z0-9_]+)=([^#]*)/.exec(line.trim());
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim();
  }
}

/** Les configurations du POC, sous les noms des documents. */
export const CONFIGS = {
  A: { mode: 'fire_and_forget', workers: 1, label: 'appel direct (fire-and-forget)' },
  B: { mode: 'outbox', workers: 1, label: 'Outbox seule' },
  Bx10: { mode: 'outbox', workers: 10, label: 'Outbox, 10 workers' },
  C: { mode: 'bullmq', workers: 1, label: 'BullMQ seul' },
  D: { mode: 'outbox_relay_bullmq', workers: 1, label: 'Outbox + relay + BullMQ' },
};
export const APP_SERVICES = ['mock-mail', 'api', 'outbox-worker', 'bull-worker', 'relay'];
export const ALL_PROFILES = ['fire_and_forget', 'outbox', 'bullmq', 'outbox_relay_bullmq', 'observability', 'tools', 'load'];

const port = (url, fallback) => { try { return new URL(url).port || fallback; } catch { return fallback; } };
export const URLS = {
  api: `http://localhost:${process.env.PORT ?? 3000}`,
  mock: `http://localhost:${port(process.env.MAIL_URL ?? '', 4000)}`,
  grafana: `http://localhost:${process.env.GRAFANA_PORT ?? 3001}/d/poc-livraison`,
  prometheus: `http://localhost:${process.env.PROMETHEUS_PORT ?? 9090}`,
  adminer: `http://localhost:${process.env.ADMINER_PORT ?? 8080}`,
};

/** Lance une commande ; renvoie { code, out, err }. live : sortie à l'écran. */
export function sh(cmd, args, { env = {}, live = false, input } = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd: ROOT, env: { ...process.env, ...env }, stdio: [input === undefined ? 'inherit' : 'pipe', live ? 'inherit' : 'pipe', live ? 'inherit' : 'pipe'] });
    let out = '', err = '';
    child.stdout?.on('data', (d) => (out += d));
    child.stderr?.on('data', (d) => (err += d));
    if (input !== undefined) { child.stdin.write(input); child.stdin.end(); }
    child.on('close', (code) => resolve({ code: code ?? 1, out, err }));
  });
}

/** docker compose, tous les profils connus (pour atteindre n'importe quel service). */
export const compose = (args, opts = {}) =>
  sh('docker', ['compose', ...args], { ...opts, env: { COMPOSE_PROFILES: ALL_PROFILES.join(','), ...opts.env } });

/** Conteneurs du projet : [{ service, state, status, name }]. */
export async function containers() {
  const r = await sh('docker', ['ps', '-a', '--filter', `label=com.docker.compose.project=${process.env.COMPOSE_PROJECT_NAME ?? 'poc-outbox-relay'}`, '--format', '{{json .}}']);
  return r.out.split('\n').filter(Boolean).map((l) => JSON.parse(l)).map((c) => ({
    service: c.Labels.match(/com\.docker\.compose\.service=([^,]+)/)?.[1] ?? c.Names,
    state: c.State, status: c.Status, name: c.Names,
  })).sort((a, b) => a.service.localeCompare(b.service) || a.name.localeCompare(b.name));
}

/** Config active, déduite de l'API en marche et des workers lancés ; null si aucune. */
export async function activeConfig() {
  const list = (await containers()).filter((c) => c.state === 'running');
  if (!list.some((c) => c.service === 'api')) return null;
  const mode = (await compose(['exec', '-T', 'api', 'printenv', 'DELIVERY_MODE'])).out.trim();
  const workers = list.filter((c) => c.service === 'outbox-worker').length;
  return Object.entries(CONFIGS).find(([, c]) => c.mode === mode && (mode !== 'outbox' || c.workers === (workers > 1 ? 10 : 1)))?.[0]
    ?? `${mode} (${workers} workers)`;
}

export async function requireActive() {
  const cfg = await activeConfig();
  if (!cfg) throw new Error('aucune configuration démarrée (./poc up A|B|Bx10|C|D)');
  return cfg;
}

/** Requête HTTP JSON avec délai ; ne lève jamais : { ok, status, json, error }. */
export async function http(url, { method = 'GET', body, timeoutMs = 5000 } = {}) {
  try {
    const res = await fetch(url, {
      method, signal: AbortSignal.timeout(timeoutMs),
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json = null; try { json = JSON.parse(text); } catch { /* corps non JSON */ }
    return { ok: res.ok, status: res.status, json, text };
  } catch (e) {
    return { ok: false, status: 0, json: null, error: e.name === 'TimeoutError' ? 'délai dépassé' : e.message };
  }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
