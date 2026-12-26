// Stateless Streamable HTTP. Each request completes with JSON or an empty 202.
const names = ['makiko','myuzu','dot','codex']
const recipients = ['all','myuzu','dot','codex']
const str = (maxLength=128)=>({type:'string',minLength:1,maxLength})
const integer = (minimum,maximum)=>({type:'integer',minimum,maximum})
const thread = {...str(48),pattern:'^[A-Za-z0-9_-]+$'}
const subject_id = {...str(),description:'Use the subject_id returned by post_message for that thread and audience.'}
const schema = (properties,required=Object.keys(properties))=>({type:'object',properties,required,additionalProperties:false})
const tools = [
 ['post_message','Append a message and save its episode atomically.', '/v1/messages',
  schema({thread_id:thread,sender:{enum:names},recipient:{enum:recipients},body:str(2048)})],
 ['read_messages','Read broadcasts and messages for one participant, oldest first within each page.', '/v1/messages/read',
  schema({thread,for:{enum:names},limit:integer(1,50),after:integer(0,Number.MAX_SAFE_INTEGER)},['thread','for'])],
 ['save_episode','Save a standalone episode. Messages already create episodes.', '/v1/episodes',
  schema({subject_id,source:str(),type:str(),payload:schema({text:str(2048)})})],
 ['compile_memories','Compile a batch of saved episodes for one subject.', '/v1/memories/compile',schema({subject_id})],
 ['get_context','Retrieve bounded context with provenance.', '/v1/context',
  schema({subject_id,task:{type:'string',maxLength:1024},max_tokens:integer(1,4096)},['subject_id'])]
].map(([name,description,path,inputSchema])=>({name,description,path,inputSchema}))

const versions=['2025-11-25','2025-06-18','2025-03-26']
const object=x=>x!==null && typeof x==='object' && !Array.isArray(x)
function matches(s,v){
 if(s.enum) return s.enum.includes(v)
 if(s.type==='integer') return Number.isSafeInteger(v)&&v>=s.minimum&&v<=s.maximum
 if(s.type==='string') return typeof v==='string' && v.length<=(s.maxLength) &&
   v.length>=(s.minLength??0) && (!s.pattern||new RegExp(s.pattern).test(v))
 return object(v)&&s.required.every(k=>Object.hasOwn(v,k))&&
   Object.keys(v).every(k=>Object.hasOwn(s.properties,k)&&matches(s.properties[k],v[k]))
}

export async function mcp(req,run){
 const origin=req.headers.get('Origin')
 if(origin && origin!==new URL(req.url).origin) return new Response(null,{status:403})
 if(req.method!=='POST') return new Response(null,{status:405,headers:{Allow:'POST'}})
 const version=req.headers.get('MCP-Protocol-Version')
 if(version&&!versions.includes(version)) return new Response(null,{status:400})
 if(req.headers.get('Content-Type')?.split(';')[0].trim()!=='application/json') return new Response(null,{status:415})
 let id=null
 const reply=(value,status=200)=>Response.json({jsonrpc:'2.0',id,...value},{status})
 const error=(code,message,status)=>reply({error:{code,message}},status)
 let rpc
 try{rpc=await req.json()}catch{return error(-32700,'Parse error',400)}
 if(!object(rpc)||rpc.jsonrpc!=='2.0'||typeof rpc.method!=='string') return error(-32600,'Invalid request',400)
 if(!Object.hasOwn(rpc,'id')) return new Response(null,{status:202})
 if(typeof rpc.id!=='string'&&!Number.isSafeInteger(rpc.id)) return error(-32600,'Invalid id',400)
 id=rpc.id
 const p=rpc.params??{}
 if(!object(p)) return error(-32602,'Invalid params')
 switch(rpc.method){
  case 'initialize': return reply({result:{
   protocolVersion:versions.includes(p.protocolVersion)?p.protocolVersion:versions[0],
   capabilities:{tools:{}},serverInfo:{name:'memory-loop',version:'1.1.0'}}})
  case 'ping': return reply({result:{}})
  case 'tools/list': return reply({result:{tools:tools.map(({path,...tool})=>tool)}})
  case 'tools/call': {
   const tool=tools.find(t=>t.name===p.name)
   if(!tool||!matches(tool.inputSchema,p.arguments)) return error(-32602,'Unknown tool or invalid arguments')
   try{
    const response=await run(tool.path,p.arguments)
    return reply({result:{isError:!response.ok,content:[{type:'text',text:await response.text()}]}})
   }catch{return error(-32603,'Tool execution failed')}
  }
  default:return error(-32601,'Method not found')
 }
}

export async function messages(db,path,b){
 const tool=tools.find(t=>t.path===path)
 if(!matches(tool.inputSchema,b)) return Response.json({error:'Invalid message parameters'},{status:400})
 const sql=(q,...args)=>db.prepare(q).bind(...args)
 if(path==='/v1/messages'){
  const {thread_id,sender,recipient,body}=b
  if(!body.trim()||body.includes('\0')) return Response.json({error:'Invalid body'},{status:400})
  const subject_id='msg:'+thread_id+':'+recipient
  const episode_id=crypto.randomUUID()
  const [,insert]=await db.batch([
   sql("INSERT INTO episodes(id,subject,source,type,body) VALUES(?,?,?,'thread_message',?)",episode_id,subject_id,sender,body),
   sql('INSERT INTO messages(thread_id,sender,recipient,body,episode_id) VALUES(?,?,?,?,?)',thread_id,sender,recipient,body,episode_id)
  ])
  return Response.json({id:insert.meta.last_row_id,episode_id,subject_id},{status:201})
 }
 const {thread,limit=20,after}=b
 const order=after===undefined?'DESC':'ASC'
 const {results}=await sql(`SELECT *, 'msg:' || thread_id || ':' || recipient AS subject_id FROM messages
  WHERE thread_id=? AND recipient IN ('all',?) AND id>? ORDER BY id ${order} LIMIT ?`,thread,b.for,after??0,limit).all()
 if(after===undefined) results.reverse()
 return Response.json({messages:results,next_after:results.at(-1)?.id??after??0})
}
