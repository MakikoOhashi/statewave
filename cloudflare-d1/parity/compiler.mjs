// Adapted from Statewave's heuristic compiler (Apache-2.0), upstream
// server/services/compilers/heuristic.py at 0f26bc7. See ../NOTICE.md.
// Initial portability slice: text extraction and memory projection only.
// Claim metadata, temporal validity, structured candidates, persistence and
// context assembly are deliberately outside this slice. Do not use as a
// security authority or a drop-in replacement for upstream.
const factPatterns = [
  /(?:[Mm][Yy] [Nn][Aa][Mm][Ee] [Ii][Ss]|[Ii]'[Mm]|[Ii] [Aa][Mm])\s+([A-Z][a-z]+(?:\s[A-Z][a-z]+)*)/g,
  /(?:i work at|i'm at|i am at)\s+(.+?)(?:\.|,|\n|$)/gi,
  /(?:i am on|i'm on)\s+(.+?)(?:\.|,|\n|$)/gi,
  /(?:i live in|i'm from|i am from)\s+(.+?)(?:\.|,|\n|$)/gi,
  /(?:i use|i prefer|my favorite)\s+(.+?)(?:\.|,|\n|$)/gi,
];

// Python slices Unicode code points, not UTF-16 code units.
const prefix = (value, length) => Array.from(value).slice(0, length).join('');

export function extractText(payload) {
  if (Array.isArray(payload.messages)) {
    return payload.messages.map(m => `${m.role ?? ''}: ${m.content ?? ''}`).join('\n');
  }
  if (typeof payload.text === 'string') return payload.text;
  if (typeof payload.content === 'string') return payload.content;
  return '';
}

export function compileEpisode(episode) {
  const text = extractText(episode.payload);
  if (!text) return [];
  const memory = (kind, content, summary, confidence) => ({
    kind, content, summary, confidence, subject_id: episode.subject_id,
    source_episode_ids: [episode.id],
  });
  const result = [memory('episode_summary', prefix(text, 500), prefix(text, 200), 0.8)];
  for (const pattern of factPatterns) {
    for (const match of text.matchAll(pattern)) {
      const fact = match[0].trim().replace(/\.+$/, '').replace(/,+$/, '');
      result.push(memory('profile_fact', fact, prefix(fact, 200), 0.6));
    }
  }
  return result;
}
