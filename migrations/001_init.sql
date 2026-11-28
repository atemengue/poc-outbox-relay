-- Schéma initial du POC. Appliqué par l'image postgres à la première
-- initialisation seulement : docker compose down -v && docker compose up -d

CREATE TABLE payments (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL,
  course_id UUID NOT NULL,
  amount_cents INT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE outbox (
  id UUID PRIMARY KEY,
  aggregate_id UUID NOT NULL,              -- payments.id
  type TEXT NOT NULL,                      -- 'payment_confirmation_email'
  payload JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',  -- pending | published | sent | failed
  attempts INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT now(),
  published_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ
);
CREATE INDEX ON outbox (status, created_at);

CREATE TABLE processed_messages (
  message_id UUID PRIMARY KEY,
  processed_at TIMESTAMPTZ DEFAULT now()
);
