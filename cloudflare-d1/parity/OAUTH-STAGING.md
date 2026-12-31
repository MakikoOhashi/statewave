# Stage 6: Cloudflare OAuth staging integration

The integrated parity Worker now has a **separate HTTPS OAuth entry point**.
It shares the existing authorization-code / PKCE S256 implementation and
authenticated MCP transport, but calls the experimental stages 1–4. It never
dispatches to the legacy compile/context implementation.

This is a deliberately isolated, single-owner synthetic-data trial. A client
approved by the owner can read/write all staging data; separate OAuth grants
do not authenticate the self-reported sender or isolate clients from one another.
No real personal/customer data, secrets, or operational permissions belong here.

## Local validation

From `cloudflare-d1`, with the locked dependencies installed:

    npm run test:oauth-integration
    npm run test:oauth-legacy-regression
    npm run test:integration
    npm test
    npm run test:storage
    npx wrangler deploy --dry-run --config parity/wrangler.oauth-stage.template.jsonc

Observed: all five scripts and dry run passed on 2026-12-31. The OAuth
integration test runs the actual bundled Worker in local workerd with
disposable KV and D1; two independently registered clients obtain distinct
OAuth grants and exchange and update a synthetic memory. It checks the
metadata and challenge, redirect allowlist, wrong secret, Origin, consent
denial, S256/verifier, authorization code replay, refresh, legacy REST
rejection, and missing staging-database marker. The old OAuth smoke test
also passes unmodified via a local workerd harness. Neither test accesses
a real OAuth callback or live Cloudflare resources.

