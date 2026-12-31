// OAuth-only experimental staging Worker. No legacy REST or local API key.
// Single owner, isolated D1 and OAuth KV, synthetic data only.
import {createOAuthWorker} from '../oauth.mjs';
import {handleIntegratedMcp} from './integrated-worker.mjs';
import * as consentUi from './consent-ui.mjs';

const unavailable=message=>new Response(message,{status:503,headers:{'Cache-Control':'no-store'}});
const oauth=createOAuthWorker({
  restHandler:null,
  consentUi,
  describeRejectedCallbacks:true,
  serviceName:'Statewave D1 – experimental staging',
  accessDescription:'all synthetic staging messages and memories. Do not connect real personal or customer data',
  async mcpHandler(req,env){
    // Refuse to access data from an accidentally bound legacy D1 database.
    // This marker is installed only on the dedicated staging database.
    try{
      const marker=await env.DB.prepare("SELECT value FROM parity_stage_identity WHERE name='purpose'").first();
      if(marker?.value!=='statewave-oauth-staging-v1')return unavailable('Dedicated staging database not configured');
    }catch{return unavailable('Dedicated staging database not configured');}
    return handleIntegratedMcp(req,env);
  }
});

export default {
  async fetch(req,env,ctx){
    if(env.PARITY_MODE!=='oauth-staging'||new URL(req.url).protocol!=='https:'||!env.DB||!env.OAUTH_KV)
      return unavailable('Experimental HTTPS staging configuration required');
    return oauth.fetch(req,env,ctx);
  }
};
