CREATE TABLE IF NOT EXISTS handoff_revision_fixtures (
  arm TEXT PRIMARY KEY CHECK (arm IN ('full','compact')),
  prompt TEXT NOT NULL,
  memory_tokens INTEGER NOT NULL,
  prompt_tokens INTEGER NOT NULL
);
