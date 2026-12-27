// Cloudflare D1 adaptation of upstream Statewave's uncompiled-episode query,
// memory rows, and atomic commit/mark pattern (server/api/memories.py and
// server/db/repositories.py). Not the complete upstream reconciliation system.
import {compileEpisode} from './compiler.mjs';

export const COMPILER_VERSION = 'heuristic-projection:1';
const MAX_BATCH = 16;
function requireSubject(subject) {
  if (typeof subject !== 'string' || !subject.trim() || new TextEncoder().encode(subject).length > 64) {
    throw new TypeError('Invalid subject_id');
  }
}
function requireLimit(limit, max) {
  if (!Number.isInteger(limit) || limit < 1 || limit > max) throw new TypeError('Invalid limit');
}
const uncompiled = `FROM episodes e WHERE e.subject=? AND NOT EXISTS (
  SELECT 1 FROM parity_compiled_episodes p WHERE p.episode_id=e.id AND p.compiler_version=?)`;
const noMarker = `NOT EXISTS (SELECT 1 FROM parity_compiled_episodes
  WHERE episode_id=? AND compiler_version=?)`;

export async function compileSubject(db, subject_id, {limit = MAX_BATCH} = {}) {
  requireSubject(subject_id);
  requireLimit(limit, MAX_BATCH);
  const {results: episodes} = await db.prepare(`SELECT e.id,e.body ${uncompiled} ORDER BY e.seq LIMIT ?`)
    .bind(subject_id, COMPILER_VERSION, limit).all();

  // Compile all selected episodes before beginning any writes. An extraction
  // failure cannot mark the inputs consumed. Insert rows and the completion
  // marker in the same D1 transactional batch, even when zero rows are made.
  // The conditional insert is rechecked on the writer, not only the read.
  const statements = [];
  for (const episode of episodes) {
    const memories = compileEpisode({id:episode.id, subject_id, payload:{text:episode.body}});
    const rows = memories.map(({kind,content,summary,confidence}) => ({
      id:crypto.randomUUID(), kind,
      content:content.replaceAll('\0',''), summary:summary.replaceAll('\0',''), confidence,
    }));
    statements.push(db.prepare(`INSERT INTO parity_memories
      (id,episode_id,compiler_version,ordinal,kind,content,summary,confidence)
      SELECT json_extract(value,'$.id'),?,?,CAST(key AS INTEGER),json_extract(value,'$.kind'),
       json_extract(value,'$.content'),json_extract(value,'$.summary'),json_extract(value,'$.confidence')
      FROM json_each(?) WHERE ${noMarker}
      RETURNING id,episode_id,ordinal,kind,content,summary,confidence,status,created_at`)
      .bind(episode.id, COMPILER_VERSION, JSON.stringify(rows), episode.id, COMPILER_VERSION));
    statements.push(db.prepare(`INSERT INTO parity_compiled_episodes(episode_id,compiler_version)
      VALUES(?,?) ON CONFLICT(episode_id,compiler_version) DO NOTHING`)
      .bind(episode.id, COMPILER_VERSION));
  }
  const results = statements.length ? await db.batch(statements) : [];
  if (results.some(r => !r.success)) throw new Error('Compilation transaction failed');
  const memories = results.filter((_, index) => index % 2 === 0).flatMap(r => [...r.results].sort((a,b)=>a.ordinal-b.ordinal))
    .map(r => toMemory(r, subject_id));
  const episodes_processed = results.filter((_, index) => index % 2 === 1)
    .reduce((n,r) => n + r.meta.changes, 0);
  const count = await db.prepare(`SELECT COUNT(*) AS total ${uncompiled}`)
    .bind(subject_id, COMPILER_VERSION).first();
  return {subject_id, memories_created:memories.length, memories, episodes_processed,
    remaining_episodes:count.total, has_more:count.total > 0};
}

function toMemory(row, subject_id) {
  return {id:row.id, subject_id, kind:row.kind, content:row.content, summary:row.summary,
    confidence:row.confidence, status:row.status, source_episode_ids:[row.episode_id],
    metadata:{compiler:'heuristic-projection', compiler_version:COMPILER_VERSION}, created_at:row.created_at};
}

// Bounded and subject-scoped read of stored memories, for parity checks and a
// future context assembler. No authorization claim: this is an internal
// database adapter for the current single-trusted-owner design.
export async function readSubjectMemories(db, subject_id, {limit=128} = {}) {
  requireSubject(subject_id);
  requireLimit(limit, 128);
  const {results} = await db.prepare(`SELECT m.* FROM parity_memories m
    JOIN episodes e ON e.id=m.episode_id WHERE e.subject=? AND m.compiler_version=?
    ORDER BY e.seq ASC,m.ordinal ASC LIMIT ?`).bind(subject_id, COMPILER_VERSION, limit).all();
  return results.map(r=>toMemory(r,subject_id));
}
