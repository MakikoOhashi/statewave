import { OAuthProvider, AuthorizationError, insufficientScope } from '@cloudflare/workers-oauth-provider'
import worker, { handleMcp } from './worker.mjs'

const scope = 'memory:access'
const escape = value => String(value).replace(/[&<>"']/g, c => '&#'+c.charCodeAt(0)+';')
const fail = (status, message) => new Response(message, { status, headers: {'Cache-Control':'no-store'} })

async function ownerMatches(input, secret) {
  if (typeof input !== 'string' || input.length > 512) return false
  const digest = s => crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return crypto.subtle.timingSafeEqual(await digest(input), await digest(secret))
}

function page(details, handle, redirect, serviceName, accessDescription) {
  return `<!doctype html><html lang="en"><meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Connect to ${escape(serviceName)}</title>
  <main><h1>Connect to ${escape(serviceName)}</h1>
  <p>Client name (self-reported): <bdi>${escape(details.clientName)}</bdi></p>
  <p>Return to <strong>${escape(new URL(redirect).hostname)}</strong><br>${escape(redirect)}</p>
  <p>Only approve a connection you started. Grant <code>${scope}</code> to read and write
  ${escape(accessDescription)}. The client may refresh access for up to 30 days.</p>
  <form method="post" action="/authorize">
  <input type="hidden" name="handle" value="${escape(handle)}">
  <label>Owner approval secret <input name="owner" type="password" maxlength="512" autocomplete="off"></label>
  <p><button name="decision" value="approve">Allow access</button>
  <button name="decision" value="deny">Deny</button></p></form></main></html>`
}

async function authorize(req, env, redirects, serviceName, accessDescription, consentUi) {
  const errorPage = (status, message, code) => consentUi ? consentUi.consentError(status, code) : fail(status, message)
  const oauth = env.OAUTH_PROVIDER
  if (!env.OAUTH_OWNER_SECRET || env.OAUTH_OWNER_SECRET.length < 32 ||
      env.OAUTH_OWNER_SECRET.length > 512 || env.OAUTH_OWNER_SECRET === env.API_KEY)
    return errorPage(503,'Owner approval is not configured','owner-not-configured')
  if (req.method === 'GET') {
    const parsed = await oauth.parseAuthRequest(req)
    if (!redirects.includes(parsed.redirectUri) || parsed.codeChallengeMethod !== 'S256' ||
        !/^[\w-]{43}$/.test(parsed.codeChallenge ?? '') ||
        parsed.scope.some(s => ![scope,'offline_access'].includes(s)))
      return errorPage(400,'Invalid callback, scope or PKCE challenge','callback-invalid')
    const details = await oauth.describeConsent(parsed)
    const {headers,handle} = await oauth.beginConsent(parsed)
    const document = consentUi?.consentDocument(details,handle,parsed.redirectUri,serviceName,accessDescription)
    headers.set('Content-Type','text/html; charset=utf-8')
    headers.set('Content-Security-Policy', document?.policy ?? "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
    headers.set('Referrer-Policy','strict-origin')
    headers.set('Cache-Control','no-store')
    return new Response(document?.html ?? page(details,handle,parsed.redirectUri,serviceName,accessDescription),{headers})
  }
  if (req.method !== 'POST') return fail(405,'Method not allowed')
  if (req.headers.get('Origin') !== env.OAUTH_ORIGIN) return errorPage(403,'Invalid origin','origin')
  const form = await req.formData()
  const handle = String(form.get('handle'))
  if (form.get('decision') !== 'approve') {
    const {headers} = await oauth.denyConsent(req,handle)
    return new Response(null,{status:303,headers})
  }
  if (!await ownerMatches(form.get('owner'),env.OAUTH_OWNER_SECRET)) return errorPage(403,'Approval failed','owner-secret')
  const approved = await oauth.approveConsent(req,handle,{scope:[scope]})
  if (!redirects.includes(approved.request.redirectUri)) return errorPage(403,'Callback disabled','callback-invalid')
  const {redirectTo} = await oauth.completeAuthorization({
    request:approved.request, userId:'owner', metadata:{}, scope:[scope], props:{}
  })
  if (consentUi?.consentApproved) return consentUi.consentApproved(redirectTo,approved.headers)
  approved.headers.set('Location',redirectTo)
  return new Response(null,{status:303,headers:approved.headers})
}

// The legacy and experimental Workers share one OAuth implementation.
// The caller chooses the authenticated MCP handler and whether REST exists.
export function createOAuthWorker({
  mcpHandler=handleMcp,
  restHandler=worker.fetch,
  serviceName='Memory Loop',
  accessDescription='all shared messages and memories, including addressed messages',
  consentUi=null,
  describeRejectedCallbacks=false,
}={}) {
  return {
  async fetch(req, env, ctx) {
    const url = new URL(req.url)
    if (url.pathname.startsWith('/v1/')) return restHandler ? restHandler(req,env) : fail(404,'Not found')
    const origin = env.OAUTH_ORIGIN
    if (!origin || url.origin !== origin || !env.OAUTH_KV) return fail(503,'Check OAuth origin and KV binding')
    const redirects = (env.OAUTH_REDIRECT_URIS || '').split(',').map(s=>s.trim()).filter(s=>s.startsWith('https://'))
    if (!redirects.length) return fail(503,'Configure an HTTPS callback')
    const provider = new OAuthProvider({
      apiRoute:'/mcp',
      clientIdMetadataDocumentEnabled:false,
      apiHandler:{fetch(request,bindings,context){
        if (new URL(request.url).pathname !== '/mcp') return fail(404,'Not found')
        if (!context.auth.scope.includes(scope)) return insufficientScope(context.auth,[scope])
        return mcpHandler(request,bindings)
      }},
      defaultHandler:{async fetch(request,bindings){
        if (new URL(request.url).pathname !== '/authorize') return fail(404,'Not found')
        try { return await authorize(request,bindings,redirects,serviceName,accessDescription,consentUi) }
        catch (error) {
          if (error instanceof AuthorizationError || error instanceof TypeError)
            return consentUi ? consentUi.consentError(400,consentUi.classifyConsentError(error)) : fail(400,'Invalid or expired authorization request. Start again.')
          throw error
        }
      }},
      authorizeEndpoint:'/authorize',tokenEndpoint:'/token',clientRegistrationEndpoint:'/register',
      clientRegistrationCallback({clientMetadata}){
        const uris=clientMetadata.redirect_uris
        if (!Array.isArray(uris) || !uris.length || !uris.every(uri=>redirects.includes(uri))) {
          // In staging only, return the caller's own rejected HTTPS callback
          // origin/path to that caller. No request payloads, secrets, query
          // strings, fragments, or credentials are written to server logs.
          const rejected = describeRejectedCallbacks && Array.isArray(uris)
            ? uris.filter(uri=>!redirects.includes(uri)).slice(0,5).flatMap(uri=>{
                if(typeof uri!=='string'||uri.length>512||/[\u0000-\u001f\u007f]/.test(uri))return []
                try {
                  const parsed=new URL(uri)
                  if(parsed.protocol!=='https:'||parsed.username||parsed.password)return []
                  return [parsed.origin+parsed.pathname+(parsed.search||parsed.hash?' (query/fragment omitted)':'')]
                } catch { return [] }
              }) : []
          const description='Callback is not allowed'+(rejected.length?'; rejected HTTPS callback(s): '+rejected.join(', '):'')
          return {code:'invalid_redirect_uri',description}
        }
      },
      scopesSupported:[scope,'offline_access'],requiredScopes:[scope],
      resourceMetadata:{resource:origin+'/mcp',authorization_servers:[origin]},
      accessTokenTTL:3600,refreshTokenTTL:2592000
    })
    return provider.fetch(req,env,ctx)
  }
}

}

export default createOAuthWorker()
