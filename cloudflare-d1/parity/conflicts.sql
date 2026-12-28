-- Experimental additive migration only, no production schema changes.
CREATE TABLE IF NOT EXISTS parity_conflict_guard (
 run_id TEXT PRIMARY KEY NOT NULL,
 ok INTEGER NOT NULL CHECK (ok=1)
);
CREATE TABLE IF NOT EXISTS parity_supersession_records (
 subject_id TEXT NOT NULL,
 compiler_version TEXT NOT NULL,
 superseded_memory_id TEXT NOT NULL REFERENCES parity_memories(id) ON DELETE CASCADE,
 superseding_memory_id TEXT NOT NULL REFERENCES parity_memories(id) ON DELETE CASCADE,
 rule TEXT NOT NULL CHECK (rule IN ('lexical','widening_skipped')),
 score REAL NOT NULL,
 threshold REAL NOT NULL,
 details_json TEXT NOT NULL,
 valid_to TEXT,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY (subject_id,compiler_version,superseded_memory_id,superseding_memory_id,rule),
 CHECK ((rule='lexical' AND valid_to IS NOT NULL) OR (rule='widening_skipped' AND valid_to IS NULL))
);
