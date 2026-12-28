// Disposable workerd runtime smoke test, never deployed.
// Miniflare and esbuild are installed via the pinned Wrangler dependency.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';
import {Miniflare} from 'miniflare';

const bundle=await build({stdin:{contents:`
  import {compileSubject} from "./storage.mjs";
  import {assembleContext} from "./context.mjs";
  export default {async fetch(_request,env) {
    await compileSubject(env.DB,"test");
    return Response.json(await assembleContext(env.DB,"test","Cloudflare D1",{max_tokens:100}));
  }};`,resolveDir:new URL('.',import.meta.url).pathname,sourcefile:'context-test-worker.mjs'},
  write:false,bundle:true,format:'esm',platform:'browser',target:'es2022'});
const mf=new Miniflare({telemetry:{enabled:false},enableDevRegistry:false,workers:[{config:{
  name:'context-smoke',compatibilityDate:'2025-09-01',
  manifest:{mainModule:'index.mjs',modulesRoot:process.cwd(),modules:{'index.mjs':{type:'esm',contents:bundle.outputFiles[0].text}}},
  env:{DB:{type:'d1',id:'local-context-smoke'}}
}}]});
try {
  const db=await mf.getD1Database('DB');
  for(const file of ['../schema.sql','./storage.sql']){
    for(const stmt of readFileSync(new URL(file,import.meta.url),'utf8').split(';')){
      if(stmt.trim())await db.prepare(stmt).run();
    }
  }
  await db.prepare('INSERT INTO episodes(id,subject,source,type,body) VALUES(?,?,?,?,?)')
    .bind(crypto.randomUUID(),'test','user','message','I use Cloudflare D1.').run();
  const response=await mf.dispatchFetch('https://context-test.invalid/');
  assert.equal(response.status,200);
  const data=await response.json();
  assert.ok(data.assembled_context.includes('I use Cloudflare D1'));
  assert.ok(data.token_estimate<=100);
  assert.ok(data.provenance.fact_ids.length);
  console.log('PASS bundled Worker runtime + local D1 + tokenization',data.token_estimate);
}finally{await mf.dispose();}
