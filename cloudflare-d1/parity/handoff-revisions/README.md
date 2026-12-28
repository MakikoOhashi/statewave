# Synthetic handoff with revised decisions

A second independent, fictional case. The fixture specifies 60 chronological
episodes: 6 original constraints, 4 revisions, 2 later historical quotations,
and 48 irrelevant housekeeping notes. The questions require the *currently
approved* decision; two original rules remain unchanged. The rubric is fixed in
fixture.mjs before retrieval. Do not perform the fictional migration.

From cloudflare-d1:

    node parity/handoff-revisions/generate.mjs
    node parity/handoff-revisions/test.mjs

This intentionally tests the existing Stage 2/3 compiler + context adapter,
without marking memories superseded or changing the budget. The assembled
context includes both old and new facts with dates. It is not evidence of
automatic supersession or semantic reconciliation. Upstream's deterministic
conflict handling and LLM reconcile pass (server/services/conflicts.py and
reconcile.py) are not ported by this experiment; the model must interpret dates
and historical context. A failure is informative, not a reason to change inputs
or the rubric after seeing the answers.

Observed cl100k_base memory tokens: full 2,577, compact 409 (84.1% lower).
Entire prompts: 2,710 vs 542 (80.0% lower). All six current answers are present;
old values remain too. Pending fresh isolated agent answer evaluation.
These estimates are not actual billed model or tool-call usage.

The read-only Worker uses a separate handoff_revision_fixtures table. It serves
only synthetic prompt snapshots; no answer key, no editing endpoint, no real
user/customer records. The original experiment remains unchanged.
