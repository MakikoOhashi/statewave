# Deploy from the authenticated VM

For current deployments use [OAUTH.md](OAUTH.md). The bearer-key MCP steps below only apply to the legacy local test profile.

Use Node 24 and run these commands in cloudflare-d1/. Check that the selected account is on Workers Free, has a workers.dev subdomain, and has no unrelated resources named memory-loop. Stop on any upgrade prompt or name conflict. The live config enables a public workers.dev endpoint. All routes reject requests until a secret is set.

    npm ci
    npm test
    npx wrangler whoami
    npx wrangler d1 create memory-loop
    npx wrangler vectorize create memory-loop --dimensions=384 --metric=cosine

Copy the returned D1 database_id into wrangler.live.jsonc in place of REPLACE_WITH_D1_UUID. For repeat deployments reuse the same resources. The local wrangler.jsonc deliberately omits remote bindings.

    export CFG=wrangler.live.jsonc
    npx wrangler d1 execute memory-loop --config "$CFG" --remote --file schema.sql
    npx wrangler deploy --config "$CFG" --dry-run
    npx wrangler deploy --config "$CFG"
    npx wrangler secret put API_KEY --config "$CFG"

At the prompt enter a fresh random secret from a password manager. Never reuse the local demo key. Use the printed URL without a trailing slash and enter the same secret when prompted below in Bash.

    read -rp 'Worker URL: ' URL
    read -rsp 'API key: ' KEY
    echo
    post() {
      curl --fail-with-body -sS -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' --data "$2" "$URL/v1/$1"
      echo
    }
    post episodes '{"subject_id":"vm-smoke","source":"chat","type":"message","payload":{"text":"I prefer green tea."}}'
    post memories/compile '{"subject_id":"vm-smoke"}'
    post context '{"subject_id":"vm-smoke","task":"What beverage do I like?"}'
    unset KEY

Expect an episode UUID, indexing submitted, then hybrid retrieval with that UUID in provenance. Repeat compile should add zero memories. A hybrid result can include D1 candidates while the vector mutation is pending. Confirm the UUID separately with Vectorize get-by-ids or the dashboard before treating indexing as verified. A retry or lexical-fallback result warrants checking AI and VECTOR bindings and quotas. Screenshots under evidence/ show the local test only.
