import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {getPlatformProxy} from 'wrangler';
import worker from '../worker.mjs';
import {compileSubject,readSubjectMemories,COMPILER_VERSION} from './storage.mjs';
const cases = JSON.parse(readFileSync(new URL('./reference.json', import.meta.url),'utf8'));
const {env,dispose} = await getPlatformProxy({persist:false});
const DB = env.DB;
const check = (label) => console.log(`PASS | ${label}`);
try {
  const migrate = async file => {
    for (const stmt of readFileSync(new URL(file,import.meta.url),'utf8').split(';')) {
      if (stmt.trim()) await DB.prepare(stmt).run();
    }
  };
  await migrate('../schema.sql');
  async function post(path,body){
    const response=await worker.fetch(new Request(`https://example.org/v1/${path}`,{
      method:'POST',headers:{Authorization:'Bearer test'},body:JSON.stringify(body),
    }),{DB,API_KEY:'test'});
    assert.ok(response.ok,`${path} ${response.status}`);
    return response.json();
  }
  const ingest = (subject_id,text) => post('episodes',{subject_id,source:'fixture',type:'thread_message',payload:{text}});
  const legacy=await ingest('legacy','I prefer tea');
  assert.equal((await post('memories/compile',{subject_id:'legacy'})).compiled,1);
  const prior=await DB.prepare('SELECT * FROM memories').all();
  await migrate('./storage.sql');
  await migrate('./storage.sql');
  assert.deepEqual((await DB.prepare('SELECT * FROM memories').all()).results,prior.results);
  check('additive, repeatable migration preserves existing memories');

  const projection = m => ({kind:m.kind,content:m.content,summary:m.summary,confidence:m.confidence,
    subject_id:m.subject_id,source_episode_ids:m.source_episode_ids});
  for(const [i,fixture] of cases.filter(c=>c.episode.payload.text).entries()){
    const subject_id=`fixture-${i}`;
    const {episode_id}=await ingest(subject_id,fixture.episode.payload.text);
    const expected=fixture.memories.map(m=>({...m,subject_id,source_episode_ids:[episode_id]}));
    const first=await compileSubject(DB,subject_id);
    assert.deepEqual(first.memories.map(projection),expected,fixture.name);
    assert.equal(first.memories_created,expected.length);
    assert.equal(first.episodes_processed,1);
    assert.equal(first.remaining_episodes,0);
    const saved=await readSubjectMemories(DB,subject_id);
    assert.deepEqual(saved,first.memories);
    const retry=await compileSubject(DB,subject_id);
    assert.equal(retry.memories_created,0);
    assert.equal(retry.episodes_processed,0);
    assert.deepEqual(await readSubjectMemories(DB,subject_id),saved);
    assert.equal(new Set(saved.map(m=>m.id)).size,saved.length);
  }
  check('7/7 comparable upstream memory projections persisted in D1 with exact provenance and stable IDs on retry');
  assert.deepEqual(await readSubjectMemories(DB,'unknown'),[]);
  await assert.rejects(compileSubject(DB,'   '),TypeError);
  await assert.rejects(compileSubject(DB,'x',{limit:17}),TypeError);
  await assert.rejects(readSubjectMemories(DB,'x',{limit:129}),TypeError);
  check('subject isolation and bounded inputs');

  await DB.prepare('INSERT INTO episodes(id,subject,source,type,body) VALUES(?,?,?,?,?)')
    .bind('empty-id','empty','fixture','message','').run();
  const empty=await compileSubject(DB,'empty');
  assert.equal(empty.memories_created,0);
  assert.equal(empty.episodes_processed,1);
  assert.equal(empty.remaining_episodes,0);
  assert.equal((await compileSubject(DB,'empty')).episodes_processed,0);
  check('legitimate zero-memory extraction still marks its episode compiled');

  await ingest('batch','My name is Alice. I work at Globex.');
  await ingest('batch','I live in Berlin.');
  await ingest('batch','I prefer tea.');
  const partial=await compileSubject(DB,'batch',{limit:2});
  assert.equal(partial.episodes_processed,2);
  assert.equal(partial.remaining_episodes,1);
  assert.equal(partial.has_more,true);
  const finish=await compileSubject(DB,'batch',{limit:2});
  assert.equal(finish.remaining_episodes,0);
  assert.equal(finish.has_more,false);
  assert.equal((await readSubjectMemories(DB,'batch')).length,7);
  check('bounded compile and authoritative remaining count');

  await ingest('race','My name is Bob. I live in Kyoto.');
  const concurrent=await Promise.all([compileSubject(DB,'race'),compileSubject(DB,'race')]);
  assert.equal(concurrent.reduce((s,r)=>s+r.episodes_processed,0),1);
  assert.equal(concurrent.reduce((s,r)=>s+r.memories_created,0),3);
  assert.equal((await readSubjectMemories(DB,'race')).length,3);
  check('concurrent callers process the episode once');

  // Failure after memory insert but before marker: D1.batch must roll back the
  // entire selected batch. A subsequent attempt must be able to finish normally.
  await ingest('fail','I prefer coffee.');
  const failure=await ingest('fail','My name is Ada.');
  await DB.prepare(`CREATE TRIGGER fail_parity_marker BEFORE INSERT ON parity_compiled_episodes
    WHEN NEW.episode_id=(SELECT id FROM episodes WHERE subject='fail' AND body='My name is Ada.')
    BEGIN SELECT RAISE(ABORT,'test marker failure'); END`).run();
  await assert.rejects(compileSubject(DB,'fail'));
  assert.deepEqual(await readSubjectMemories(DB,'fail'),[]);
  assert.equal((await DB.prepare('SELECT COUNT(*) AS n FROM parity_compiled_episodes WHERE episode_id=? AND compiler_version=?')
    .bind(failure.episode_id,COMPILER_VERSION).first()).n,0);
  await DB.prepare('DROP TRIGGER fail_parity_marker').run();
  const recovery=await compileSubject(DB,'fail');
  assert.equal(recovery.episodes_processed,2);
  assert.equal(recovery.memories_created,4);
  assert.equal(recovery.remaining_episodes,0);
  check('whole batch rolls back, including earlier successful inserts, and all inputs retry after write error');

  // Old compile and experimental compilation are independent; raw episodes,
  // legacy memory table and MCP routes remain readable/unchanged.
  assert.equal((await compileSubject(DB,'legacy')).memories_created,2);
  assert.equal((await post('memories/compile',{subject_id:'legacy'})).compiled,0);
  assert.deepEqual((await DB.prepare('SELECT * FROM memories').all()).results,prior.results);
  const {episode_id}=await worker.fetch(new Request('https://example.org/v1/messages',{
    method:'POST',headers:{Authorization:'Bearer test'},body:JSON.stringify({thread_id:'stage2',sender:'dot',recipient:'all',body:'I prefer D1.'}),
  }),{DB,API_KEY:'test'}).then(r=>r.json());
  assert.ok(episode_id);
  const message=await compileSubject(DB,'msg:stage2:all');
  assert.equal(message.memories_created,2);
  assert.deepEqual(message.memories[1].source_episode_ids,[episode_id]);
  check('existing API and message episodes still work; source records untouched');
} finally { await dispose(); }
