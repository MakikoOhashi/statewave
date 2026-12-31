// Complete OAuth flow against local workerd with disposable KV and D1.
// Never log credentials, grants, consent cookies or authorization codes.
import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';
import {Miniflare} from 'miniflare';
import {runInNewContext} from 'node:vm';

const origin='https://statewave-d1-oauth-stage.invalid';
const resource=origin+'/mcp';
const chatgpt_redirect_uri='https://chatgpt.com/connector_platform_oauth_redirect';
const muse_redirect_uri='https://agent.meta.ai/api/hatch/oauth/callback';
const cue_redirect_uri='https://manus.im/api/webhook/mcp/callback';
const owner=randomBytes(32).toString('hex');
const bundle=await build({entryPoints:[new URL('./oauth-integration.mjs',import.meta.url).pathname],write:false,bundle:true,external:['cloudflare:workers'],format:'esm',platform:'browser',target:'es2022'});
const mf=new Miniflare({telemetry:{enabled:false},enableDevRegistry:false,workers:[{config:{
  name:'oauth-parity-stage',compatibilityDate:'2025-09-01',
  manifest:{mainModule:'index.mjs',modulesRoot:process.cwd(),modules:{'index.mjs':{type:'esm',contents:bundle.outputFiles[0].text}}},
  env:{
    DB:{type:'d1',id:'oauth-parity-d1'},OAUTH_KV:{type:'kv',id:'oauth-parity-kv'},
    PARITY_MODE:{type:'text',value:'oauth-staging'},OAUTH_ORIGIN:{type:'text',value:origin},
    OAUTH_REDIRECT_URIS:{type:'text',value:chatgpt_redirect_uri+','+muse_redirect_uri+','+cue_redirect_uri},
    OAUTH_OWNER_SECRET:{type:'text',value:owner}
  }
}}]});
const fetch=(url,opts={})=>mf.dispatchFetch(url,{redirect:'manual',...opts});
const post=(path,body,headers={})=>fetch(origin+path,{method:'POST',body,headers});
const json=(path,data,headers)=>post(path,JSON.stringify(data),{'Content-Type':'application/json',...headers});
const bearer=t=>({Authorization:'Bearer '+t});
async function check(promise,status,label){
  const r=await promise;
  assert.equal(r.status,status,label??new URL(r.url||origin).pathname);
  return r;
}
const register=uri=>json('/register',{client_name:'Synthetic MCP client',redirect_uris:[uri],token_endpoint_auth_method:'none'});
const rpc=(token,method,params={})=>json('/mcp',{jsonrpc:'2.0',id:1,method,params},{...bearer(token),Accept:'application/json, text/event-stream'});
async function call(token,name,args,fail=false){
  const r=await (await check(rpc(token,'tools/call',{name,arguments:args}),200,name)).json();
  assert.equal(r.result?.isError,fail,name);
  return JSON.parse(r.result.content[0].text);
}
async function client(redirect_uri=chatgpt_redirect_uri){
  const {client_id}=await (await check(register(redirect_uri),201,'registration')).json();
  const verifier=randomBytes(32).toString('base64url');
  const query={client_id,redirect_uri,resource,response_type:'code',scope:'memory:access',state:'synthetic',
    code_challenge_method:'S256',code_challenge:createHash('sha256').update(verifier).digest('base64url')};
  const start=(extra={})=>fetch(origin+'/authorize?'+new URLSearchParams({...query,...extra}));
  const token=params=>post('/token',new URLSearchParams({client_id,resource,...params}));
  const exchange=(code,code_verifier=verifier)=>token({grant_type:'authorization_code',code,redirect_uri,code_verifier});
  async function open(){
    const page=await check(start(),200,'consent');
    assert.match(page.headers.get('Content-Security-Policy'),/frame-ancestors 'none'/);
    assert.ok(page.headers.get('Content-Security-Policy').includes("form-action 'self' "+new URL(redirect_uri).origin+";"));
    assert.equal(page.headers.get('Referrer-Policy'),'strict-origin');
    const cookie=page.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');
    const html=await page.text();
    assert.match(html,/experimental staging/);
    assert.match(html,/Do not connect real personal or customer data/);
    const script=html.match(/<script nonce="([^"]+)">([\s\S]*?)<\/script>/);
    assert.ok(script,'staging submit feedback script');
    assert.ok(page.headers.get('Content-Security-Policy').includes("script-src 'nonce-"+script[1]+"'"));
    assert.match(html,/name="owner" type="password"/);
    assert.match(html,/name="decision" value="approve"/);
    let onSubmit;
    const status={textContent:''}, attrs={}, buttonAttrs={};
    const fakeForm={addEventListener(event, cb){assert.equal(event,'submit');onSubmit=cb;},setAttribute(k,v){attrs[k]=v;},querySelectorAll(){return [{setAttribute(k,v){buttonAttrs[k]=v;}}];}};
    runInNewContext(script[2],{document:{getElementById(id){return id==='consent'?fakeForm:status;}}});
    let prevented=0;
    onSubmit({preventDefault(){prevented++;}});
    assert.equal(prevented,0,'first submission is native');
    assert.equal(attrs['aria-busy'],'true');
    assert.equal(buttonAttrs['aria-disabled'],'true');
    assert.match(status.textContent,/処理中/);
    onSubmit({preventDefault(){prevented++;}});
    assert.equal(prevented,1,'second submission blocked');
    const handle=html.match(/name="handle" value="([^"]+)"/)[1];
    return (decision,secret,from=origin,binding=cookie)=>post('/authorize',new URLSearchParams({decision,owner:secret,handle}),{Cookie:binding,Origin:from});
  }
  async function approve(){
    const submit=await open();
    const wrong=await check(submit('approve','wrong'),403,'owner authentication');
    assert.match(await wrong.text(),/owner-secret/);
    const wrongOrigin=await check(submit('approve','wrong','https://invalid.example'),403,'origin validation');
    assert.match(await wrongOrigin.text(),/エラーコード: origin/);
    const noCookie=await check(submit('approve',owner,origin,''),400,'missing browser cookie');
    assert.match(await noCookie.text(),/browser-binding/);
    const response=await check(submit('approve',owner),200,'consent approval');
    assert.equal(response.headers.get('Referrer-Policy'),'no-referrer');
    assert.equal(response.headers.get('Cache-Control'),'no-store');
    const success=await response.text();
    assert.match(success,/承認を受け付けました/);
    assert.ok(success.includes((redirect_uri===muse_redirect_uri?'Muse':redirect_uri===cue_redirect_uri?'manus.im':'ChatGPT')+'に戻る'));
    assert.match(success,/location.replace\(document.getElementById\('callback'\).href\)/);
    assert.ok(response.headers.getSetCookie().length,'browser-bound cookie cleared');
    const replay=await check(submit('approve',owner),400,'second consent submission');
    assert.match(await replay.text(),/consent-used-or-expired/);
    const url=new URL(success.match(/id="callback" href="([^"]+)"/)[1].replace(/&#(\d+);/g,(_,n)=>String.fromCharCode(Number(n))));
    assert.equal(url.origin+url.pathname,redirect_uri);
    assert.equal(url.searchParams.get('state'),'synthetic');
    assert.equal(url.searchParams.get('iss'),origin);
    return url.searchParams.get('code');
  }
  return {start,open,approve,exchange,token};
}
try{
  const db=await mf.getD1Database('DB');
  async function migrate(file){
    for(const stmt of readFileSync(new URL(file,import.meta.url),'utf8').split(';')){
      if(stmt.trim())await db.prepare(stmt).run();
    }
  }
  for(const file of ['../schema.sql','./storage.sql','./conflicts.sql'])await migrate(file);
  const unauth=await check(fetch(resource),401,'OAuth challenge');
  assert.match(unauth.headers.get('WWW-Authenticate'),/resource_metadata/);
  const metadata=await (await check(fetch(origin+'/.well-known/oauth-protected-resource/mcp'),200,'resource metadata')).json();
  assert.equal(metadata.resource,resource);
  const issuer=await (await check(fetch(origin+'/.well-known/oauth-authorization-server'),200,'issuer metadata')).json();
  assert.equal(issuer.issuer,origin);
  assert.deepEqual(issuer.code_challenge_methods_supported,['S256']);
  await check(rpc('not-a-token','tools/list'),401,'invalid bearer');
  const rejected=await (await check(register('https://invalid.example/callback'),400,'redirect allowlist')).json();
  assert.equal(rejected.error,'invalid_redirect_uri');
  assert.match(rejected.error_description,/rejected HTTPS callback\(s\): https:\/\/invalid\.example\/callback/);
  const redacted=await (await check(register('https://invalid.example/callback?secret=synthetic-token'),400,'redacted callback')).json();
  assert.match(redacted.error_description,/query\/fragment omitted/);
  assert.doesNotMatch(redacted.error_description,/synthetic-token/);
  const fragment=await (await check(register('https://invalid.example/callback#fragment-secret'),400,'invalid fragment')).json();
  assert.doesNotMatch(fragment.error_description,/fragment-secret/);
  await check(register('https://agent.meta.ai/api/hatch/oauth/not-callback'),400,'exact Muse callback path');
  await check(register('https://manus.im/api/webhook/mcp/not-callback'),400,'exact Cue callback path');
  await check(fetch(resource.replace('https:','http:')),503,'HTTPS only');
  console.log('PASS protected resource, issuer, PKCE metadata, unauthenticated and invalid redirect rejection');

  const a=await client();
  await check(a.start({code_challenge_method:'plain'}),400,'PKCE method');
  await check(a.start({resource:origin+'/wrong'}),400,'resource binding');
  const reject=await a.open();
  const denied=await check(reject('deny',''),303,'denial');
  assert.equal(new URL(denied.headers.get('location')).searchParams.get('error'),'access_denied');
  await check(a.exchange(await a.approve(),randomBytes(32).toString('base64url')),400,'wrong verifier');
  const code=await a.approve();
  const grantA=await (await check(a.exchange(code),200,'code exchange')).json();
  assert.ok(grantA.access_token&&grantA.refresh_token);
  const b=await client(muse_redirect_uri);
  const grantB=await (await check(b.exchange(await b.approve()),200,'independent client')).json();
  assert.notEqual(grantA.access_token,grantB.access_token);
  const c=await client(cue_redirect_uri);
  const grantC=await (await check(c.exchange(await c.approve()),200,'independent Cue client')).json();
  assert.equal(new Set([grantA.access_token,grantB.access_token,grantC.access_token]).size,3);
  console.log('PASS owner approval, denial, callback, PKCE verifier and three independent OAuth grants');

  // A legitimate OAuth grant cannot read/write if the dedicated marker is missing.
  await check(rpc(grantA.access_token,'tools/list'),503,'unmarked database');
  await migrate('./stage.sql');
  const tools=await (await check(rpc(grantA.access_token,'tools/list'),200,'tools/list')).json();
  assert.deepEqual(tools.result.tools.map(t=>t.name),['post_message','read_messages','save_episode','compile_memories','get_context']);
  await check(json('/v1/context',{subject_id:'synthetic'},bearer(grantA.access_token)),404,'legacy REST disabled');
  const first=await call(grantA.access_token,'post_message',{thread_id:'oauth-synthetic',sender:'myuzu',recipient:'all',body:'I use migration batch limit of 48 records per transaction.'});
  const subject_id=first.subject_id;
  const read=await call(grantB.access_token,'read_messages',{thread:'oauth-synthetic',for:'dot'});
  assert.equal(read.messages[0].episode_id,first.episode_id);
  assert.match((await call(grantB.access_token,'get_context',{subject_id,max_tokens:120},true)).error,/Uncompiled/);
  assert.equal((await call(grantA.access_token,'compile_memories',{subject_id})).memories_created,2);
  const revision=await call(grantB.access_token,'post_message',{thread_id:'oauth-synthetic',sender:'dot',recipient:'all',body:'I use migration batch limit of 24 records per transaction.'});
  assert.equal((await call(grantB.access_token,'compile_memories',{subject_id})).superseded_ids.length,2);
  const result=await call(grantA.access_token,'get_context',{subject_id,task:'migration batch limit records',max_tokens:120});
  assert.match(result.assembled_context,/24 records/);
  assert.doesNotMatch(result.assembled_context,/48 records/);
  const cueResult=await call(grantC.access_token,'get_context',{subject_id,task:'migration batch limit records',max_tokens:120});
  assert.equal(cueResult.assembled_context,result.assembled_context);
  assert.ok(result.token_estimate<=120);
  assert.ok(Object.values(result.source_episode_ids).flat().includes(revision.episode_id));
  assert.equal((await call(grantA.access_token,'compile_memories',{subject_id})).memories_created,0);
  const next=await (await check(a.token({grant_type:'refresh_token',refresh_token:grantA.refresh_token}),200,'refresh grant')).json();
  await check(rpc(next.access_token,'ping'),200,'refreshed access');
  // Provider intentionally revokes the compromised grant after code replay.
  await check(a.exchange(code),400,'authorization code replay');
  await check(rpc(grantB.access_token,'ping'),200,'other independent grant still active');
  console.log('PASS dedicated DB guard, OAuth-only tools, separate-client memory update/retrieval and token refresh');
}finally{await mf.dispose();}
