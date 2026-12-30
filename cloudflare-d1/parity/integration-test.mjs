// End-to-end MCP JSON-RPC calls through a bundled local workerd + fresh D1.
// No remote services or actual personal data. SQL is used only for setup,
// invariant checks and forced transaction failure.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';
import {Miniflare} from 'miniflare';
import {countTokens} from './context.mjs';
import {episodes,query,rubric} from './conflict-revision-fixture.mjs';

const bundle=await build({entryPoints:[new URL('./integrated-worker.mjs',import.meta.url).pathname],
  write:false,bundle:true,format:'esm',platform:'browser',target:'es2022'});
const mf=new Miniflare({telemetry:{enabled:false},enableDevRegistry:false,workers:[{config:{
  name:'parity-integration',compatibilityDate:'2025-09-01',
  manifest:{mainModule:'index.mjs',modulesRoot:process.cwd(),modules:{'index.mjs':{type:'esm',contents:bundle.outputFiles[0].text}}},
  env:{DB:{type:'d1',id:'local-parity-integration'},API_KEY:{type:'text',value:'test-only'},
    PARITY_MODE:{type:'text',value:'local-test'}}
}}]});
const url='http://localhost/mcp';
const headers={Authorization:'Bearer test-only','Content-Type':'application/json'};
let id=0;
async function rpc(method,params={},overrides={}){
  const response=await mf.dispatchFetch(overrides.url??url,{method:'POST',
    headers:overrides.headers??headers,
    body:JSON.stringify({jsonrpc:'2.0',id:++id,method,params})});
  return {status:response.status,body:await response.json()};
}
async function call(name,args,{fail=false}={}){
  const {status,body}=await rpc('tools/call',{name,arguments:args});
  assert.equal(status,200,JSON.stringify(body));
  assert.ok(body.result,JSON.stringify(body));
  assert.equal(body.result.isError,fail,JSON.stringify(body));
  return JSON.parse(body.result.content[0].text);
}
const save=(subject_id,text)=>call('save_episode',{subject_id,source:'fixture',type:'message',payload:{text}});
const compile=subject_id=>call('compile_memories',{subject_id});
const context=(subject_id,task='migration batch limit records per transaction',max_tokens=120,fail=false)=>
  call('get_context',{subject_id,task,max_tokens},{fail});
