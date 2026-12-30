// Experimental single-owner, local-only entry point. Do not deploy with real data.
// Reuse the existing MCP transport, episode/message ingestion, and stages 1–4.
import legacy from '../worker.mjs';
import {mcp} from '../mcp.mjs';
import {compileAndResolveSubject} from './conflicts.mjs';
import {assembleContext,ContextNotReadyError} from './context.mjs';

const error=(message,status)=>Response.json({error:message},{status});
const validSubject=s=>typeof s==='string'&&s.trim()&&new TextEncoder().encode(s).length<=64;

export default {
  async fetch(req,env){
    const url=new URL(req.url);
    if(env.PARITY_MODE!=='local-test'||!['localhost','127.0.0.1'].includes(url.hostname))
      return error('Experimental local-only Worker',403);
    if(!env.API_KEY||req.headers.get('Authorization')!=='Bearer '+env.API_KEY)
      return error('Unauthorized',401);
    if(url.pathname!=='/mcp')return error('Not found',404);
    return mcp(req,async(route,args)=>{
      // Transport schemas validate types and fields. Enforce the smaller
      // storage subject byte limit before any read or write.
      if(route!=='/v1/messages'&&route!=='/v1/messages/read'&&!validSubject(args.subject_id))
        return error('Invalid subject_id',400);
      if(route==='/v1/episodes'&&!args.payload.text.trim())
        return error('Empty episode',400);
      if(route==='/v1/memories/compile'){
        try{
          const result=await compileAndResolveSubject(env.DB,args.subject_id);
          return Response.json(result);
        }catch(e){
          // Compilation may already have committed. Context remains blocked
          // while unresolved, and another compile call retries resolution.
          return error(e instanceof RangeError?'Prototype conflict limit exceeded':'Compilation or resolution failed; retry',409);
        }
      }
      if(route==='/v1/context'){
        try{
          return Response.json(await assembleContext(env.DB,args.subject_id,args.task??'',{
            max_tokens:args.max_tokens??512,requireResolved:true,
          }));
        }catch(e){
          if(e instanceof ContextNotReadyError)return error(e.message,409);
          if(e instanceof RangeError||e instanceof TypeError)return error('Invalid or insufficient context budget',422);
          throw e;
        }
      }
      // Only these three routes use the existing ingestion/reading implementation;
      // its legacy compile and context routes are never reachable from here.
      if(['/v1/episodes','/v1/messages','/v1/messages/read'].includes(route)){
        // POST /v1/messages/read is intentionally not exposed by legacy REST;
        // use its GET endpoint with the MCP arguments.
        const read=route==='/v1/messages/read';
        const path=read?'/v1/messages?'+new URLSearchParams(args):route;
        return legacy.fetch(new Request(url.origin+path,{
          method:read?'GET':'POST',
          headers:{Authorization:'Bearer '+env.API_KEY,'Content-Type':'application/json'},
          ...(read?{}:{body:JSON.stringify(args)})
        }),env);
      }
      return error('Not found',404);
    });
  }
};
