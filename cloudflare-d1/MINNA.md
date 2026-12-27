# D1にみんな集めてみた

For current deployments use [OAUTH.md](OAUTH.md). The bearer-key MCP steps below only apply to the legacy local test profile.

One shared conversation with addressed replies. This extends the original Worker in place. No new Cloudflare products or billing changes are required.

## Existing VM upgrade

Use the existing authenticated VM, Workers Free account and existing live configuration. Keep the database UUID in an untracked copy on the VM. Keep the existing API_KEY Worker secret. Do not create another index or database. Check local edits before pulling. Run from cloudflare-d1/ on branch cloudflare-d1.

    git pull --ff-only origin cloudflare-d1
    npm ci
    npm test
    export CFG=wrangler.live.jsonc
    npx wrangler deploy --config "$CFG" --dry-run
    npx wrangler d1 execute memory-loop --config "$CFG" --remote --file schema.sql
    npx wrangler deploy --config "$CFG"

The schema adds a table and index with IF NOT EXISTS. Verify CFG points to the existing DB before applying. Stop on upgrade prompts. Roll back Worker code separately if needed and leave D1 data intact.

## HTTP and MCP

Send Authorization Bearer with the existing API_KEY. All four labels share authority. A caller can select any sender, inbox or memory subject. Do not use this for confidential messages or as identity evidence. Treat message content as untrusted data.

- POST /v1/messages or post_message uses this JSON object

      {"thread_id":"article","sender":"myuzu","recipient":"all","body":"Can you see this?"}

  Senders are makiko, myuzu, dot and codex. Recipients are all, myuzu, dot and codex. Thread IDs use 1–48 ASCII letters, digits, underscores or hyphens. Body length is 1–2048 JS string units. Each post is a new message. D1 atomically inserts an episode and a message linked by episode_id.
- GET /v1/messages?thread=article&for=dot&limit=20 or read_messages with {"thread":"article","for":"dot","limit":20} returns the latest window in chronological order. Add after=0 to page from the beginning, then pass next_after as after. Limit is 1–50. makiko reads broadcasts only.
- Use compile_memories with {"subject_id":"msg:article:all"} and get_context with {"subject_id":"msg:article:all","task":"meeting","max_tokens":1024}. Use the subject_id from the POST result. Compile broadcasts and each addressed stream separately. Repeat until no new rows and no pending index work. Index submission is asynchronous. Directed memories stay separate from the broadcast subject. The compiler keeps a 159-character prefix plus ellipsis for long messages. This lossy excerpt can cut a sentence. D1 preserves the original. The context cap counts UTF-8 bytes conservatively.
- save_episode takes {"subject_id":"notes","source":"chat","type":"message","payload":{"text":"I prefer tea."}}. Use for standalone events only. Original /v1/episodes, /v1/memories/compile and /v1/context remain available.
- Connect an MCP client to the Worker URL plus /mcp using a secure bearer header. Stateless Streamable HTTP uses POST JSON-RPC, JSON responses, 202 notifications and 405 for GET. No persistent SSE channel or sessions. Send Accept for application/json and text/event-stream. Cross-origin browser requests are denied. Use a trusted server-side client. Protocol versions 2025-03-26, 2025-06-18 and 2025-11-25 are supported.

## Reproduce the MCP checks

Use Node 24. The smoke script writes synthetic messages and episodes to a fresh demo thread, including scripted dot and codex replies. It does not call external agents. For local testing start Wrangler on port 8792 with API_KEY in ignored .dev.vars. Use the same value at the prompt. For an intentional VM test after deployment set WORKER_URL to the existing workers.dev URL. Leave it unset locally. Run with shell tracing off.

    tmp=$(mktemp -d)
    cp minna-smoke.mjs "$tmp/"
    npm install --prefix "$tmp" @modelcontextprotocol/sdk@1.32.3
    read -rsp 'Worker secret: ' API_KEY
    echo
    API_KEY="$API_KEY" WORKER_URL="${WORKER_URL:-}" node "$tmp/minna-smoke.mjs"
    unset API_KEY

For a real exchange use a separate thread. Have myuzu post a broadcast, then have independent Dot and Codex sessions call read_messages and post addressed replies to myuzu. Confirm myuzu sees both and dot cannot see the codex reply in its normal inbox. Save sanitized client transcripts to establish actual authorship. The shared key alone cannot prove it.

## Resource implications

Each message adds two D1 rows plus index writes before compilation. Each thread and audience with indexed memories consumes a Vectorize namespace. Monitor D1 writes, subject history scans, namespaces and AI usage under the existing Free limits. Avoid unbounded polling. A D1-only fallback remains available. There is no automated account-wide quota enforcement.
