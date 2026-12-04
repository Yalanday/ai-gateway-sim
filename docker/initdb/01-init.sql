-- AI Gateway DB init (выполняется entrypoint'ом при первом старте контейнера)
-- Таблица внутренних джоб транскрибации. Статусы: 0 queued → 1 processing → 2 done | -1 failed

CREATE DATABASE ai_gateway;

\c ai_gateway

CREATE TABLE IF NOT EXISTS transcription_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  url text NOT NULL,
  provider varchar(32) NOT NULL,
  status smallint NOT NULL DEFAULT 0,
  result jsonb NULL,
  error text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_transcription_jobs_status ON transcription_jobs (status, created_at);
