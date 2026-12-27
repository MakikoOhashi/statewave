# Memory loop for Cloudflare Workers Free

**OAuth deployment** — Use [OAUTH.md](OAUTH.md) for ChatGPT. The legacy VM and MINNA instructions describe the earlier static-key release. The production MCP entry point is now oauth.mjs.
See [VM deployment and save/search checks](VM.md) for the public, bearer-protected variant. Based on the [Statewave fork](https://github.com/MakikoOhashi/statewave). Copyright Statewave contributors, Apache-2.0. See NOTICE.md and LICENSE.

Local prototype, single trusted application. No remote resources created. The referenced handoff was unavailable in the workspace, so scope follows the chat request.

## What carries over from Statewave

I inspected [Statewave OSS at 0f26bc7](https://github.com/smaramwbc/statewave/tree/0f26bc7f1e6990c425bed89ec724e55609d02388), including the README API table, server/services/compiler.py and server/services/context.py. Upstream separates immutable evidence from reusable typed memories. Its context service ranks material using signals including lexical overlap and recency, then renders a bounded bundle. PostgreSQL and pgvector support storage and similarity. The three POST routes below preserve the workflow. This is an independent subset without SDK compatibility, LLM extraction, supersession, multi-tenant authorization or historical snapshots.

| Route | Worker behavior |
| --- | --- |
| /v1/episodes | Append subject_id, source, type and payload.text to D1. Return a UUID. Each submission is a new event. |
| /v1/memories/compile | Insert up to 16 unseen episodes per subject in one SQL statement. One primary key per episode prevents duplicate compilation. Classify “I prefer …” as preference, “Decision: …” as decision, otherwise note. |
| /v1/context | Rank latest 64 compiled memories plus up to eight vector matches by distinct word overlap plus cosine score, newest first on ties. Recheck IDs against D1 and subject. Return ordered provenance alongside assembled_context. |

Use subject_id on every call. Compile until compiled is zero and indexing is idle or disabled. Retry later with backoff on retry. The pending flag survives embedding or upsert errors. A repeated upsert uses the same ID. Submitted means accepted, with eventual visibility. A lost asynchronous mutation requires marking the affected row indexed=0 and recompiling. No background worker is required.

Optional task and max_tokens control context. The latter conservatively caps rendered UTF-8 bytes (default 512), excluding JSON and provenance. Oversized lines are skipped. Lexical output is stable for unchanged data. Approximate vector results can vary. Treat context as untrusted content. The bearer secret grants access to all subjects, so keep this behind a trusted backend.

## Reproduce locally

Node 24, npm, Python Playwright and /usr/bin/chromium were used. From this directory run

    npm ci
    printf 'API_KEY=local-test\n' > .dev.vars
    npm test
    npx wrangler d1 execute memory-loop --local --file schema.sql
    npx wrangler dev --local --port 8791

In another terminal run `python smoke.py`. This creates a unique demo subject and captures Chromium screenshots of formatted responses from the local Worker. See evidence/local.log and evidence/1.png through 3.png. The HTTP test checks authentication, precompile invisibility, idempotence, repeatability, provenance, budget and isolation. npm test uses a fresh local D1 with simulated AI and Vectorize bindings for retry, semantic ranking, foreign IDs and fallback. No live inference or remote latency was tested.

## Free-tier design and activation

Keep local configuration unchanged for offline use. For a separate private deployment on an existing Free account, replace the placeholder D1 ID with a dedicated database ID, apply schema.sql there, set a fresh API_KEY Worker secret, and add these top-level bindings after creating a 384-dimensional cosine Vectorize v2 index named memory-loop.

    "ai": {"binding":"AI"},
    "vectorize": [{"binding":"VECTOR","index_name":"memory-loop"}]

Keep workers.dev and preview URLs disabled. Test with synthetic data over a private binding before enabling any ingress. With both bindings active, the Worker sends compiled content and task text to Workers AI BGE small English v1.5. Only vectors, IDs and subject namespaces go to Vectorize. Use opaque subject IDs. Evaluate another model and rebuild the index before switching languages or dimensions.

* [Vectorize pricing](https://developers.cloudflare.com/vectorize/platform/pricing/) allows 5 million stored dimensions and 30 million queried dimensions/month. At 384 dimensions, 13,020 vectors fit before other account use. With 10,000 stored and 50,000 queries, the published formula gives 23.04 million queried dimensions. [Limits](https://developers.cloudflare.com/vectorize/platform/limits/) cap Free at 1,000 namespaces per index. Use one per subject, at most 64 bytes.
* [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/) includes 5 million rows read and 100,000 written daily, 5 GB total. Index maintenance adds writes. Compilation can scan subject history, so measure rows_read and rows_written and add a per-subject cursor before scaling.
* [Workers AI](https://developers.cloudflare.com/workers-ai/platform/pricing/) includes 10,000 neurons/day. At 1,841 neurons per million input tokens, one million tokens/day consumes about 18% of that allowance. [Workers Free](https://developers.cloudflare.com/workers/platform/limits/) has 100,000 requests/day and 10 ms CPU per invocation. Local success does not establish production CPU compliance.

For a pilot target 500 subjects, 10,000 memories and 1,500 queries/day. Monitor account-wide usage. Disable both optional bindings near AI or vector limits to keep lexical reads available. D1 exhaustion stops the loop. These are planning targets without automated quota enforcement.

## Shared conversation extension

See [MINNA.md](MINNA.md) for the existing VM upgrade, message API, MCP protocol, security limits and test steps.
