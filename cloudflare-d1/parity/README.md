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
