# Synthetic handoff comparison (separate experiment)

50 fictional episodes. Six explicit constraints and 44 irrelevant but
realistic housekeeping notes. The case and six-item grading rubric are
declared in fixture.mjs before context retrieval. Neither arm contains actual
customer or user information. Do not execute the fictional task.

Run locally:

    node parity/handoff/generate.mjs
    node parity/handoff/test.mjs

The generator uses the existing stage-2 compiler and stage-3 context adapter
with disposable local D1, not a new summarization implementation.
It produces output.json (including trace IDs and rubric) locally.
The two pinned text files contain the same task; A includes full history,
B includes the 420-token bounded context. They can be given to two fresh
chats using the same model and settings, one arm each. Ask the agent to
answer only from the given text, report unknown for missing details, and
take no action. Grade each of the six criteria separately; question 4 needs
both checks. Record accuracy and omissions rather than assuming compression
preserves decision quality. Repeat with fresh chats for variance.

Observed input sizes (cl100k_base, not provider billing):
- Raw memory: 2,220 tokens; compact memory: 400 tokens (82% less).
- Whole test prompt: 2,332 vs 512 (78% less).
- All six constraints are present in the bounded text. Agent answer quality
  has not yet been measured.

The optional handoff Worker exposes read-only /full and /compact from a
dedicated D1 table of these generated prompt snapshots. This isolates the
agent-answer experiment from the context-generation runtime experiment.
No production D1 binding, no writes exposed, no rubric served; route test
ran in local workerd. No live deployment is included in this branch.
Public staging endpoints contain only synthetic text; do not reuse with
real private information.

## Initial agent-answer observation (2026-12-28)

The user supplied two responses from Muse following separate full and compact
runs. Both matched all six rubric items, with no incorrect extras. This is
one synthetic example, not a guarantee; the model settings and actual provider
token consumption were not independently measured. In addition, the two
Cloudflare Worker endpoints were verified byte-identical to these fixtures.
