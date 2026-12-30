// Statewave contributors (Apache-2.0). Independent Cloudflare adaptation. See NOTICE.md.
import {mcp,messages} from './mcp.mjs'
const valid = (s,n=128)=>typeof s==='string' && s.trim() && s.length<=n
const json = (body,status=200)=>Response.json(body,{status})
const tokens = s=>new Set(s.toLowerCase().match(/[\p{L}\p{N}]+/gu))
const embed = async (env,text)=>(await env.AI.run('@cf/baai/bge-small-en-v1.5',{text})).data

export default {
 async fetch(req,env){
  if(!env.API_KEY || req.headers.get('Authorization')!=='Bearer '+env.API_KEY) return json({error:'Unauthorized'},401)
  const url=new URL(req.url)
  const path=url.pathname
  if(path==='/mcp' && env.MCP_AUTH_MODE==='local-test' && ['localhost','127.0.0.1'].includes(url.hostname)) return handleMcp(req,env)
  if(path==='/v1/messages'&&req.method==='GET'){
   const args=Object.fromEntries(url.searchParams)
   for(const k of ['after','limit']) if(k in args) args[k]=/^\d+$/.test(args[k])?Number(args[k]):NaN
   return runLegacyRoute(env,'/v1/messages/read',args)
  }
  if(req.method!=='POST') return json({},405)
  if(path==='/v1/messages/read') return json({},404)
  return runLegacyRoute(env,path,await req.json().catch(()=>null))
 }
}

export async function runLegacyRoute(env,path,b){
  if(path==='/v1/messages'||path==='/v1/messages/read') return messages(env.DB,path,b)
  const s=b?.subject_id
  if(!valid(s)||new TextEncoder().encode(s).length>64) return json({error:'Invalid subject_id'},400)
  const sql=(q,...args)=>env.DB.prepare(q).bind(...args)
  const vectors=!!(env.AI && env.VECTOR)
  if(path==='/v1/episodes'){
   const {source,type,payload}=b
   if(!valid(source)||!valid(type)||!valid(payload?.text,2048)) return json({error:'Expected source, type and payload.text'},400)
   const id=crypto.randomUUID()
   await sql('INSERT INTO episodes(id,subject,source,type,body) VALUES(?,?,?,?,?)',id,s,source,type,payload.text).run()
   return json({episode_id:id,subject_id:s},201)
  }
  if(path==='/v1/memories/compile'){
   const result=await sql(`INSERT INTO memories(episode,kind,content)
    SELECT seq,CASE WHEN lower(trim(body)) LIKE 'i prefer %' THEN 'preference'
     WHEN lower(trim(body)) LIKE 'decision:%' THEN 'decision' ELSE 'note' END,
     CASE WHEN type='thread_message' AND length(trim(body))>160
      THEN substr(trim(body),1,159)||'…' ELSE trim(body) END
    FROM episodes e WHERE subject=? AND NOT EXISTS
    (SELECT 1 FROM memories WHERE episode=e.seq) ORDER BY seq LIMIT 16`,s).run()
   let indexing='disabled'
   if(vectors){
    try{
     const {results:rows}=await sql(`SELECT seq,id,content FROM episodes JOIN memories ON seq=episode
       WHERE subject=? AND indexed=0 ORDER BY seq LIMIT 16`,s).all()
     if(rows.length){
      const data=await embed(env,rows.map(r=>r.content))
      await env.VECTOR.upsert(rows.map((r,i)=>({id:r.id,namespace:s,values:data[i]})))
      await env.DB.batch(rows.map(r=>sql('UPDATE memories SET indexed=1 WHERE episode=?',r.seq)))
     }
     indexing=rows.length?'submitted':'idle'
    }catch{indexing='retry'}
   }
   return json({compiled:result.meta.changes,indexing})
  }
  if(path!=='/v1/context') return json({},404)
  const {task='',max_tokens=512}=b
  if(typeof task!=='string'||task.length>1024||!Number.isInteger(max_tokens)||max_tokens<1||max_tokens>4096) return json({},400)
  let retrieval='lexical', hits=[]
  if(vectors && task.trim()){
   try{
    const [v]=await embed(env,[task])
    hits=(await env.VECTOR.query(v,{namespace:s,topK:8})).matches
    retrieval='hybrid'
   }catch{retrieval='lexical-fallback'}
  }
  const select='SELECT id AS episode_id,source,seq,kind,content FROM episodes JOIN memories ON seq=episode WHERE subject=?'
  const {results:rows}=await sql(select+' ORDER BY seq DESC LIMIT 64',s).all()
  if(hits.length){
   const extra=await sql(select+' AND id IN ('+hits.map(()=>'?').join(',')+')',s,...hits.map(h=>h.id)).all()
   for(const r of extra.results) if(!rows.some(x=>x.seq===r.seq)) rows.push(r)
  }
  const words=tokens(task)
  for(const r of rows) r.score=[...tokens(r.content)].filter(w=>words.has(w)).length+(hits.find(h=>h.id===r.episode_id)?.score??0)
  rows.sort((a,b)=>b.score-a.score||b.seq-a.seq)
  let assembled_context='',bytes=0
  const provenance=[]
  for(const r of rows){
   const line=(bytes?'\n':'')+'['+r.kind+'] '+r.content
   const size=new TextEncoder().encode(line).length
   if(bytes+size>max_tokens) continue
   assembled_context+=line
   bytes+=size
   provenance.push({episode_id:r.episode_id,source:r.source})
  }
  return json({subject_id:s,retrieval,assembled_context,provenance,bytes})
 }

export function handleMcp(req,env){
 return mcp(req,(route,args)=>runLegacyRoute(env,route,args))
}
