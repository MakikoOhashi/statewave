// Apache-2.0 adaptation of server/services/context.py (lexical, plain-text
// subset) and server/services/tokenization.py. See ../NOTICE.md.
import {Tiktoken} from 'js-tiktoken/lite';
import ranks from 'js-tiktoken/ranks/cl100k_base';
import {COMPILER_VERSION} from './storage.mjs';
import {activeSnapshotQuery,MAX_ACTIVE,resolveLegacy} from './conflicts.mjs';

export class ContextNotReadyError extends Error {}

const encoder = new Tiktoken(ranks);
export const countTokens = text => encoder.encode(text, [], []).length;
const NOTE = "_No stored context is directly associated with this task. The items below are this subject's general memory, not task-specific._";
const STOPWORDS = new Set(("i me my we our you your he she it they them their this that "+
  "is am are was were be been being have has had do does did will would "+
  "shall should can could may might must a an the and but or nor for "+
  "so yet at by from in into of on to up with as if then else when "+
  "where how what which who whom why all any each every no not only "+
  "very just also too hi hello thanks thank okay ok yes please hey "+
  "sure got get let know think want need help").split(' '));
const urgency = "urgent critical blocked deadline asap emergency breaking outage downtime compliance sla escalat immediately production_down p0 p1 severity".split(' ').map(s=>s.replace('_',' '));
const words = text => new Set(text.toLowerCase().split(/\s+/u).map(s=>s.replace(/^[?.,:;()[\]{}'"!]+|[?.,:;()[\]{}'"!]+$/gu,'')).filter(Boolean));
const overlap = (a,b) => [...a].filter(t=>b.has(t)).length;
const relevance=(content,tokens)=>tokens.size ? (overlap(tokens,words(content))/tokens.size)*5 : 0;
const short=(s,n)=>Array.from(s).slice(0,n).join('');
const timestamp=s=>Date.parse(s.includes('T')?s:s.replace(' ','T')+'Z');
function recency(rows) {
  const dates=rows.map(r=>timestamp(r.created_at));
  const min=Math.min(...dates),max=Math.max(...dates);
  return row=>max===min?5:((timestamp(row.created_at)-min)/(max-min))*5;
}
const section={profile_fact:'facts',procedure:'procedures',episode_summary:'history'};
const headings={facts:'## About this user',procedures:'## Procedures',history:'## Recent history',episodes:'## Recent interactions'};
function memoryLine(row){
  let body=row.content;
  if(row.kind==='episode_summary'){
    const parts=body.trim().split('\n').map(s=>s.trim().replace(/^(user|assistant|system):\s*/u,'')).filter(Boolean);
    body=(parts.length>2?[parts[0],parts.at(-1)]:parts).join(' → ');
  }
  const date=row.valid_from && !/\b20[1-9]\d\b/u.test(body)?'['+row.valid_from.slice(0,10)+'] ':'';
  return '- '+date+body;
}
const episodeLine=row=>'- ['+row.source+'/'+row.type+'] '+(row.body?short(row.body,150):'(no text content)');

// Internal, single-owner experimental adapter. Candidates are ordered exactly
// as upstream's lexical pool, with source time = created (legacy D1 has no
// occurred_at). No semantic retrieval, sessions, policies, receipt or TTL.
export async function fetchCandidates(db, subject_id, {requireResolved=false}={}){
  if(typeof subject_id!=='string'||!subject_id.trim()||new TextEncoder().encode(subject_id).length>64) throw new TypeError('Invalid subject_id');
  const queries=Object.entries({profile_fact:50,procedure:20,episode_summary:30}).map(([kind,limit])=>
    db.prepare(`SELECT m.*,e.created AS valid_from FROM parity_memories m
      JOIN episodes e ON e.id=m.episode_id WHERE e.subject=? AND m.compiler_version=? AND m.kind=? AND m.status='active'
      ORDER BY m.created_at DESC,m.id DESC LIMIT ?`).bind(subject_id,COMPILER_VERSION,kind,limit));
  queries.push(db.prepare(`SELECT id,source,type,body,created AS created_at FROM episodes
    WHERE subject=? ORDER BY created DESC,id DESC LIMIT 30`).bind(subject_id));
  queries.push(db.prepare(`SELECT e.id FROM episodes e JOIN parity_memories m ON m.episode_id=e.id
    WHERE e.subject=? AND m.compiler_version=? GROUP BY e.id HAVING SUM(m.status='active')=0`).bind(subject_id,COMPILER_VERSION));
  if(requireResolved){
    queries.push(db.prepare(`SELECT EXISTS(SELECT 1 FROM episodes e WHERE e.subject=?
      AND NOT EXISTS(SELECT 1 FROM parity_compiled_episodes p WHERE p.episode_id=e.id AND p.compiler_version=?)) AS pending`)
      .bind(subject_id,COMPILER_VERSION));
    queries.push(activeSnapshotQuery(db,subject_id));
  }
  // Read readiness and candidates in the same transactional batch. Never
  // return unresolved memories or raw episodes arriving between separate reads.
  const results=await db.batch(queries);
  if(requireResolved){
    if(results[5].results[0].pending)throw new ContextNotReadyError('Uncompiled episodes; compile before reading context');
    const active=results[6].results;
    if(active.length>MAX_ACTIVE)throw new ContextNotReadyError('Conflict snapshot exceeds prototype limit');
    if(resolveLegacy(active).superseded_ids.length)throw new ContextNotReadyError('Unresolved conflicts; retry compilation');
  }
  return {memories:results.slice(0,3).flatMap(r=>r.results).map(m=>({...m,source_episode_ids:[m.episode_id]})),
    episodes:results[3].results.reverse(),obsolete:results[4].results.map(r=>r.id)};
}
export function assembleCandidates({memories,episodes,obsolete=[]},task,max_tokens){
  if(typeof task!=='string'||!Number.isInteger(max_tokens)||max_tokens<1||max_tokens>8192||new TextEncoder().encode(task).length>32768) throw new TypeError('Invalid task or token budget');
  const tokens=words(task), meaningful=new Set([...tokens].filter(t=>!STOPWORDS.has(t)));
  const covered=new Set(memories.filter(m=>m.kind==='episode_summary').flatMap(m=>m.source_episode_ids));
  const obsoleteIds=new Set(obsolete);
  const mr=recency(memories),er=recency(episodes);
  let taskRelevant=false;
  const scored=memories.map(m=>{
    if(overlap(meaningful,words(m.content)))taskRelevant=true;
    return {row:m,kind:'memory',section:section[m.kind],text:memoryLine(m),
      score:({profile_fact:10,procedure:8,episode_summary:5}[m.kind])+mr(m)+relevance(m.content,tokens)+3};
  });
  for(const e of episodes){
    if(covered.has(e.id)||obsoleteIds.has(e.id))continue;
    if(overlap(meaningful,words(e.body)))taskRelevant=true;
    const action=['assistant','agent','tool','system'].includes(e.source)||['action','tool_call','resolution_attempt'].includes(e.type);
    scored.push({row:e,kind:'episode',section:'episodes',text:episodeLine(e),
      score:3+er(e)+relevance(e.body,tokens)+(action?2:0)+(urgency.some(k=>e.body.toLowerCase().includes(k))?2:0)+(e.body&&Array.from(e.body.trim()).length<20?-2:0)});
  }
  scored.sort((a,b)=>b.score-a.score);
  const header='## Task\n'+task+'\n', showNote=Boolean(task.trim())&&!taskRelevant;
  const lines={facts:[],procedures:[],history:[],episodes:[]};
  const render=()=>[header,...(showNote?[NOTE,'']:[]),...Object.keys(lines).flatMap(k=>lines[k].length?[headings[k],...lines[k],'']:[])].join('\n');
  let used=countTokens(header)+(showNote?countTokens(NOTE+'\n'):0);
  if(countTokens(render())>max_tokens)throw new RangeError('Task and required caveat exceed token budget');
  const provenance={fact_ids:[],summary_ids:[],procedure_ids:[],episode_ids:[],stale_embedding_model_memory_ids:[]};
  const sources={};
  for(const item of scored){
    const n=countTokens(item.text);
    if(used+n+10>max_tokens)continue; // upstream's candidate budget rule
    lines[item.section].push(item.text);
    // Upstream reserves ~10 tokens for headers. Check actual assembled text
    // too, so the D1 boundary is strict even at multi-section edge budgets.
    if(countTokens(render())>max_tokens){lines[item.section].pop();continue;}
    used+=n;
    const key={facts:'fact_ids',procedures:'procedure_ids',history:'summary_ids',episodes:'episode_ids'}[item.section];
    provenance[key].push(item.row.id);
    if(item.kind==='memory')sources[item.row.id]=item.row.source_episode_ids;
  }
  const assembled_context=render();
  return {task,assembled_context,token_estimate:countTokens(assembled_context),provenance,source_episode_ids:sources};
}
export async function assembleContext(db,subject_id,task,{max_tokens=512,requireResolved=false}={}){
  return {subject_id,...assembleCandidates(await fetchCandidates(db,subject_id,{requireResolved}),task,max_tokens)};
}
