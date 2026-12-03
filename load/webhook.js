// Charge k6 : POST /webhooks/payment à débit constant.
//
// Variables (passées par infra/run.sh) :
//   RATE      requêtes par seconde (obligatoire), décimal accepté (ex. 2.5)
//   DURATION  durée, ex. 60s (obligatoire)
//   VUS       utilisateurs virtuels pré-alloués (défaut : RATE)
//   API_URL   ex. http://api:3000 (fixé dans docker-compose.yml)
//
// Débit constant (constant-arrival-rate) : k6 envoie RATE requêtes/s même si
// l'API ralentit, au lieu de ralentir avec elle. Les requêtes qui n'ont pas
// pu partir faute de VU libre sont comptées dans dropped_iterations.

import http from 'k6/http';
import { check } from 'k6';

function required(name) {
  const v = __ENV[name];
  if (!v) throw new Error(`variable ${name} obligatoire`);
  return v;
}

const RATE = Number(required('RATE'));
const DURATION = required('DURATION');
const VUS = Number(__ENV.VUS || Math.max(1, Math.ceil(RATE)));
if (!(RATE > 0)) throw new Error(`RATE invalide : ${__ENV.RATE}`);
// k6 veut un nombre entier de requêtes par timeUnit : un débit décimal
// (ex. 2.5 req/s, D41) est exprimé par tranche de 10 s (25 / 10 s).
const INTEGER_RATE = Number.isInteger(RATE);
const API_URL = required('API_URL');

export const options = {
  scenarios: {
    webhooks: {
      executor: 'constant-arrival-rate',
      rate: INTEGER_RATE ? RATE : Math.round(RATE * 10),
      timeUnit: INTEGER_RATE ? '1s' : '10s',
      duration: DURATION,
      preAllocatedVUs: VUS,
      maxVUs: VUS,
    },
  },
};

// UUID v4 sans dépendance réseau (pas de jslib) : suffisant pour des ids de test.
function uuid() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

export default function () {
  const res = http.post(
    `${API_URL}/webhooks/payment`,
    JSON.stringify({ paymentId: uuid(), userId: uuid(), courseId: uuid(), amountCents: 7900 }),
    { headers: { 'content-type': 'application/json' }, timeout: '10s' },
  );
  check(res, { 'status 200': (r) => r.status === 200 });
}
