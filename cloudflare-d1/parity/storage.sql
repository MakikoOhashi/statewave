-- Experimental additive migration, not in the deployed schema.sql.
-- Adapt Statewave's EpisodeRow.last_compiled_at and MemoryRow to D1.
-- One marker per episode and compiler version, including zero-memory results.
CREATE TABLE IF NOT EXISTS parity_compiled_episodes (
  episode_id TEXT NOT NULL REFERENCES episodes(id) ON DELETE CASCADE,
  compiler_version TEXT NOT NULL,
  last_compiled_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (episode_id, compiler_version)
);

-- Statewave's source_episode_ids is an array. This first heuristic slice
-- produces exactly one source per memory, so preserve the FK and project it as
-- a one-element array. Multi-source dedup/reconciliation remains later work.
CREATE TABLE IF NOT EXISTS parity_memories (
  id TEXT PRIMARY KEY NOT NULL,
  episode_id TEXT NOT NULL REFERENCES episodes(id) ON DELETE CASCADE,
  compiler_version TEXT NOT NULL,
  ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
  kind TEXT NOT NULL CHECK (kind IN ('episode_summary', 'profile_fact', 'procedure')),
  content TEXT NOT NULL,
  summary TEXT NOT NULL,
  confidence REAL NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','superseded')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (episode_id, compiler_version, ordinal)
);
