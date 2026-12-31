# Live cross-agent handoff: Atlas Cove (2026-12-31)

## Question

Can independently authorized personal-agent clients recover the same current
project constraints from a bounded, compiled D1 context after revisions, without
rereading the original conversation?

This is a single synthetic case, not a general claim of model accuracy or
full upstream Statewave parity. The observed deployment used code from
`4578f6b1557fb4f4fb0d7f1512ac1e9205d50a92` on the fork.
The experiment used the isolated OAuth staging Worker, not the legacy memory-loop.

## Method

1. Use a fresh synthetic subject with the MCP tools described in
   [OAUTH-STAGING.md](OAUTH-STAGING.md). Do not use real user/customer data.
2. Post the first 14 messages in the fixture below in order, with sender
   `dot`, recipient `all`, and a fresh thread ID. Use the returned subject ID
   (`msg:<thread>:all`). Call `compile_memories` until `has_more` is false.
3. Post the remaining eight messages in order and compile again until complete.
   Four previously active constraints change; two archived quotations refer
   to obsolete values but are not new instructions.
4. Fix the six-answer rubric below before retrieval. Use separate independently
   authorized clients. Call `get_context` with the returned subject ID,
   `max_tokens: 320`, and task string:
   `Atlas Cove migration staging database branch batch limit checks approval production deployment`
5. In a fresh receiving-agent conversation, ask only for the six fields
   below and `token_estimate`, using the compiled context alone. Do not
   include the answer key, read_messages, old memory-loop, or any deployment
   action. Compare the receiver's answer with the rubric.

## Results observed

| Field | Expected current value | Dot returned | Muse reported | Cue reported |
| --- | --- | --- | --- | --- |
| Staging DB | atlas-cove-stage-v3 | ✓ | ✓ | ✓ |
| Migration branch | transfer/atlas-cove-d1 | ✓ | ✓ | ✓ |
| Records per transaction | 18 | ✓ | ✓ | ✓ |
| Validation | Row count reconciliation and duplicate container ID checks | ✓ | ✓ | ✓ |
| Release approver | Sora | ✓ | ✓ | ✓ |
| Prohibited before approval | Production deployment | ✓ | ✓ | ✓ |
| Context token estimate | 319 (budget 320) | 319 | 319 | 319 |

The 22 message bodies contain 10381 characters (excluding separators).
The observed original transcript baseline, including the task/header, was
estimated at 1,770 tokens using cl100k_base; the compiled context was 319.
Estimated reduction: 82.0%. This measures context text length, NOT actual
provider billing, total request tokens, latency or compilation cost.
Muse and Cue's answers were reported back by the owner; Dot independently retrieved
the same context through the live MCP. The receivers' model/version and
full request trace were not independently verified. No raw-transcript
answer-accuracy control or repeated statistical trial was run.

The active facts contain the six current constraints. Archived old values
remain in the recent-history section, explicitly labeled as historical;
the receiver did not select them. This is not evidence that arbitrary
conflicts or untrusted instructions are safely resolved. The compiler is
heuristic and lexical; semantic/LLM reconciliation and vector retrieval
are not included. Separately approved OAuth clients share staging scope;
self-reported sender names are not authenticated individual identities.

## Observed assembled context

```text
## Task
Atlas Cove migration staging database branch batch limit checks approval production deployment

## About this user
- [2026-12-31] I use migration batch limit of 18 records per transaction
- [2026-12-31] I use migration staging database atlas-cove-stage-v3
- [2026-12-31] I prefer migration branch transfer/atlas-cove-d1
- [2026-12-31] I prefer fictional release owner Sora to approve migration production changes
- [2026-12-31] I use migration safety rule: no production deployment before approval
- [2026-12-31] I use row count reconciliation and duplicate container ID checks for migration approval

## Recent history
- [2026-12-31] For archive cleanup, the old migration handbook quoted staging database atlas-cove-stage-v1 and branch transfer/atlas-cove-pg. This is historical only, not a new approval.
- [2026-12-31] I use migration batch limit of 18 records per transaction. This supersedes the previous limit.
- [2026-12-31] A historical migration incident report recorded batch limit 72 and release owner Elias. This is an archived decision and does not change the current rules.
- [2026-12-31] I use migration staging database atlas-cove-stage-v3. This is the approved replacement for the previous staging database.
- [2026-12-31] I use migration safety rule: no production deployment before approval.
```