Wrangler dry-run bundle: 1,371.31 KiB uncompressed / 564.15 KiB gzip, below
the [64 MiB bundle limit](https://developers.cloudflare.com/workers/platform/limits/#worker-size).
This does **not** establish remote Free-plan CPU, startup, D1 or KV consumption;
the Free plan has a 10 ms CPU budget. Measure real requests before scaling.
Do not upgrade plans automatically.

## Deploy to a NEW staging Worker only

This guide is intentionally not an automatic deployment. The checked-in
template has placeholder binding IDs and origin; no real resources, credentials,
or deployed Worker are included. Copy it into a locally ignored config:

    cp parity/wrangler.oauth-stage.template.jsonc parity/wrangler.oauth-stage.local.jsonc
    export CFG=parity/wrangler.oauth-stage.local.jsonc
    npx wrangler whoami

Confirm the account, and **do not** use the existing `memory-loop` Worker,
D1, KV, Vectorize or production secret. For the first setup, create a dedicated
D1 and OAuth KV namespace in the selected account (or explicitly confirm
existing resources are dedicated to this exact experiment):

    npx wrangler d1 create statewave-d1-oauth-stage --config "$CFG"
    npx wrangler kv namespace create statewave-d1-oauth-stage-auth --config "$CFG"

If prompted to auto-update configuration, decline and enter the returned IDs
in the stage config manually. Keep the exact Worker and DB name
`statewave-d1-oauth-stage`, enter the new D1 ID and KV ID and set
`vars.OAUTH_ORIGIN` to the actual HTTPS workers.dev origin with no trailing
slash. Enter the exact callback URI shown in the agent client (the template
contains the ChatGPT default). Add multiple approved HTTPS callback URLs only
after verifying them. Never use a wildcard. For a private trial with both ChatGPT
and Muse, set the comma-separated value to the exact redirect URI shown by each
client, for example `https://chatgpt.com/connector_platform_oauth_redirect,https://agent.meta.ai/api/hatch/oauth/callback`. Keep `preview_urls: false`.
For the initial private deployment set `workers_dev: false` until the owner
secret is installed; ensure the config has no custom routes.

Check the final configuration and dry-run first. Confirm the D1 name/ID match
the isolated new database before executing these **remote** migrations:

    npx wrangler deploy --dry-run --config "$CFG"
    for schema in schema.sql parity/storage.sql parity/conflicts.sql parity/stage.sql; do
      npx wrangler d1 execute statewave-d1-oauth-stage --remote --config "$CFG" --file "$schema" || { echo "Migration failed; stop."; exit 1; }
    done

All four migrations must succeed. Stop if one fails. The final marker is
required before any authorized MCP request can access memory data. Never add
it to the old D1. Install a fresh high-entropy owner secret using a password
manager, not in a file, Git, logs, chat, or the tool's command-line argument.
Do not reuse the old secret. With `workers_dev: false` and no routes, create
the staging Worker then enter the secret interactively:

    npx wrangler deploy --config "$CFG"
    npx wrangler secret put OAUTH_OWNER_SECRET --config "$CFG"

Only after secret installation succeeds, change `workers_dev` to `true`
in the local stage config and deploy again. No `API_KEY` is required or
accepted by this Worker, and the legacy `/v1/*` REST paths return 404.
Only the expected HTTPS origin is supported, and preview URLs remain disabled.

## Verify remotely before connecting

    BASE=https://statewave-d1-oauth-stage.YOUR_SUBDOMAIN.workers.dev
    curl -i "$BASE/mcp"
    curl -fsS "$BASE/.well-known/oauth-protected-resource/mcp"
    curl -fsS "$BASE/.well-known/oauth-authorization-server"

Expect a 401 challenge with resource metadata, exact resource and issuer,
and S256 support. Check that direct REST and invalid bearer requests fail.
Then create a *new*, separate custom MCP connection with URL `$BASE/mcp`
and OAuth, not the existing memory-loop app. Approve only the new staging
domain and verified return URI. The consent page identifies experimental
staging explicitly. If agent clients require different return URIs, verify
the URI and add it to this staging config only.

Use different OAuth grants for two clients and a fictional thread. Call
`post_message`, `read_messages`, `compile_memories` until `has_more=false`,
and `get_context`. Repeat with an updated decision, confirm provenance and
that the old decision is absent from active facts. Measure errors, Cloudflare
CPU and D1/KV reads/writes; do not treat historical quotations as active facts.
Do not connect or migrate existing user memories until energy/size and
authorization boundaries are separately addressed.

OAuth registration and consent endpoints are public by protocol, can consume KV
quota, and do not prove a client identity. Consider an abuse/rate limit before
wider exposure. This trial does not implement separate tenants, individual
sender authentication or semantic reconciliation. To revoke all trial grants,
disable the staging URL and replace its dedicated OAuth KV before re-enabling;
changing the owner secret alone does not revoke existing grants.

References: [Wrangler config](https://developers.cloudflare.com/workers/wrangler/configuration/),
[KV namespaces](https://developers.cloudflare.com/kv/concepts/kv-namespaces/),
[Workers limits](https://developers.cloudflare.com/workers/platform/limits/).

### Owner consent screen

The staging Worker uses a mobile-friendly consent page with immediate submit
feedback and browser-side duplicate-submit prevention. The authorization
request, secret, Origin, browser-binding cookie, PKCE, and callback allowlist
are still checked by the original OAuth provider. Diagnostic error labels
distinguish owner-secret mismatch, missing/mismatched browser binding,
expired/already-consumed transactions, and invalid requests without exposing
credentials, handles, cookies, or raw provider diagnostics. On an expired
transaction, check the app's connection status before starting a new one.
Legacy Worker presentation is unchanged. The local OAuth integration test
checks the nonce, first/second submit behavior, rejected missing cookie,
owner/Origin mismatch, consumed transaction, and successful grant.


### Third-client staging check (Cue, 2026-12-31)

Cue's dynamic registration initially returned invalid_redirect_uri. A live
staging log identified its actual HTTPS callback as
`https://manus.im/api/webhook/mcp/callback`. Add **only that exact URI** when
the owner has requested the Cue connection; do not broaden the allowlist.
The staging-only diagnostic returns the rejected caller-supplied HTTPS
origin/path, with query, fragment and credentials excluded. The legacy
Worker retains its generic rejection. Local integration tests now check
three independent simulated OAuth grants and matching compiled context.
Remote registration of the exact Cue callback returned 201, a different
path 400, and unauthenticated MCP 401. The owner subsequently reported that Cue completed OAuth, listed all five tools,
and successfully called read_messages and get_context. The Atlas Cove
synthetic handoff scored 6/6 with a 319-token estimate, matching Dot and Muse.
See [ATLAS-COVE-HANDOFF.md](ATLAS-COVE-HANDOFF.md).
