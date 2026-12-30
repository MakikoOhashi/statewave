// Apache-2.0 adaptation of upstream server/services/conflicts.py's legacy
// lexical path and tokenization.py at 0f26bc7. No claim extraction, tenant
// registry, semantic/LLM reconcile or production integration here.
// The projection compiler currently emits unkeyed memories only.
import {COMPILER_VERSION,compileSubject} from './storage.mjs';

const EDGE=/^[?.,:;()[\]{}'"!]+|[?.,:;()[\]{}'"!]+$/gu;
const STOP=new Set('the a an and or but of to in on at for with from by as is are was were be been being has have had do does did this that these those it its their his her my your our we you they he she i me us them about into over under than then now during while which who whom whose what when where why how also'.split(' '));
const MONTHS='january february march april may june july august september october november december'.split(' ');
const POLARITY=new Set(['not','never','cannot','nor','neither','none','without','longer']);
const tokenize=s=>new Set((s||'').toLowerCase().split(/\s+/u).map(t=>t.replace(EDGE,'')).filter(Boolean));
// The parity subset is English/ASCII lexical text; JS lowercase is not a
// complete Python Unicode casefold implementation, and digit classes differ.
const sig=s=>new Set(((s||'').toLowerCase().match(/[a-z0-9]+/g)||[]).filter(t=>t.length>=3&&!STOP.has(t)));
const numbers=s=>{const low=(s||'').toLowerCase();return new Set([...(low.match(/\d+(?:[.,]\d+)*/g)||[]),...MONTHS.filter(m=>low.includes(m))]);};
const difference=(a,b)=>[...a].filter(x=>!b.has(x));
const subset=(a,b)=>difference(a,b).length===0;
export function overlapScore(a,b){
  const x=tokenize(a.content),y=tokenize(b.content);
  const threshold=a.kind==='profile_fact'?0.6:0.8;
  return {score:x.size&&y.size?[...x].filter(t=>y.has(t)).length/new Set([...x,...y]).size:0,threshold};
}
export function widens(a,b){
  const x=sig(a.content),y=sig(b.content),n=numbers(a.content),m=numbers(b.content);
  return subset(y,x)&&subset(m,n)&&!difference(x,y).some(t=>POLARITY.has(t))&&(difference(x,y).length>0||difference(n,m).length>0);
}
const time=s=>s==null?-Infinity:Date.parse(s.includes('T')?s:s.replace(' ','T')+'Z');
const cmp=(a,b)=>a<b?-1:a>b?1:0;
// D1 timestamps default to whole seconds. For ties in both timestamps use
// D1 episode insertion order if present; bare upstream fixtures retain the
// original UUID tie-break. This is an intentional D1-specific deviation.
const sort=(a,b)=>cmp(time(a.created_at),time(b.created_at))||cmp(time(a.valid_from),time(b.valid_from))||(a.episode_seq!=null&&b.episode_seq!=null?cmp(a.episode_seq,b.episode_seq):0)||cmp(a.id,b.id);
export function resolveLegacy(input,{now=new Date().toISOString()}={}){
  const rows=input.map(r=>({...r})),groups=new Map(),decisions=[];
  for(const r of rows){if(!groups.has(r.kind))groups.set(r.kind,[]);groups.get(r.kind).push(r);}
  for(const group of groups.values()){
    group.sort(sort);
    for(let i=0;i<group.length;i++){
      const a=group[i];if(a.status!=='active')continue;
      for(let j=i+1;j<group.length;j++){
        const b=group[j];if(b.status!=='active')continue;
        const {score,threshold}=overlapScore(a,b);if(score<threshold)continue;
        const base={superseded_memory_id:a.id,superseding_memory_id:b.id,score,threshold};
        if(widens(a,b)){
          decisions.push({...base,rule:'widening_skipped',details:{dropped_sig_tokens:difference(sig(a.content),sig(b.content)).length,dropped_numbers:difference(numbers(a.content),numbers(b.content)).length},valid_to:null});
          continue;
        }
        a.status='superseded';a.valid_to=b.valid_from||now;
        decisions.push({...base,rule:'lexical',details:{},valid_to:a.valid_to});break;
      }
    }
  }
  return {rows,decisions,superseded_ids:decisions.filter(d=>d.rule==='lexical').map(d=>d.superseded_memory_id)};
}

export const MAX_ACTIVE=256;
const scope="m.compiler_version=? AND e.subject=? AND m.status='active'";
export function activeSnapshotQuery(db,subject_id){
  if(typeof subject_id!=='string'||!subject_id.trim()||new TextEncoder().encode(subject_id).length>64)throw new TypeError('Invalid subject_id');
  return db.prepare(`SELECT m.id,m.kind,m.content,m.status,m.created_at,e.created AS valid_from,e.seq AS episode_seq
    FROM parity_memories m JOIN episodes e ON e.id=m.episode_id WHERE ${scope} ORDER BY m.created_at,m.id LIMIT ?`)
    .bind(COMPILER_VERSION,subject_id,MAX_ACTIVE+1);
}
export async function resolveSubjectConflicts(db,subject_id){
  const {results:rows}=await activeSnapshotQuery(db,subject_id).all();
  // A bounded prototype must refuse rather than silently compare a partial set.
  if(rows.length>MAX_ACTIVE)throw new RangeError('Conflict snapshot exceeds prototype limit');
  const result=resolveLegacy(rows);
  if(!result.decisions.length)return result;
  const payload=JSON.stringify(result.decisions);
  if(new TextEncoder().encode(payload).length>64000)throw new RangeError('Conflict audit exceeds prototype limit');
  const ids=JSON.stringify(rows.map(r=>r.id)),run=crypto.randomUUID();
  // D1 batches are transactions. An optimistic active-ID snapshot guard fails
  // closed if another compile/resolver changed the active set after our read.
  // Status and audit are committed together or not at all. No text in audit.
  const statements=[
    db.prepare(`INSERT INTO parity_conflict_guard(run_id,ok)
      SELECT ?,CASE WHEN (SELECT COUNT(*) FROM parity_memories m JOIN episodes e ON e.id=m.episode_id WHERE ${scope})=?
       AND NOT EXISTS(SELECT 1 FROM parity_memories m JOIN episodes e ON e.id=m.episode_id WHERE ${scope} AND m.id NOT IN (SELECT value FROM json_each(?))) THEN 1 ELSE 0 END`)
      .bind(run,COMPILER_VERSION,subject_id,rows.length,COMPILER_VERSION,subject_id,ids),
    db.prepare(`INSERT INTO parity_supersession_records(subject_id,compiler_version,superseded_memory_id,superseding_memory_id,rule,score,threshold,details_json,valid_to)
      SELECT ?,?,json_extract(value,'$.superseded_memory_id'),json_extract(value,'$.superseding_memory_id'),json_extract(value,'$.rule'),json_extract(value,'$.score'),json_extract(value,'$.threshold'),json_extract(value,'$.details'),json_extract(value,'$.valid_to')
      FROM json_each(?) WHERE true ON CONFLICT(subject_id,compiler_version,superseded_memory_id,superseding_memory_id,rule) DO NOTHING`)
      .bind(subject_id,COMPILER_VERSION,payload),
    db.prepare(`UPDATE parity_memories SET status='superseded' WHERE status='active'
      AND id IN (SELECT json_extract(value,'$.superseded_memory_id') FROM json_each(?) WHERE json_extract(value,'$.rule')='lexical')`).bind(payload),
    db.prepare('DELETE FROM parity_conflict_guard WHERE run_id=?').bind(run)
  ];
  const saved=await db.batch(statements);
  if(saved.some(x=>!x.success))throw new Error('Resolution batch failed');
  return result;
}
// Explicit compile-time sequence for the experimental entry point. Compilation
// and resolution are separate transactions; do not serve context if resolution
// fails. Retrying when no new episodes remain still runs resolution. The old
// stage-2 and live endpoints do not invoke this function.
export async function compileAndResolveSubject(db,subject_id,options={}){
  const compile=await compileSubject(db,subject_id,options);
  const resolution=await resolveSubjectConflicts(db,subject_id);
  const retired=new Map(resolution.rows.filter(r=>r.status==='superseded').map(r=>[r.id,r.valid_to]));
  return {...compile,memories:compile.memories.map(m=>retired.has(m.id)?{...m,status:'superseded',valid_to:retired.get(m.id)}:m),superseded_ids:resolution.superseded_ids};
}