try{
  const db=await mf.getD1Database('DB');
  for(const file of ['../schema.sql','./storage.sql','./conflicts.sql']){
    for(const stmt of readFileSync(new URL(file,import.meta.url),'utf8').split(';')){
      if(stmt.trim())await db.prepare(stmt).run();
    }
  }
  assert.equal((await rpc('initialize',{}, {headers:{'Content-Type':'application/json'}})).status,401);
  assert.equal((await rpc('initialize',{}, {url:'https://public.invalid/mcp'})).status,403);
  assert.equal((await rpc('initialize',{}, {url:'http://localhost/v1/context'})).status,404);
  assert.equal((await rpc('initialize',{protocolVersion:'2025-11-25'})).body.result.protocolVersion,'2025-11-25');
  const listed=(await rpc('tools/list')).body.result.tools.map(t=>t.name);
  assert.deepEqual(listed,['post_message','read_messages','save_episode','compile_memories','get_context']);
  console.log('PASS local-only bearer gate, JSON-RPC initialize and all five MCP tool definitions');

  const posted=await call('post_message',{thread_id:'synthetic',sender:'myuzu',recipient:'all',
    body:'I use migration batch limit of 48 records per transaction.'});
  const subject=posted.subject_id;
  const inbox=await call('read_messages',{thread:'synthetic',for:'dot'});
  assert.equal(inbox.messages[0].episode_id,posted.episode_id);
  assert.match((await context(subject,undefined,120,true)).error,/Uncompiled/);
  const first=await compile(subject);
  assert.equal(first.memories_created,2);
  assert.equal(first.has_more,false);
  const old=await context(subject);
  assert.match(old.assembled_context,/48 records/);
  assert.ok(Object.values(old.source_episode_ids).flat().includes(posted.episode_id));
  const updated=await call('post_message',{thread_id:'synthetic',sender:'dot',recipient:'all',
    body:'I use migration batch limit of 24 records per transaction.'});
  assert.match((await context(subject,undefined,120,true)).error,/Uncompiled/);
  const resolved=await compile(subject);
  assert.equal(resolved.superseded_ids.length,2);
  const current=await context(subject);
  assert.match(current.assembled_context,/24 records/);
  assert.doesNotMatch(current.assembled_context,/48 records/);
  assert.ok(Object.values(current.source_episode_ids).flat().includes(updated.episode_id));
  assert.ok(!Object.values(current.source_episode_ids).flat().includes(posted.episode_id));
  assert.equal(current.token_estimate,countTokens(current.assembled_context));
  assert.ok(current.token_estimate<=120);
  assert.equal((await compile(subject)).memories_created,0);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM parity_supersession_records WHERE subject_id=?').bind(subject).first()).n,2);
  console.log('PASS two-agent MCP message → episode → multiple memories → supersession → bounded context with provenance and idempotent retry');

  const saved=await save('other','I prefer private-fixture-marker.');
  assert.ok(saved.episode_id);
  await compile('other');
  assert.doesNotMatch((await context(subject)).assembled_context,/private-fixture-marker/);
  assert.doesNotMatch((await context('other')).assembled_context,/24 records/);
  assert.match((await context(subject,'long task',1,true)).error,/budget/i);
  assert.match((await context('あ'.repeat(23),undefined,120,true)).error,/Invalid subject/);
  const invalid=await rpc('tools/call',{name:'get_context',arguments:{subject_id:subject,max_tokens:0}});
  assert.equal(invalid.body.error.code,-32602);
  console.log('PASS subject scope, actual rendered token limit and malformed input rejection');

  // The compiler commits before resolution. Deliberately break resolution;
  // an independent read cannot expose conflicting active values.
  await save('fault','I use migration batch limit of 48 records per transaction.');
  await compile('fault');
  await save('fault','I use migration batch limit of 24 records per transaction.');
  await db.prepare("CREATE TRIGGER fail_status BEFORE UPDATE OF status ON parity_memories WHEN NEW.episode_id IN (SELECT id FROM episodes WHERE subject='fault') BEGIN SELECT RAISE(ABORT,'test failure'); END").run();
  assert.match((await call('compile_memories',{subject_id:'fault'},{fail:true})).error,/failed/i);
  assert.match((await context('fault',undefined,120,true)).error,/Unresolved/);
  await db.prepare('DROP TRIGGER fail_status').run();
  assert.equal((await compile('fault')).memories_created,0);
  assert.match((await context('fault')).assembled_context,/24 records/);
  assert.doesNotMatch((await context('fault')).assembled_context,/48 records/);
  console.log('PASS forced resolution rollback blocks read; retry recovers without recompiling');

  // Explicit same-second tie: D1 sequence is the only reliable ingestion
  // ordering inside its second-resolution timestamps, not random IDs.
  await save('tie','I use migration batch limit of 48 records per transaction.');
  await save('tie','I use migration batch limit of 24 records per transaction.');
  await db.prepare("UPDATE episodes SET created='2026-01-01 00:00:00' WHERE subject='tie'").run();
  await compile('tie');
  assert.match((await context('tie')).assembled_context,/24 records/);
  assert.doesNotMatch((await context('tie')).assembled_context,/48 records/);
  console.log('PASS same-second revision ordering uses D1 insertion sequence');

  // Actual MCP ingestion and bounded compile of the original fixed handoff.
  // Do not preload or tune text to answer the rubric.
  for(const text of episodes)await save('handoff',text);
  let rounds=0, result;
  do{
    result=await compile('handoff');
    assert.ok(result.episodes_processed<=16);
    if(result.has_more)assert.match((await context('handoff',query,420,true)).error,/Uncompiled/);
    rounds++;
    assert.ok(rounds<=4);
  }while(result.has_more);
  assert.equal(rounds,4);
  const handoff=await context('handoff',query,420);
  assert.ok(handoff.token_estimate<=420);
  const facts=handoff.assembled_context.split('## About this user')[1]?.split('## ')[0]??'';
  for(const v of ['juniper-quay-stage-v2','relocate/juniper-quay-d1','24 records','Lina','duplicate booking ID','no production deployment'])
    assert.ok(facts.includes(v),v+' missing from current facts');
  for(const v of ['juniper-quay-stage-v1','relocate/juniper-quay-pg','48 records','Omar'])assert.ok(!facts.includes(v),v+' in current facts');
  const raw=countTokens(episodes.join('\n'));
  console.log('PASS existing 60-episode fixture through MCP; six current rules present, four obsolete values absent from active facts',JSON.stringify({rounds,raw_tokens:raw,context_tokens:handoff.token_estimate,rubric_items:rubric.length}));
}finally{await mf.dispose();}
