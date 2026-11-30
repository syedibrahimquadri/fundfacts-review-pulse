CREATE TABLE notes_entries (
  id BIGSERIAL PRIMARY KEY,
  run_id BIGINT NOT NULL REFERENCES runs(id),
  entry JSONB NOT NULL,
  approved_by TEXT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT now()
)
