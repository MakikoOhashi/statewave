-- Dedicated synthetic staging DB only. Never apply to the existing memory-loop DB.
CREATE TABLE IF NOT EXISTS parity_stage_identity (
  name TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
INSERT INTO parity_stage_identity(name,value)
VALUES ('purpose','statewave-oauth-staging-v1')
ON CONFLICT(name) DO NOTHING;
