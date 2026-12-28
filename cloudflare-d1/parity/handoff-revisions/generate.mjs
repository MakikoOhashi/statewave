// Generate a reproducible, read-only comparison from actual stage-2/3 code.
import {getPlatformProxy} from 'wrangler';
import {readFileSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {compileSubject} from '../storage.mjs';
import {assembleContext,countTokens} from '../context.mjs';
import {task,rubric,episodes,query} from './fixture.mjs';
const {env,dispose}=await getPlatformProxy({persist:false});
const DB=env.DB;
try{
  for(const file of ['../../schema.sql','../storage.sql']){
    for(const stmt of readFileSync(new URL(file,import.meta.url),'utf8').split(';')){
      if(stmt.trim())await DB.prepare(stmt).run();
    }
  }
  for(const [i,body] of episodes.entries()){
    const id='00000000-0000-4000-8000-'+String(i+1).padStart(12,'0');
    const stamp=new Date(Date.UTC(2025,0,1+i,0,0)).toISOString().replace('T',' ').slice(0,19);
    await DB.prepare('INSERT INTO episodes(id,subject,source,type,body,created) VALUES(?,?,?,?,?,?)')
      .bind(id,'juniper-quay','user','message',body,stamp).run();
  }
  let result;
  do{result=await compileSubject(DB,'juniper-quay');}while(result.has_more);
  // Fixed synthetic source times for reproducible recency.
  await DB.prepare('UPDATE parity_memories SET created_at=(SELECT created FROM episodes WHERE id=episode_id)').run();
  const raw=episodes.map((x,i)=>`[${i+1}] ${x}`).join('\n');
  const context=await assembleContext(DB,'juniper-quay',query,{max_tokens:420});
  const fullPrompt=task+'\n\n## Memory\n'+raw;
  const compactPrompt=task+'\n\n## Memory\n'+context.assembled_context;
  const records={full:{prompt:fullPrompt,memory_tokens:countTokens(raw),prompt_tokens:countTokens(fullPrompt)},
    compact:{prompt:compactPrompt,memory_tokens:context.token_estimate,prompt_tokens:countTokens(compactPrompt)}};
  assert.ok(context.token_estimate<=420);
  const resultData={...records,provenance:context.provenance,source_episode_ids:context.source_episode_ids,rubric};
  writeFileSync(new URL('./output.json',import.meta.url),JSON.stringify(resultData,null,2)+'\n');
  console.log(JSON.stringify({episodes:episodes.length,full_tokens:records.full.memory_tokens,compact_tokens:records.compact.memory_tokens,
    full_prompt:records.full.prompt_tokens,compact_prompt:records.compact.prompt_tokens,context:context.assembled_context},null,2));
}finally{await dispose();}
