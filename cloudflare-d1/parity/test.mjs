import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {getPlatformProxy} from 'wrangler';
import {compileEpisode} from './compiler.mjs';
import worker from '../worker.mjs';

const cases = JSON.parse(readFileSync(new URL('./reference.json', import.meta.url), 'utf8'));
for (const fixture of cases) {
  assert.deepEqual(compileEpisode(fixture.episode), fixture.memories, fixture.name);
  assert.deepEqual(compileEpisode(fixture.episode), compileEpisode(fixture.episode), 'repeatability');
}
console.log(`PASS | ${cases.length}/${cases.length} upstream heuristic projections matched`);

// Establish the *current* Worker baseline through local D1 + actual routes.
// Unsupported payload shapes remain explicitly outside this baseline.
const mf = await getPlatformProxy({persist: false});
try {
  const DB = mf.env.DB;
  for (const stmt of readFileSync(new URL('../schema.sql', import.meta.url), 'utf8').split(';')) {
    if (stmt.trim()) await DB.prepare(stmt).run();
  }
  async function post(path, body) {
    const response = await worker.fetch(new Request(`https://example.org/v1/${path}`, {
      method:'POST', headers:{Authorization:'Bearer test'}, body:JSON.stringify(body),
    }), {DB, API_KEY:'test'});
    assert.ok(response.ok, `${path}: ${response.status}`);
    return response.json();
  }
  const plain = cases.filter(c => c.episode.payload.text);
  let same = 0;
  for (const [i, fixture] of plain.entries()) {
    const subject_id = `parity-${i}`;
    const {episode_id} = await post('episodes', {
      subject_id, source:'fixture', type:'thread_message', payload:fixture.episode.payload,
    });
    assert.equal((await post('memories/compile', {subject_id})).compiled, 1);
    assert.equal((await post('memories/compile', {subject_id})).compiled, 0);
    const {results} = await DB.prepare(`SELECT m.kind,m.content FROM memories m
      JOIN episodes e ON m.episode=e.seq WHERE e.id=?`).bind(episode_id).all();
    const expected = fixture.memories.map(({kind,content})=>({kind,content}));
    const equal = JSON.stringify(results) === JSON.stringify(expected);
    same += Number(equal);
    console.log(`BASELINE | ${fixture.name}: old=${results.length}, upstream=${expected.length}, match=${equal}`);
  }
  assert.equal(same, 0, 'Old baseline changed: review intentionally rather than silently updating results');
  console.log(`BASELINE | ${same}/${plain.length} old Worker kind/content projections matched; ${cases.length-plain.length} unsupported input shapes excluded`);
} finally { await mf.dispose(); }
