-- Backoff en config B (décision du 2026-11-28) : une ligne en échec n'est
-- retentée qu'à partir de next_attempt_at, avec le même backoff exponentiel
-- que BullMQ en C/D.
--
-- Base neuve : appliqué automatiquement après 001 (ordre alphabétique).
-- Base existante : docker compose exec -T postgres psql -U poc -d poc < migrations/002_outbox_next_attempt.sql

ALTER TABLE outbox ADD COLUMN next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now();
CREATE INDEX ON outbox (status, next_attempt_at);
