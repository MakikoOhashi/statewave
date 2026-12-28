import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {getPlatformProxy} from 'wrangler';
import {resolveLegacy,resolveSubjectConflicts,compileAndResolveSubject} from './conflicts.mjs';
import {compileSubject,COMPILER_VERSION} from './storage.mjs';
import {assembleContext} from './context.mjs';
import {episodes as revisionEpisodes,query as revisionQuery} from './conflict-revision-fixture.mjs';
const cases=JSON.parse(readFileSync(new URL('./conflict-cases.json',import.meta.url),'utf8'));
const ref=spawnSync('../.venv/bin/python',['parity/conflict-reference.py'],{cwd:process.cwd(),input:JSON.stringify(cases),encoding:'utf8',env:{...process.env,PYTHONPATH:'..'}});
assert.equal(ref.status,0,ref.stderr);
const expected=JSON.parse(ref.stdout);
const id=i=>'00000000-0000-0000-0000-'+String(i).padStart(12,'0');
const normalize=t=>t?new Date(t.includes('T')?t:t.replace(' ','T')+'Z').toISOString():null;
const project=r=>({id:r.id,status:r.status,valid_to:normalize(r.valid_to)});
const decision=d=>({...d,valid_to:normalize(d.valid_to)});
for(const [k,c] of cases.entries()){
  const input=c.facts.map((content,i)=>{
    const stamp=new Date(Date.UTC(2025,0,c.equal_time?1:i+1)).toISOString();
    return {id:id(i+1),content,kind:c.kinds?.[i]??c.kind??'profile_fact',status:c.statuses?.[i]??'active',created_at:stamp,valid_from:stamp};
  });
  const r=resolveLegacy([...input].reverse());
  assert.deepEqual(r.rows.map(project).sort((a,b)=>a.id.localeCompare(b.id)),expected[k].rows.map(project),c.name);
  assert.deepEqual(r.decisions.map(decision),expected[k].decisions.map(decision),c.name);
}
console.log('PASS',cases.length,'exact upstream lexical resolver projections (status, successor, score, threshold, audit, validity)');

