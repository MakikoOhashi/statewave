"""Run unmodified upstream assemble_context against a synthetic D1 snapshot.

Only repository IO is substituted: upstream ranking, rendering, tokenizer and
response building run normally. No Postgres, real agent data, or model API.
"""
import asyncio
import json
import sys
import uuid
from contextlib import redirect_stdout
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from server.services import context

def dt(value):
    return datetime.fromisoformat(value).replace(tzinfo=timezone.utc)

def memory(row):
    stamp = dt(row["created_at"])
    return SimpleNamespace(
        id=uuid.UUID(row["id"]), subject_id=row["subject_id"], kind=row["kind"],
        content=row["content"], summary=row["summary"], confidence=row["confidence"],
        valid_from=dt(row["valid_from"]), valid_to=None,
        source_episode_ids=[uuid.UUID(row["episode_id"])], metadata_={},
        status=row["status"], created_at=stamp, updated_at=stamp,
    )

def episode(row):
    stamp = dt(row["created"])
    return SimpleNamespace(
        id=uuid.UUID(row["id"]), subject_id=row["subject"], source=row["source"],
        type=row["type"], payload={"text":row["body"]}, metadata_={},
        provenance={}, occurred_at=stamp, created_at=stamp, session_id=None,
    )

async def main(data):
    memories = [memory(row) for row in data["memories"]]
    episodes = [episode(row) for row in data["episodes"]]

    async def search(_, subject_id, *, kind, limit, **kwargs):
        return sorted((m for m in memories if m.subject_id == subject_id
                       and m.kind == kind and m.status == "active"),
                      key=lambda m: (m.created_at, m.id), reverse=True)[:limit]

    async def recent(_, subject_id, *, limit, newest_first, **kwargs):
        assert newest_first
        return sorted((e for e in episodes if e.subject_id == subject_id),
                      key=lambda e: (e.created_at, e.id))[-limit:]

    async def obsolete(_, subject_id, **kwargs):
        backing = {}
        for m in memories:
            if m.subject_id == subject_id:
                for eid in m.source_episode_ids:
                    backing.setdefault(eid, []).append(m.status)
        return [eid for eid, states in backing.items() if "active" not in states]

    async def sources(_, ids, **kwargs):
        return [e for e in episodes if e.id in ids]

    with patch.multiple(context.repo,
                        search_memories=search, list_episodes_by_subject=recent,
                        get_episodes_by_ids=sources, superseded_only_episode_ids=obsolete,
                        get_resolved_session_ids=AsyncMock(return_value=set()),
                        get_open_session_ids=AsyncMock(return_value=set()),
                        list_resolutions=AsyncMock(return_value=[])), \
         patch.object(context, "get_embedding_provider", return_value=None), \
         patch.object(context.receipts_service, "load_tenant_receipt_config", AsyncMock(return_value={})), \
         patch.object(context.policy_service, "resolve_active_bundle", AsyncMock(return_value=None)):
        output = []
        for case in data["cases"]:
            result = await context.assemble_context(None, case["subject"], case["task"],
                                                    case["budget"], emit_receipt=False)
            output.append({
                "assembled_context":result.assembled_context,
                "token_estimate":result.token_estimate,
                "provenance":result.provenance,
                "source_episode_ids":{str(m.id):[str(e) for e in m.source_episode_ids]
                                      for m in result.facts + result.procedures},
            })
        return output

if __name__ == "__main__":
    data = json.load(sys.stdin)
    with redirect_stdout(sys.stderr):
        result = asyncio.run(main(data))
    print(json.dumps(result, ensure_ascii=False))
