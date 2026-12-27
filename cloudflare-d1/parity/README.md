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

1. Add an experimental D1 storage representation for multiple memories per
   episode, with stable per-episode identities for retry/idempotence. Keep old
   schema and API deployments untouched until a migration and rollback exist.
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
