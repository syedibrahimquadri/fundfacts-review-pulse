CREATE TABLE runs (
  id BIGSERIAL PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'pending_approval',
  source TEXT NOT NULL,
  result JSONB NOT NULL,
  reviewer TEXT,
  decided_at TIMESTAMP,
  created_at TIMESTAMP NOT NULL DEFAULT now()
)
