// Execute the unchanged legacy OAuth smoke test without opening a listening
// socket. All network requests are confined to a disposable workerd instance.
import {randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';
import {Miniflare} from 'miniflare';
const origin='http://127.0.0.1:8793';
const owner=randomBytes(32).toString('hex'), key=randomBytes(32).toString('hex');
const bundle=await build({entryPoints:[new URL('../oauth.mjs',import.meta.url).pathname],
  write:false,bundle:true,external:['cloudflare:workers'],format:'esm',platform:'browser',target:'es2022'});
const mf=new Miniflare({telemetry:{enabled:false},enableDevRegistry:false,workers:[{config:{
  name:'legacy-oauth-regression',compatibilityDate:'2025-09-01',
  manifest:{mainModule:'index.mjs',modulesRoot:process.cwd(),modules:{'index.mjs':{type:'esm',contents:bundle.outputFiles[0].text}}},
  env:{DB:{type:'d1',id:'legacy-oauth-db'},OAUTH_KV:{type:'kv',id:'legacy-oauth-kv'},
    API_KEY:{type:'text',value:key},OAUTH_OWNER_SECRET:{type:'text',value:owner},
    OAUTH_ORIGIN:{type:'text',value:origin},OAUTH_REDIRECT_URIS:{type:'text',value:'https://chatgpt.com/connector_platform_oauth_redirect'}}
}}]});
const realFetch=globalThis.fetch;
try{
  const db=await mf.getD1Database('DB');
  for(const stmt of readFileSync(new URL('../schema.sql',import.meta.url),'utf8').split(';')){
    if(stmt.trim())await db.prepare(stmt).run();
  }
  process.env.OAUTH_OWNER_SECRET=owner;
  process.env.API_KEY=key;
  globalThis.fetch=(url,opts)=>{
    if(new URL(url).origin!==origin)throw new Error('Unexpected external request');
    return mf.dispatchFetch(url,{redirect:'manual',...opts});
  };
  await import('../oauth-test.mjs');
}finally{
  globalThis.fetch=realFetch;
  delete process.env.OAUTH_OWNER_SECRET;
  delete process.env.API_KEY;
  await mf.dispose();
}
