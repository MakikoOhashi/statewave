import {getPlatformProxy} from 'wrangler'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import worker from './worker.mjs'
const mf=await getPlatformProxy({persist:false})
try {
 const DB=mf.env.DB
 for(const stmt of readFileSync('schema.sql','utf8').split(';')) if(stmt.trim()) await DB.prepare(stmt).run()
 let offline=true
 const index=new Map()
 const env={DB,API_KEY:'test',AI:{async run(model,{text}){
  assert.equal(model,'@cf/baai/bge-small-en-v1.5')
  return {data:text.map(t=>Array.from({length:384},(_,i)=>+(i===Number(/tea|drink/.test(t)))))} 
 }},VECTOR:{
  async upsert(rows){if(offline)throw Error();for(const row of rows)index.set(row.id,row)},
  async query(v,{namespace}){
   if(offline)throw Error()
   return {matches:[...index.values()].filter(r=>r.namespace===namespace).map(r=>({id:r.id,score:r.values.reduce((a,x,i)=>a+x*v[i],0)}))}
  }
 }}
 async function post(path,body={}){
  const r=await worker.fetch(new Request('https://example.org/v1/'+path,{method:'POST',headers:{Authorization:'Bearer test'},body:JSON.stringify({subject_id:'a',...body})}),env)
  assert.ok(r.ok)
  return r.json()
 }
 for(const text of ['I prefer tea','Decision: walk'])await post('episodes',{source:'chat',type:'message',payload:{text}})
 assert.deepEqual(await post('memories/compile'),{compiled:2,indexing:'retry'})
 offline=false
 assert.deepEqual(await post('memories/compile'),{compiled:0,indexing:'submitted'})
 assert.equal(index.size,2)
 const r=await post('context',{task:'drink'})
 assert.equal(r.retrieval,'hybrid')
 assert.ok(r.assembled_context.startsWith('[preference] I prefer tea'))
 env.VECTOR.query=async()=>({matches:[{id:index.keys().next().value,score:1}]})
 assert.equal((await post('context',{subject_id:'b',task:'drink'})).assembled_context,'')
 env.VECTOR.query=async()=>{throw Error()}
 assert.equal((await post('context',{task:'tea'})).retrieval,'lexical-fallback')
 console.log('PASS | Miniflare D1 + simulated AI and Vectorize | retry, ranking, cross-subject rejection, fallback')
} finally {await mf.dispose()}
