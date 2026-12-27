"""Generate the deliberately limited parity oracle using real Statewave code.

No PostgreSQL connection or model API is needed for this heuristic subset.
Generated uuid, temporal fields, and claims are not part of this projection.
"""
import json
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path

from server.db.tables import EpisodeRow
from server.services.compilers.heuristic import HeuristicCompiler

cases_path = Path(__file__).with_name("cases.json")
compiler = HeuristicCompiler()
results = []
for seq, case in enumerate(json.loads(cases_path.read_text(encoding="utf-8")), 1):
    payload = dict(case["payload"])
    if "repeat" in case:
        payload["text"] = payload["text"] * case["repeat"] + case.get("suffix", "")
    ep = EpisodeRow(
        id=uuid.UUID(int=seq),
        subject_id="parity-demo",
        source="synthetic-fixture",
        type="conversation",
        payload=payload,
        metadata_={},
        provenance={},
        created_at=datetime(2025, 1, 1, tzinfo=timezone.utc),
    )
    memories = compiler.compile([ep])
    results.append({
        "name": case["name"],
        "episode": {"id": str(ep.id), "subject_id": ep.subject_id, "payload": payload},
        "memories": [
            {"kind": m.kind, "content": m.content, "summary": m.summary,
             "confidence": m.confidence, "subject_id": m.subject_id,
             "source_episode_ids": [str(i) for i in m.source_episode_ids]}
            for m in memories
        ],
    })
sys.stdout.write(json.dumps(results, ensure_ascii=False, indent=2) + "\n")
