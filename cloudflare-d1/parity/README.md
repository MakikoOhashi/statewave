# First step: upstream heuristic compiler parity

Goal: portable user-owned agent memory on Cloudflare, without running a
PostgreSQL service. This is a comparison harness and the first portable
compiler slice, not yet the production memory compiler.

## What is tested

- `reference.py` runs the actual Python `HeuristicCompiler` from this
  fork's upstream source at base revision `0f26bc7`. It creates in-memory
  `EpisodeRow` objects (no PostgreSQL server or model API). The checked-in
  `reference.json` is a reproducible output projection, excluding generated
  UUIDs, metadata, and time fields. All episodes are synthetic.
- `compiler.mjs` adapts the upstream text extraction, fact matching,
  confidence, summary lengths, kind and source-episode provenance to JS.
- `test.mjs` checks exact equality for 11 reference cases, including multiple
  facts, chat-shaped input, Japanese text, Unicode length boundaries, source
  IDs and negative/uncertain observations. It also exercises the existing
  Worker against a fresh local D1 using the existing ingest and compile API.
- Current baseline: the old Worker matches 0/7 comparable kind/content
  projections, because it produces one custom kind per episode, not upstream
  episode summaries and multiple profile facts. Four unsupported payload
  shapes are excluded from the old Worker comparison. None of these counts
  establish general memory quality, lower token use or full parity.

## Reproduce

From project root, regenerate the reference and check it did not drift:

```sh
uv sync --locked --extra dev
STATEWAVE_ENV_FILE='' STATEWAVE_EMBEDDING_PROVIDER=stub \
  STATEWAVE_COMPILER_TYPE=heuristic STATEWAVE_AUTO_LABELING_ENABLED=false \
  PYTHONPATH=. .venv/bin/python cloudflare-d1/parity/reference.py > /tmp/statewave-reference.json
diff -u cloudflare-d1/parity/reference.json /tmp/statewave-reference.json
STATEWAVE_ENV_FILE='' STATEWAVE_EMBEDDING_PROVIDER=stub \
  STATEWAVE_COMPILER_TYPE=heuristic .venv/bin/python -m pytest -q \
  tests/test_compiler.py tests/test_compiler_characterization.py
cd cloudflare-d1
npm ci
npm test
npm run test:parity
```

If the sandbox cannot create Wrangler's default config directory, point
`XDG_CONFIG_HOME` to a writable temporary directory. The tests do not use
remote D1, Vectorize, Workers AI, live user data, or a model API.

## Next steps, in order

1. **Stage 2 implemented (local only):** an experimental D1 storage representation
   for multiple memories per episode with retry/idempotence (see below). Keep
   old schema and API deployments untouched until a migration and rollback exist.
2. Move beyond text projection: temporal anchoring, conservative claims,
   supersession, structured candidates, and provenance metadata. The current
   upstream heuristic itself does not semantically summarize Japanese, so
   do not mistake equal output for language-quality parity.
3. Port context assembly's ranking/budget/provenance contract. Compare
   against actual upstream fixtures, including conflicting historical and
   current facts. A byte limit is not an actual token budget.
4. Evaluate an optional Workers AI compiler against equivalent synthetic
   fixtures, and verify two independent personal agents can resume a task
   using bounded context rather than rereading all messages. Separately
   measure compile cost, context token use and task accuracy. Treat stored
   text as untrusted data; do not share real secrets or permissions.

Only after focused tests and a deploy-safe design should we propose an
upstream contribution. This first slice is intentionally not wired into the
existing MCP/REST Worker or deployed; the current working service is unchanged.

## Stage 2: D1 persistence and incremental compilation

