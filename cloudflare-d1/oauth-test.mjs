// Against wrangler.oauth-local.jsonc only. Never print grants, tokens or form values.
import assert from 'node:assert/strict'
import {randomBytes,createHash} from 'node:crypto'
const origin='http://127.0.0.1:8793'
const resource=origin+'/mcp'
const redirect_uri='https://chatgpt.com/connector_platform_oauth_redirect'
const owner=process.env.OAUTH_OWNER_SECRET
assert.ok(owner&&process.env.API_KEY)
const post=(path,body,headers={})=>fetch(origin+path,{method:'POST',body,headers,redirect:'manual'})
const json=(path,data,headers)=>post(path,JSON.stringify(data),{'Content-Type':'application/json',...headers})
const bearer=t=>({Authorization:'Bearer '+t})
async function check(r,status){
 if(r.status!==status) throw Error(new URL(r.url).pathname+' expected '+status+' got '+r.status)
 return r
}
const unauth=await check(await fetch(resource),401)
assert.ok(unauth.headers.get('WWW-Authenticate').includes('resource_metadata'))
const metadata=await (await fetch(origin+'/.well-known/oauth-protected-resource/mcp')).json()
assert.equal(metadata.resource,resource)
const issuer=await (await fetch(origin+'/.well-known/oauth-authorization-server')).json()
assert.deepEqual(issuer.code_challenge_methods_supported,['S256'])
await check(await fetch(resource,{headers:bearer(process.env.API_KEY)}),401)
const register=uri=>json('/register',{client_name:'Local MCP test',redirect_uris:[uri],token_endpoint_auth_method:'none'})
await check(await register('https://invalid.example/callback'),400)
const {client_id}=await (await check(await register(redirect_uri),201)).json()
console.log('PASS discovery, static key rejection, registration allowlist')
const verifier=randomBytes(32).toString('base64url')
const query={client_id,redirect_uri,resource,response_type:'code',scope:'memory:access',state:'local',
 code_challenge_method:'S256',code_challenge:createHash('sha256').update(verifier).digest('base64url')}
const start=(extra={})=>fetch(origin+'/authorize?'+new URLSearchParams({...query,...extra}),{redirect:'manual'})
await check(await start({code_challenge_method:'plain'}),400)
await check(await start({resource:origin+'/other'}),400)
async function open(){
 const page=await check(await start(),200)
 assert.equal(page.headers.get("referrer-policy"),"strict-origin")
 const cookie=page.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')
 const handle=(await page.text()).match(/name="handle" value="([^"]+)"/)[1]
 return (decision,secret,from=origin)=>post('/authorize',new URLSearchParams({decision,owner:secret,handle}),{Cookie:cookie,Origin:from})
}
const reject=await open()
const denied=await check(await reject('deny',''),303)
assert.equal(new URL(denied.headers.get('location')).searchParams.get('error'),'access_denied')
async function approve(){
 const submit=await open()
 await check(await submit('approve','wrong'),403)
 await check(await submit('approve','wrong','https://invalid.example'),403)
 const response=await check(await submit('approve',owner),303)
 const url=new URL(response.headers.get('location'))
 assert.ok(url.origin+url.pathname===redirect_uri)
 assert.equal(url.searchParams.get('state'),'local')
 assert.equal(url.searchParams.get('iss'),origin)
 return url.searchParams.get('code')
}
const token=params=>post('/token',new URLSearchParams({client_id,resource,...params}))
const exchange=(code,code_verifier)=>token({grant_type:'authorization_code',code,redirect_uri,code_verifier})
await check(await exchange(await approve(),randomBytes(32).toString('base64url')),400)
const code=await approve()
const grant=await (await check(await exchange(code,verifier),200)).json()
assert.ok(grant.access_token&&grant.refresh_token)
console.log('PASS origin, denial, owner check, issuer, resource and PKCE exchange')
const rpc=(token,method,params={})=>json('/mcp',{jsonrpc:'2.0',id:1,method,params},{...bearer(token),Accept:'application/json, text/event-stream'})
const list=await (await check(await rpc(grant.access_token,'tools/list'),200)).json()
assert.deepEqual(list.result.tools.map(t=>t.name),['post_message','read_messages','save_episode','compile_memories','get_context'])
async function call(name,args){
 const r=await (await check(await rpc(grant.access_token,'tools/call',{name,arguments:args}),200)).json()
 assert.equal(r.result?.isError,false,name)
 return JSON.parse(r.result.content[0].text)
}
const thread='local-'+randomBytes(5).toString('hex')
const {subject_id}=await call('post_message',{thread_id:thread,sender:'myuzu',recipient:'all',body:'Hello'})
assert.equal((await call('read_messages',{thread,for:'dot'})).messages[0].body,'Hello')
await call('save_episode',{subject_id,source:'local',type:'note',payload:{text:'I prefer tea'}})
assert.equal((await call('compile_memories',{subject_id})).compiled,2)
assert.match((await call('get_context',{subject_id})).assembled_context,/tea/)
await check(await json('/v1/context',{subject_id},bearer(grant.access_token)),401)
await check(await json('/v1/context',{subject_id},bearer(process.env.API_KEY)),200)
const next=await (await check(await token({grant_type:'refresh_token',refresh_token:grant.refresh_token}),200)).json()
await check(await rpc(next.access_token,'ping'),200)
await check(await exchange(code,verifier),400)
console.log('PASS five tools, REST separation, refresh and code replay rejection')
