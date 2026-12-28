import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Miniflare} from 'miniflare';
const fixture=JSON.parse(readFileSync(new URL('./output.json',import.meta.url),'utf8'));
const source=readFileSync(new URL('./worker.mjs',import.meta.url),'utf8');
const mf=new Miniflare({telemetry:{enabled:false},enableDevRegistry:false,workers:[{config:{
  name:'handoff-local',compatibilityDate:'2025-09-01',
  manifest:{mainModule:'worker.mjs',modulesRoot:process.cwd(),modules:{'worker.mjs':{type:'esm',contents:source}}},
  env:{FIXTURES:{type:'d1',id:'local-handoff-fixtures'}}
}}]});
try {
  const db=await mf.getD1Database('FIXTURES');
  await db.prepare(readFileSync(new URL('./schema.sql',import.meta.url),'utf8')).run();
  for(const arm of ['full','compact']){
    const d=fixture[arm];
    await db.prepare('INSERT INTO handoff_revision_fixtures VALUES(?,?,?,?)').bind(arm,d.prompt,d.memory_tokens,d.prompt_tokens).run();
    const res=await mf.dispatchFetch('https://handoff-test.invalid/'+arm);
    assert.equal(res.status,200);
    assert.equal(await res.text(),d.prompt);
    assert.equal(res.headers.get('content-type'),'text/plain; charset=utf-8');
  }
  for(const [path,method] of [['/', 'GET'],['/rubric','GET'],['/full?query=anything','GET'],['/full','POST']]){
    assert.equal((await mf.dispatchFetch('https://handoff-test.invalid'+path,{method})).status,404);
  }
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM handoff_revision_fixtures').first()).n,2);
  console.log('PASS separate full/compact read-only fixture endpoints; rubric not served');
}finally{await mf.dispose();}
