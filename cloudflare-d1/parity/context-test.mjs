import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {getPlatformProxy} from 'wrangler';
import {compileSubject,COMPILER_VERSION} from './storage.mjs';
import {assembleContext,assembleCandidates,countTokens,fetchCandidates} from './context.mjs';

const {env,dispose}=await getPlatformProxy({persist:false});
const db=env.DB;
const insert=async (subject,body,source='user',type='message',day=1)=>{
  const id=crypto.randomUUID();
  await db.prepare('INSERT INTO episodes(id,subject,source,type,body,created) VALUES(?,?,?,?,?,?)')
    .bind(id,subject,source,type,body,`2025-01-${String(day).padStart(2,'0')} 12:00:00`).run();
  return id;
};
try{
  for(const file of ['../schema.sql','./storage.sql']){
    for(const stmt of readFileSync(new URL(file,import.meta.url),'utf8').split(';')){
      if(stmt.trim())await db.prepare(stmt).run();
    }
  }
  await insert('demo','My name is Alice. I prefer tea.','user','message',1);
  await insert('demo','I use Cloudflare D1.','user','message',2);
  const old=await insert('demo','I prefer PostgreSQL.','user','message',3);
  await insert('demo','The pipeline uses D1 for portable memory.','assistant','message',4);
  await insert('demo','日本語の記憶 Cloudflare D1 を使います。','user','message',5);
  await compileSubject(db,'demo');
  await db.prepare("UPDATE parity_memories SET status='superseded' WHERE episode_id=?").bind(old).run();
  const proc=await insert('demo','Deploy via preview before production.','user','message',6);
  await db.prepare(`INSERT INTO parity_memories(id,episode_id,compiler_version,ordinal,kind,content,summary,confidence)
    VALUES(?,?,?,0,'procedure','Deploy via preview before production.','Deploy via preview',0.8)`)
    .bind(crypto.randomUUID(),proc,COMPILER_VERSION).run();
  await insert('demo','urgent: verify D1 staging migration before production','tool','action',7);
  await insert('demo','ok','user','message',8);
  await insert('other','PRIVATE_OTHER_SUBJECT','user','message',9);
  await compileSubject(db,'other');
  // Deterministic candidate timestamps mirror the source ordering in this fixture.
  await db.prepare('UPDATE parity_memories SET created_at=(SELECT created FROM episodes WHERE id=episode_id)').run();

  // Beyond the candidate window: keep enough data to catch accidental oldest-first reads.
  for(let i=0;i<56;i++) await insert('large',`I prefer fixture${i}. Context about topic ${i} `+'additional detail '.repeat(18),'user','message',1+Math.floor(i/2));
  let pending;
  do {pending=await compileSubject(db,'large');}while(pending.has_more);
  await db.prepare('UPDATE parity_memories SET created_at=(SELECT created FROM episodes WHERE id=episode_id)').run();

  const cases=[
    {subject:'demo',task:'Cloudflare D1 migration',budget:512},
    {subject:'demo',task:'Deploy preview production',budget:512},
    {subject:'demo',task:'日本語の記憶 Cloudflare',budget:512},
    {subject:'demo',task:'airline tickets',budget:512},
    {subject:'demo',task:'Cloudflare D1 migration',budget:100},
    {subject:'demo',task:'Deploy preview production',budget:160},
    {subject:'demo',task:'日本語の記憶 Cloudflare',budget:180},
    {subject:'demo',task:'airline tickets',budget:180},
    {subject:'demo',task:'',budget:128},
    {subject:'large',task:'fixture55 topic',budget:200},
    {subject:'large',task:'fixture55 topic',budget:512},
    {subject:'unknown',task:'test query',budget:128},
  ];
  const snapshots={
    memories:(await db.prepare(`SELECT m.*,e.subject AS subject_id,e.created AS valid_from FROM parity_memories m JOIN episodes e ON e.id=m.episode_id WHERE m.compiler_version=?`).bind(COMPILER_VERSION).all()).results,
    episodes:(await db.prepare('SELECT * FROM episodes').all()).results,cases
  };
  const oracle=spawnSync(process.env.PARITY_PYTHON || '../.venv/bin/python',
    ['parity/context-reference.py'],{input:JSON.stringify(snapshots),encoding:'utf8',
      env:{...process.env,PYTHONPATH:'..',STATEWAVE_ENV_FILE:'',STATEWAVE_EMBEDDING_PROVIDER:'stub'},
      maxBuffer:4*1024*1024});
  assert.equal(oracle.status,0,oracle.stderr||String(oracle.error));
  const expected=JSON.parse(oracle.stdout.trim().split('\n').at(-1));
  let exact=0, strict=0;
  for(const [i,c] of cases.entries()){
    const actual=await assembleContext(db,c.subject,c.task,{max_tokens:c.budget});
    const {subject_id,task,...projection}=actual;
    if(expected[i].token_estimate<=c.budget){
      assert.deepEqual(projection,expected[i],JSON.stringify(c));exact++;
    }else{
      // Explicitly characterize the upstream approximate-budget overshoot.
      // This fork intentionally enforces the actual rendered token count.
      assert.ok(actual.token_estimate<=c.budget);
      strict++;
      console.log('STRICT budget:',c.budget,'upstream',expected[i].token_estimate,'D1',actual.token_estimate);
    }
    assert.ok(actual.token_estimate<=c.budget);
    assert.ok(!actual.assembled_context.includes('PRIVATE_OTHER_SUBJECT'));
    assert.ok(!actual.assembled_context.includes('PostgreSQL'));
    if(c.task==='airline tickets')assert.ok(actual.assembled_context.includes('No stored context'));
    console.log('PASS context:',c.task||'(empty)',c.budget,actual.token_estimate);
  }
  assert.ok(exact>=5);assert.ok(strict>=1);
  console.log('RESULT exact upstream bundles:',exact,'strict-budget divergences:',strict);
  const candidates=await fetchCandidates(db,'large');
  assert.equal(candidates.memories.filter(x=>x.kind==='profile_fact').length,50);
  assert.equal(candidates.memories.filter(x=>x.kind==='episode_summary').length,30);
  assert.equal(candidates.episodes.length,30);
  assert.ok(candidates.memories.some(m=>m.content.includes('fixture55')));
  assert.ok(!candidates.memories.some(m=>m.content==='I prefer fixture0'));
  const raw=snapshots.episodes.filter(e=>e.subject==='large').map(e=>e.body).join('\n');
  const compact=await assembleContext(db,'large','fixture55 topic',{max_tokens:200});
  assert.ok(compact.assembled_context.includes('fixture55'));
  console.log('SYNTHETIC token comparison (not answer-quality):',countTokens(raw),'raw ->',compact.token_estimate,'context');
  const demoCandidates=await fetchCandidates(db,"demo");
  for(let budget=1;budget<=140;budget++){
    try{const r=assembleCandidates(demoCandidates,'Cloudflare D1 migration',budget);assert.ok(r.token_estimate<=budget);}
    catch(err){if(!(err instanceof RangeError))throw err;}
  }
  await assert.rejects(assembleContext(db,'demo','task',{max_tokens:1}),RangeError);
  await assert.rejects(assembleContext(db,'demo','task',{max_tokens:8193}),TypeError);
  console.log('PASS strict full-render budget and validation');
}finally{await dispose();}