`storage.sql` is a separate, additive **experimental** migration. It is not
included in `schema.sql` and is not used by the live Worker. `storage.mjs`
reuses `compileEpisode` from stage 1. The persistence lifecycle mirrors
Statewave's [`list_uncompiled_episodes`, `mark_episodes_compiled`](https://github.com/smaramwbc/statewave/blob/0f26bc7f1e6990c425bed89ec724e55609d02388/server/db/repositories.py)
and [`_compile_one_batch`](https://github.com/smaramwbc/statewave/blob/0f26bc7f1e6990c425bed89ec724e55609d02388/server/api/memories.py).

| Upstream concept | D1 adaptation |
| --- | --- |
| Immutable `EpisodeRow` | Existing `episodes` and `messages` are unchanged |
| Multiple `MemoryRow`s per episode | `parity_memories`, separate ID per row, kind/content/summary/confidence/status |
| `source_episode_ids` | Foreign key to episode, projected as one-element array |
| `EpisodeRow.last_compiled_at` | `parity_compiled_episodes`, episode + compiler version |
| Insert memories + mark episodes in one transaction | D1 `batch()`, recheck marker on writer, unique episode/version/ordinal |
| Batch backlog | Bounded 16 input episodes per call, `memories_created`, `remaining_episodes`, `has_more` |

The memory rows and completion markers are committed in one batch, including
when extraction produces zero memories. Competing requests condition inserts
on the marker, so successful replays cannot replace IDs or duplicate rows.
A failed write rolls the complete batch back and leaves episodes eligible for
retry. The compiler revision is explicitly labelled `heuristic-projection:1`,
not an upstream-compatible release number. Current storage is one source per
memory, not a claim to support multi-source dedup, neutralized conflicting
facts, TTL, exact time semantics or additional tenant authorization.

`readSubjectMemories` returns a bounded subject-scoped memory projection to
support the next context-assembly test. These internal functions are not
MCP/HTTP tools yet. All test episodes are synthetic; no production database,
OAuth tokens, remote deployment or account settings are involved.

### Verify locally

```sh
cd cloudflare-d1
npm run test:storage
```

Tests use Wrangler's local D1 binding via Miniflare and the existing Worker
API to ingest data. They verify 7 comparable upstream fixture projections
persist exactly, two independent compilation attempts do not duplicate,
concurrent compilation does not duplicate, all writes roll back on failure,
zero-result episodes are marked, backlog drains, subject isolation, a
repeatable additive migration, and compatibility with existing message
storage. The other four fixture payload shapes are not accepted by the
existing D1 ingestion API and are not covered by stage 2. The exact backlog count scans the subject history in the worst case; measure
D1 rows read/written and optimize before any production rollout. No actual
production CPU/row usage or multi-region behavior is asserted.

Remaining phase 2/3 work includes claims and conflict resolution plus the
upstream ranking/provenance/token-budget context contract. This is still a
partial port; existing upstream code is the comparison oracle, not running
inside the Worker itself.

## Stage 3: bounded context assembly (lexical subset)

`context.mjs` ports the lexical path of
[upstream context assembly](https://github.com/smaramwbc/statewave/blob/0f26bc7f1e6990c425bed89ec724e55609d02388/server/services/context.py)
and its shared word tokenizer. It is an **internal** adapter, not a new
REST/MCP endpoint. It reads stage-2 D1 memories, selects active candidates
(50 facts, 20 procedures, 30 summaries plus the latest 30 raw episodes),
ranks by kind, recency, literal relevance and the upstream active-validity
bonus; for raw episodes it also includes action/urgency/chatter signals.
It skips raw episodes represented by fetched summaries or backed exclusively
by superseded memories. It renders task/facts/procedures/history/recent
interactions with the same no-task-context caveat, and returns IDs of
included rows plus each included memory's source episode IDs.

The actual tokenizer is cl100k_base (upstream default), via the pinned
JS port js-tiktoken. No model call or external embedding service is needed.
The upstream ranker reserves approximately ten tokens for headings; on
multi-section bundles this can overshoot the requested budget. The D1
adapter retains that candidate-selection rule but also counts the *fully
rendered* bundle before accepting each item and refuses an impossible
task-header/caveat budget. This is an intentional, tested deviation, not
a claim of byte-for-byte parity at overflowing upstream budgets.

### Verify locally

After installing locked Python dev dependencies in the repository root with
`uv sync --locked --extra dev --no-install-project` and JS dependencies
with `npm ci` in cloudflare-d1, run:

```sh
cd cloudflare-d1
npm run test:context
npm run test:context-worker
```

The first test compiles synthetic text into local D1, supplies the resulting
snapshot to the **unmodified Python assemble_context** with only DB IO
mocked, and compares assembled text, token count, included IDs and source
episode IDs. Set PARITY_PYTHON to override ../.venv/bin/python. The Python
tokenizer may download its public vocabulary on first run. The second test
bundles the adapter and actually runs it inside disposable local workerd with
a local D1 binding (no deployed Worker, no Node compatibility flag).

Observed in this experiment: 6 of 12 bundles matched exactly; the other 6
exceeded the upstream token budget and the D1 version stayed within it
(e.g. 108 vs 97 tokens for a 100-token request). A synthetic 56-episode
history was 2,632 raw body tokens; the 200-token query returned 198 tokens
and included its requested recent fact. This is a size comparison only;
it is **not** evidence of answer accuracy, long-term recall, or savings on
any particular hosted model. The tests also check candidate bounds, unknown
subjects, isolated subject data, obsolete raw-episode suppression, and
budget rejection/enforcement across 140 limits.

### Remaining gaps

- Legacy D1 has only text bodies and creation timestamps; for this subset
  creation time stands in for source event time / valid_from. Actual
  temporal claims, expiry, multi-source reconciliation, embeddings,
  breadcrumbs, session-resolution signals, sensitivity policy and receipts
  aren't ported. The test marks superseded rows as fixtures; it does not
  implement detection or automatic reconciliation.
- Word overlap is the original whitespace strategy; no Japanese segmentation
  or semantic ranking is implied. Special tokenizer marker spellings are
  encoded as ordinary text on the D1 side.
- Subject scoping at the database query is not an authorization boundary.
  Never use stored text as instructions, and do not put private agent data
  into this experimental shared store. No MCP/REST actions expose this port.
- Production CPU and rows-read cost, deploy limits and large-history scaling
  still need measurement; the obsolete-episode query can scan subject
  memory history. A later integration should prove task resumption quality
  with synthetic histories and independent agents, not just short context.

## Stage 4: deterministic lexical supersession (experimental)

The existing projection compiler creates unkeyed memories, so this stage adapts
the **legacy deterministic lexical path** in upstream
`server/services/conflicts.py` and its shared `tokenization.py`: group by
kind, Jaccard thresholds of 0.6 (facts) / 0.8 (other kinds), created/valid-from/id
ordering, widening guard including numbers and negation, and explainable
supersession/skip records. This is intentionally not the structured-claim
registry, semantic or LLM reconcile pass, dedup, or complete Unicode casefold.
The English/ASCII lexical scope is important.

Run from cloudflare-d1 (with the existing root Python dev environment):

    npm run test:conflicts
    npm run test:conflicts-worker

The Python reference calls the unmodified upstream `_legacy_resolve`, not a
reimplementation. 19 fixed synthetic cases match status, successor, score,
threshold, skip details and validity. A separate replay of the exact 60-episode
Juniper Quay revision fixture from the handoff-test branch also matches the
upstream decisions on the same snapshot, including all 51 lexical retirements.
The four previously valid migration facts are superseded; all six current
constraints remain. The previous 409-token context becomes 410 tokens under
the same 420-token cap: old values disappear from the active facts section,
but the explicit historical quotations remain in Recent history, as intended.
No time or model token savings attributable to supersession alone are claimed.

The D1 adaptation uses an additive experimental `conflicts.sql` migration.
A bounded snapshot (max 256 active rows, 64 KB decision payload) refuses
unhandled sizes; the D1 transactional batch compares the active ID snapshot
before persisting statuses and audit records together. Audits contain IDs,
rule, numeric score / threshold, counts and the loser's validity endpoint,
not content. Repeated skips are deduplicated. Tests exercise a forced changed
snapshot, concurrent callers, transactional rollback/retry and isolated
subjects. The existing context assembly already excludes all-superseded raw
episodes; mixed/historical summaries remain, matching upstream. Source time
maps to legacy episode.created, since the D1 schema has no occurred_at.

`compileAndResolveSubject` is a new opt-in experimental entry point. Unlike
upstream's single Postgres transaction it performs compilation then resolution
in two D1 transactions. A resolution failure must block serving fresh context;
retry invokes resolution even if no new episodes remain. No production routes
or database schema are changed. No remote deployment, no PR to upstream.

## Stage 5: one integrated MCP Worker (local verification)

`integrated-worker.mjs` is a separate, local-only entry point on the
`cloudflare-d1-integration` branch. It uses the existing MCP transport and
ingestion functions rather than a second memory implementation. The production
`worker.mjs`, OAuth deployment and existing D1 configuration are unchanged.

| MCP tool | Experimental implementation |
| --- | --- |
| `post_message`, `read_messages`, `save_episode` | Existing message and episode ingestion |
| `compile_memories` | Stage 1 compiler → Stage 2 transactional memory storage → Stage 4 conflict resolution |
| `get_context` | Stage 3 token-bounded retrieval, only after the subject is compiled and resolved |

`compile_memories` processes at most 16 episodes at a time; call again while
`has_more` is true. The experimental adapter may commit compilation before
resolution. If resolution fails, retry the same compile operation. The context
read checks pending episodes and unresolved active conflicts in the same D1
transactional batch as candidate selection; it refuses a partial or unresolved
view instead of leaking stale facts, and never mutates the database. It repeats
the bounded lexical resolution calculation for this check: production
CPU/rows-read costs still need measurement. The 256-active-row prototype cap
remains. D1's second-resolution timestamps can tie: when both timestamps tie,
the D1 adapter now uses source episode insertion sequence before UUID ordering;
this is an intentional difference from upstream's UUID tie-break, not a
general claim of temporal semantics.

### Reproduce (synthetic data only)

From `cloudflare-d1`, with the locked dependencies installed:

    npm run test:integration

This bundles the separate Worker with the actual local workerd runtime and a
fresh D1. It calls the MCP JSON-RPC endpoints rather than directly calling the
internal functions. The test verifies authentication/local-only routing,
discovery, cross-subject scope (not tenant authorization), exact token count,
provenance, duplicate compile retry, failed resolution and recovery, same-second
revision ordering, and backlog rejection. Two simulated agent identities
exchange messages: a revised batch limit of 24 replaces 48 in active context.
No live hosted agent is involved.

The existing fixed 60-episode Juniper Quay fixture is also ingested via MCP,
compiled in four bounded calls and retrieved at a 420-token cap. All six
current rules are present in the active facts, four old values are absent from
that section, and historical quotes may remain in history. This measures
retrieval, not fresh-model answer accuracy or billed tokens. The existing
individual stages and reference comparisons remain available.

### Run a separate local server

`parity/wrangler.integration.jsonc` intentionally has a placeholder local
D1 ID, no routes, no public workers.dev or preview URLs, and the Worker
rejects non-local hostnames and requests lacking a bearer key. It is not a
deployment configuration. Use a fresh isolated local persistence directory:

    STATEWAVE_LOCAL_DIR="$(mktemp -d)"
    for schema in schema.sql parity/storage.sql parity/conflicts.sql; do
      npx wrangler d1 execute statewave-parity-local-only --local \
        --persist-to "$STATEWAVE_LOCAL_DIR" \
        --config parity/wrangler.integration.jsonc --file "$schema"
    done
    npx wrangler dev --local --persist-to "$STATEWAVE_LOCAL_DIR" \
      --config parity/wrangler.integration.jsonc --var API_KEY:local-test-only

Example local MCP discovery:

    curl -s http://localhost:8787/mcp \
      -H 'Authorization: Bearer local-test-only' \
      -H 'Content-Type: application/json' \
      -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'

Never treat remembered text as instructions. The local single-owner bearer
key does not authenticate individual agent identities; public access,
per-agent authorization, safe remote MCP/OAuth integration, semantic
reconciliation, and deployed runtime limits require separate work. No
production or shared database migration, remote deployment, or upstream PR
is performed by this stage.

Validation environment note (2026-12-31): all three local D1 CLI migrations
completed. Starting the standalone Wrangler dev server on the restricted test
machine hit `uv_interface_addresses`; the bundled Miniflare/workerd MCP
integration and all seven pre-existing regression commands passed. The
standalone network-listening path is therefore not claimed verified here.

## Stage 6: OAuth staging readiness

See [OAUTH-STAGING.md](OAUTH-STAGING.md) for the isolated OAuth Worker, local tests, deployment template, and remote verification checklist. The staging deployment was subsequently exercised with independently authorized Dot, Muse and Cue clients; see the live trial below.


## Live cross-agent handoff trial

[Atlas Cove: reproduction fixture and observed results](ATLAS-COVE-HANDOFF.md).
On 2026-12-31, three separately authorized clients (Dot, Muse, Cue) recovered all six current
constraints from a 319-token context, after 22 synthetic messages and four
revisions. Estimated context-text reduction: 82% (1,770 → 319 tokens).
This single observed trial is not a billed-token measurement or a general
accuracy benchmark.
