CREATE TABLE IF NOT EXISTS episodes(
 seq INTEGER PRIMARY KEY AUTOINCREMENT,
 id TEXT UNIQUE NOT NULL,
 subject TEXT NOT NULL, source TEXT NOT NULL, type TEXT NOT NULL, body TEXT NOT NULL,
 created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS by_subject ON episodes(subject,seq);
CREATE TABLE IF NOT EXISTS memories(
 episode INTEGER PRIMARY KEY REFERENCES episodes(seq),
 kind TEXT NOT NULL, content TEXT NOT NULL, indexed INTEGER DEFAULT 0);

CREATE TABLE IF NOT EXISTS messages(
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 thread_id TEXT NOT NULL,
 sender TEXT NOT NULL CHECK(sender IN ('makiko','myuzu','dot','codex')),
 recipient TEXT NOT NULL CHECK(recipient IN ('all','myuzu','dot','codex')),
 body TEXT NOT NULL CHECK(length(body) BETWEEN 1 AND 2048),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 episode_id TEXT UNIQUE NOT NULL REFERENCES episodes(id)
);
CREATE INDEX IF NOT EXISTS inbox ON messages(thread_id,recipient,id);
