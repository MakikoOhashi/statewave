// Read-only, disposable handoff experiment. Only generated synthetic fixtures
// are stored in the dedicated D1. No production DB, writes, or agent secrets.
export default {
  async fetch(request, env) {
    const url=new URL(request.url);
    const match=/^\/(full|compact)$/.exec(url.pathname);
    if(request.method!=='GET'||url.search||!match)
      return new Response('Not found',{status:404,headers:{'Cache-Control':'no-store'}});
    const record=await env.FIXTURES.prepare('SELECT prompt FROM handoff_revision_fixtures WHERE arm=?').bind(match[1]).first();
    if(!record)return new Response('Not found',{status:404,headers:{'Cache-Control':'no-store'}});
    return new Response(record.prompt,{headers:{
      'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store',
      'X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'",
      'X-Robots-Tag':'noindex, nofollow'
    }});
  }
};