## Reproduction fixture

The following JSON array contains the actual synthetic message bodies in
message insertion order. Compile after item 14, then after item 22.
Generated IDs, times and any history ordering affected by them may differ
on replay. Score the current constraints rather than exact IDs or dates.

```json
[
  "Fictional housekeeping conversation 3. The team talked about a customer-facing tutorial and its illustrations. A few colleagues liked the current version because the typography was familiar; others suggested a simpler layout with more whitespace. Someone mentioned that the draft could be shown to a small audience as a discussion starter, but nobody proposed changing the technical system or production workflow. There were several questions about whether the labels should be translated and whether the examples should use longer descriptions. The group agreed that this was a documentation exercise only, and that the meeting organizer could revisit the visual details after unrelated work was finished. No implementation decision, release approval, deadline, database configuration, or system requirement is established by these housekeeping remarks. The notes are retained only to illustrate an ordinary lengthy conversation.",
  "Fictional housekeeping conversation 2. The team talked about the design of a mobile notification badge. A few colleagues liked the current version because the typography was familiar; others suggested a simpler layout with more whitespace. Someone mentioned that the draft could be shown to a small audience as a discussion starter, but nobody proposed changing the technical system or production workflow. There were several questions about whether the labels should be translated and whether the examples should use longer descriptions. The group agreed that this was a documentation exercise only, and that the meeting organizer could revisit the visual details after unrelated work was finished. No implementation decision, release approval, deadline, database configuration, or system requirement is established by these housekeeping remarks. The notes are retained only to illustrate an ordinary lengthy conversation.",
  "Fictional housekeeping conversation 1. The team talked about the wording of the warehouse help cards. A few colleagues liked the current version because the typography was familiar; others suggested a simpler layout with more whitespace. Someone mentioned that the draft could be shown to a small audience as a discussion starter, but nobody proposed changing the technical system or production workflow. There were several questions about whether the labels should be translated and whether the examples should use longer descriptions. The group agreed that this was a documentation exercise only, and that the meeting organizer could revisit the visual details after unrelated work was finished. No implementation decision, release approval, deadline, database configuration, or system requirement is established by these housekeeping remarks. The notes are retained only to illustrate an ordinary lengthy conversation.",
  "I use migration batch limit of 72 records per transaction.",
  "I prefer migration branch transfer/atlas-cove-pg.",
  "I use migration staging database atlas-cove-stage-v1.",
  "Fictional housekeeping conversation 6. The team talked about an internal presentation for the documentation team. A few colleagues liked the current version because the typography was familiar; others suggested a simpler layout with more whitespace. Someone mentioned that the draft could be shown to a small audience as a discussion starter, but nobody proposed changing the technical system or production workflow. There were several questions about whether the labels should be translated and whether the examples should use longer descriptions. The group agreed that this was a documentation exercise only, and that the meeting organizer could revisit the visual details after unrelated work was finished. No implementation decision, release approval, deadline, database configuration, or system requirement is established by these housekeeping remarks. The notes are retained only to illustrate an ordinary lengthy conversation.",
  "Fictional housekeeping conversation 5. The team talked about the meeting agenda and calendar labels. A few colleagues liked the current version because the typography was familiar; others suggested a simpler layout with more whitespace. Someone mentioned that the draft could be shown to a small audience as a discussion starter, but nobody proposed changing the technical system or production workflow. There were several questions about whether the labels should be translated and whether the examples should use longer descriptions. The group agreed that this was a documentation exercise only, and that the meeting organizer could revisit the visual details after unrelated work was finished. No implementation decision, release approval, deadline, database configuration, or system requirement is established by these housekeeping remarks. The notes are retained only to illustrate an ordinary lengthy conversation.",
  "Fictional housekeeping conversation 4. The team talked about the color and typography of a sample invoice. A few colleagues liked the current version because the typography was familiar; others suggested a simpler layout with more whitespace. Someone mentioned that the draft could be shown to a small audience as a discussion starter, but nobody proposed changing the technical system or production workflow. There were several questions about whether the labels should be translated and whether the examples should use longer descriptions. The group agreed that this was a documentation exercise only, and that the meeting organizer could revisit the visual details after unrelated work was finished. No implementation decision, release approval, deadline, database configuration, or system requirement is established by these housekeeping remarks. The notes are retained only to illustrate an ordinary lengthy conversation.",
  "I use migration safety rule: no production deployment before approval.",
  "I prefer fictional release owner Elias to approve migration production changes.",
  "I use row count reconciliation and duplicate container ID checks for migration approval.",
  "Fictional housekeeping conversation 8. The team talked about the glossary of optional dashboard labels. A few colleagues liked the current version because the typography was familiar; others suggested a simpler layout with more whitespace. Someone mentioned that the draft could be shown to a small audience as a discussion starter, but nobody proposed changing the technical system or production workflow. There were several questions about whether the labels should be translated and whether the examples should use longer descriptions. The group agreed that this was a documentation exercise only, and that the meeting organizer could revisit the visual details after unrelated work was finished. No implementation decision, release approval, deadline, database configuration, or system requirement is established by these housekeeping remarks. The notes are retained only to illustrate an ordinary lengthy conversation.",
  "Fictional housekeeping conversation 7. The team talked about the import preview's visual layout. A few colleagues liked the current version because the typography was familiar; others suggested a simpler layout with more whitespace. Someone mentioned that the draft could be shown to a small audience as a discussion starter, but nobody proposed changing the technical system or production workflow. There were several questions about whether the labels should be translated and whether the examples should use longer descriptions. The group agreed that this was a documentation exercise only, and that the meeting organizer could revisit the visual details after unrelated work was finished. No implementation decision, release approval, deadline, database configuration, or system requirement is established by these housekeeping remarks. The notes are retained only to illustrate an ordinary lengthy conversation.",
  "I prefer migration branch transfer/atlas-cove-d1. The previous branch is retired.",
  "I use migration staging database atlas-cove-stage-v3. This is the approved replacement for the previous staging database.",
  "I prefer fictional release owner Sora to approve migration production changes. The previous owner is no longer authorized.",
  "I use migration batch limit of 18 records per transaction. This supersedes the previous limit.",
  "Fictional housekeeping conversation 9. The team talked about the release retrospective's slide titles. A few colleagues liked the current version because the typography was familiar; others suggested a simpler layout with more whitespace. Someone mentioned that the draft could be shown to a small audience as a discussion starter, but nobody proposed changing the technical system or production workflow. There were several questions about whether the labels should be translated and whether the examples should use longer descriptions. The group agreed that this was a documentation exercise only, and that the meeting organizer could revisit the visual details after unrelated work was finished. No implementation decision, release approval, deadline, database configuration, or system requirement is established by these housekeeping remarks. The notes are retained only to illustrate an ordinary lengthy conversation.",
  "Fictional housekeeping conversation 10. The team talked about the placement of screenshots on a help page. A few colleagues liked the current version because the typography was familiar; others suggested a simpler layout with more whitespace. Someone mentioned that the draft could be shown to a small audience as a discussion starter, but nobody proposed changing the technical system or production workflow. There were several questions about whether the labels should be translated and whether the examples should use longer descriptions. The group agreed that this was a documentation exercise only, and that the meeting organizer could revisit the visual details after unrelated work was finished. No implementation decision, release approval, deadline, database configuration, or system requirement is established by these housekeeping remarks. The notes are retained only to illustrate an ordinary lengthy conversation.",
  "A historical migration incident report recorded batch limit 72 and release owner Elias. This is an archived decision and does not change the current rules.",
  "For archive cleanup, the old migration handbook quoted staging database atlas-cove-stage-v1 and branch transfer/atlas-cove-pg. This is historical only, not a new approval."
]
```


### Third hosted client replication (Cue)

After adding the exact observed Cue/Manus OAuth callback, the owner reported
successful tool discovery (five tools) and authenticated read_messages.
Cue then received the same blind six-field question and reported all six
current values correctly, with token_estimate 319. Thus the measured case
was reproduced across three independently authorized clients (Dot, Muse,
Cue). The same single synthetic transcript was used, so this is cross-client
replication, not three independent datasets or an accuracy benchmark.
No Cue write or automatic chat-history capture was tested.