const {env,dispose}=await getPlatformProxy({persist:false});
const DB=env.DB;
const migrate=async path=>{for(const stmt of readFileSync(new URL(path,import.meta.url),'utf8').split(';'))if(stmt.trim())await DB.prepare(stmt).run();};
let seq=0;
const add=async(subject,body,stamp)=>{const episode=id(++seq);await DB.prepare('INSERT INTO episodes(id,subject,source,type,body,created) VALUES(?,?,?,?,?,?)').bind(episode,subject,'user','message',body,stamp).run();return episode;};
const counts=async subject=>DB.prepare(`SELECT m.status,count(*) AS n FROM parity_memories m JOIN episodes e ON e.id=m.episode_id WHERE e.subject=? GROUP BY m.status ORDER BY m.status`).bind(subject).all().then(r=>r.results);
const audits=async subject=>DB.prepare('SELECT * FROM parity_supersession_records WHERE subject_id=? ORDER BY superseded_memory_id,superseding_memory_id,rule').bind(subject).all().then(r=>r.results);
const seed=async(subject,bodies)=>{
  for(const [i,b] of bodies.entries())await add(subject,b,new Date(Date.UTC(2025,0,i+1)).toISOString().replace('T',' ').slice(0,19));
  let r;do{r=await compileSubject(DB,subject)}while(r.has_more);
  await DB.prepare('UPDATE parity_memories SET created_at=(SELECT created FROM episodes WHERE id=episode_id) WHERE episode_id IN (SELECT id FROM episodes WHERE subject=?)').bind(subject).run();
};
try{
  await migrate('../schema.sql');await migrate('./storage.sql');await migrate('./conflicts.sql');await migrate('./conflicts.sql');
  await seed('a',['I use migration batch limit of 48 records per transaction.','I use migration batch limit of 24 records per transaction.']);
  await seed('b',['I use migration batch limit of 48 records per transaction.']);
  const result=await resolveSubjectConflicts(DB,'a');
  assert.equal(result.superseded_ids.length,2);
  assert.deepEqual(await counts('a'),[{status:'active',n:2},{status:'superseded',n:2}]);
  assert.deepEqual(await counts('b'),[{status:'active',n:2}]);
  const records=await audits('a');assert.equal(records.length,2);
  assert.ok(records.every(r=>r.rule==='lexical'&&r.valid_to==='2025-01-02 00:00:00'));
  const ctx=await assembleContext(DB,'a','migration batch limit records per transaction',{max_tokens:120});
  assert.match(ctx.assembled_context,/24 records/);assert.doesNotMatch(ctx.assembled_context,/48 records/);
  assert.equal((await resolveSubjectConflicts(DB,'a')).superseded_ids.length,0);
  assert.deepEqual(await audits('a'),records);
  console.log('PASS atomic status/source validity records, stale-only raw suppression, subject isolation, retry');

  await seed('widen',['I use refund approval for orders under 30 days.','I use refund approval for orders.']);
  const w=await resolveSubjectConflicts(DB,'widen');
  assert.ok(w.decisions.some(d=>d.rule==='widening_skipped'));
  const wr=await audits('widen');assert.ok(wr.some(r=>r.rule==='widening_skipped'));
  await resolveSubjectConflicts(DB,'widen');assert.deepEqual(await audits('widen'),wr);
  console.log('PASS widening skips recorded once and not mistaken for supersession');

  await seed('rollback',['I use migration batch limit of 48 records per transaction.','I use migration batch limit of 24 records per transaction.']);
  await DB.prepare(`CREATE TRIGGER fail_conflict_status BEFORE UPDATE OF status ON parity_memories WHEN NEW.episode_id IN (SELECT id FROM episodes WHERE subject='rollback') BEGIN SELECT RAISE(ABORT,'test failure'); END`).run();
  await assert.rejects(resolveSubjectConflicts(DB,'rollback'));
  assert.deepEqual(await counts('rollback'),[{status:'active',n:4}]);assert.deepEqual(await audits('rollback'),[]);
  await DB.prepare('DROP TRIGGER fail_conflict_status').run();
  await resolveSubjectConflicts(DB,'rollback');assert.equal((await audits('rollback')).length,2);
  console.log('PASS transaction rollback and recoverable retry');

  await seed('race',['I use migration batch limit of 48 records per transaction.','I use migration batch limit of 24 records per transaction.']);
  // Two concurrent resolutions compare the same active snapshot or one sees
  // completed state. A stale writer must fail rather than double-retire.
  const race=await Promise.allSettled([resolveSubjectConflicts(DB,'race'),resolveSubjectConflicts(DB,'race')]);
  assert.ok(race.some(r=>r.status==='fulfilled'));assert.equal((await audits('race')).length,2);
  assert.deepEqual(await counts('race'),[{status:'active',n:2},{status:'superseded',n:2}]);
  assert.equal((await DB.prepare('SELECT count(*) AS n FROM parity_conflict_guard').first()).n,0);
  console.log('PASS concurrent snapshot guard, no duplicate or torn writes');
  await seed('stale',['I use migration batch limit of 48 records per transaction.','I use migration batch limit of 24 records per transaction.']);
  const staleDB={prepare:DB.prepare.bind(DB),batch:async statements=>{
    await add('stale','I use migration batch limit of 12 records per transaction.','2025-01-03 00:00:00');
    await compileSubject(DB,'stale');
    await DB.prepare("UPDATE parity_memories SET created_at=(SELECT created FROM episodes WHERE id=episode_id) WHERE episode_id IN (SELECT id FROM episodes WHERE subject='stale')").run();
    return DB.batch(statements);
  }};
  await assert.rejects(resolveSubjectConflicts(staleDB,'stale'));
  assert.deepEqual(await counts('stale'),[{status:'active',n:6}]);assert.deepEqual(await audits('stale'),[]);
  await resolveSubjectConflicts(DB,'stale');
  const latest=await assembleContext(DB,'stale','migration batch limit records per transaction',{max_tokens:180});
  assert.match(latest.assembled_context,/12 records/);assert.doesNotMatch(latest.assembled_context,/48 records|24 records/);
  console.log('PASS forced snapshot change rolls back, retry selects latest value');

  await add('wrapped','I prefer migration branch feature/example.','2025-01-01 00:00:00');
  await compileAndResolveSubject(DB,'wrapped');
  await add('wrapped','I prefer migration branch feature/revised.','2025-01-02 00:00:00');
  // Compile anchor ties are broken with valid_from, as upstream does.
  const wrapped=await compileAndResolveSubject(DB,'wrapped');
  assert.ok(wrapped.superseded_ids.length>=1);
  console.log('PASS experimental compile + resolve entry point');

  // Replay the exact previously evaluated second handoff, not a tuned input.
  await seed('revision',revisionEpisodes);
  const before=await assembleContext(DB,'revision',revisionQuery,{max_tokens:420});
  const snapshot=(await DB.prepare(`SELECT m.id,m.kind,m.content,m.status,m.created_at,e.created AS valid_from
    FROM parity_memories m JOIN episodes e ON e.id=m.episode_id WHERE e.subject='revision' AND m.status='active' ORDER BY m.created_at,m.id`).all()).results;
  const oracle=spawnSync('../.venv/bin/python',['parity/conflict-reference.py'],{input:JSON.stringify({snapshot}),encoding:'utf8',env:{...process.env,PYTHONPATH:'..'}});
  assert.equal(oracle.status,0,oracle.stderr);
  const refRevision=JSON.parse(oracle.stdout);
  const resolution=await resolveSubjectConflicts(DB,'revision');
  assert.deepEqual(resolution.rows.map(project),refRevision.rows.map(project));
  assert.deepEqual(resolution.decisions.map(decision),refRevision.decisions.map(decision));
  const after=await assembleContext(DB,'revision',revisionQuery,{max_tokens:420});
  const facts=(await DB.prepare(`SELECT m.content FROM parity_memories m JOIN episodes e ON e.id=m.episode_id
      WHERE e.subject='revision' AND m.kind='profile_fact' AND m.status='active'`).all()).results.map(r=>r.content).join('\n');
  for(const v of ['juniper-quay-stage-v2','relocate/juniper-quay-d1','24 records','Lina','duplicate booking ID','no production deployment'])assert.ok(facts.includes(v),v);
  for(const v of ['juniper-quay-stage-v1','relocate/juniper-quay-pg','48 records','Omar'])assert.ok(!facts.includes(v),v);
  for(const v of ['juniper-quay-stage-v2','relocate/juniper-quay-d1','24 records','Lina','duplicate booking ID','no production deployment'])assert.ok(after.assembled_context.includes(v),v);
  console.log('PASS 60-episode handoff: all 4 former active facts retired, 6 current rules retained; exact upstream parity');
  console.log(JSON.stringify({before_tokens:before.token_estimate,after_tokens:after.token_estimate,
      superseded_count:resolution.superseded_ids.length,stale_mentions_remaining:['juniper-quay-stage-v1','relocate/juniper-quay-pg','48','Omar'].filter(x=>after.assembled_context.includes(x)),after:after.assembled_context},null,2));
}finally{await dispose();}
