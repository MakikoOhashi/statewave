// Run only against a test thread. Uses the official MCP client installed separately.
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import assert from 'node:assert/strict'
const base=process.env.WORKER_URL||'http://127.0.0.1:8792'
assert.ok(['http://127.0.0.1:8792','https://memory-loop.makiron19831014.workers.dev'].includes(base))
assert.ok(process.env.API_KEY,'Set API_KEY in your shell')
const headers={Authorization:'Bearer '+process.env.API_KEY,'Content-Type':'application/json'}
const thread='demo-'+crypto.randomUUID().slice(0,8)
const client=new Client({name:'minna-smoke',version:'1.0'})
const report={base,thread,roles:'scripted fixtures, no external agents'}
const rest=(url,body)=>fetch(base+'/v1/messages'+url,{headers,method:body?'POST':'GET',body:JSON.stringify(body)})
async function call(name,args){
 const r=await client.callTool({name,arguments:args})
 assert.ok(!r.isError,name)
 return JSON.parse(r.content[0].text)
}
try{
 assert.equal((await fetch(base+'/mcp')).status,401)
 assert.equal((await fetch(base+'/mcp',{headers})).status,405)
 assert.equal((await fetch(base+'/mcp',{headers:{...headers,Origin:'https://invalid.example'},method:'POST'})).status,403)
 await client.connect(new StreamableHTTPClientTransport(new URL(base+'/mcp'),{requestInit:{headers}}))
 report.tools=(await client.listTools()).tools.map(t=>t.name)
 assert.equal(report.tools.length,5)
 const post=(sender,recipient,body)=>call('post_message',{thread_id:thread,sender,recipient,body})
 const read=who=>call('read_messages',{thread,for:who})
 const body='Decision: share the meeting notes in D1. Please confirm that both agents can see this announcement. Keep personal replies in the addressed inbox and preserve the complete conversation for later review.'
 const first=await post('myuzu','all',body)
 for(const who of ['dot','codex']) assert.equal((await read(who)).messages[0].body,body)
 await post('dot','myuzu','I can see the meeting notes.')
 await post('codex','myuzu','I can confirm the broadcast reached my inbox.')
 const direct={thread_id:thread,sender:'makiko',recipient:'dot',body:'Please check the draft.'}
 assert.equal((await rest('',direct)).status,201)
 assert.equal((await rest('',{...direct,sender:'unknown'})).status,400)
 assert.equal((await rest('?thread='+thread+'&for=dot&limit=51')).status,400)
 const inbox={}
 for(const who of ['myuzu','dot','codex','makiko']){
  const r=await read(who)
  inbox[who]=r.messages.map(m=>m.sender+' → '+m.recipient)
 }
 assert.deepEqual(inbox,{myuzu:['myuzu → all','dot → myuzu','codex → myuzu'],dot:['myuzu → all','makiko → dot'],codex:['myuzu → all'],makiko:['myuzu → all']})
 report.inbox=inbox
 report.replies=(await read('myuzu')).messages.slice(1).map(m=>[m.sender,m.body])
 const page=await (await rest('?thread='+thread+'&for=dot&limit=1&after='+first.id)).json()
 assert.deepEqual(page.messages.map(m=>m.body),[direct.body])
 assert.equal((await call('read_messages',{thread:thread+'-other',for:'dot'})).messages.length,0)
 const subject_id=first.subject_id
 const episode=await call('save_episode',{subject_id:thread,source:'test',type:'note',payload:{text:'Standalone test'}})
 assert.ok(episode.episode_id)
 const compiled=await call('compile_memories',{subject_id})
 assert.equal(compiled.compiled,1)
 const context=await call('get_context',{subject_id,task:'meeting'})
 assert.equal(context.provenance[0].episode_id,first.episode_id)
 assert.equal(context.assembled_context,'[decision] '+body.slice(0,159)+'…')
 const repeat=await call('compile_memories',{subject_id})
 assert.equal(repeat.compiled,0)
 report.memory={subject_id,original_characters:body.length,excerpt_characters:160,compiled,context,repeat}
 report.status='PASS'
 console.log(JSON.stringify(report,null,2))
}finally{await client.close()}
