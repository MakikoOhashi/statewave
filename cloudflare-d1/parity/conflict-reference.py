"""Run the actual upstream lexical resolver against fixed synthetic rows."""
import json, sys, uuid
from datetime import datetime, timezone
from contextlib import redirect_stdout
from server.db.tables import MemoryRow
from server.services.conflicts import _legacy_resolve

def project(row):
    return {"id":str(row.id), "status":row.status,
            "valid_to":row.valid_to.isoformat() if row.valid_to else None}
def run(cases):
    out=[]
    for case in cases:
        rows=[]
        for i,text in enumerate(case["facts"]):
            stamp=datetime(2025,1,1 if case.get("equal_time") else i+1,tzinfo=timezone.utc)
            rows.append(MemoryRow(id=uuid.UUID(int=i+1),subject_id="synthetic",
              kind=case.get("kinds",[case.get("kind","profile_fact")]*len(case["facts"]))[i],
              content=text,summary=text,confidence=.8,status=case.get("statuses",["active"]*len(case["facts"]))[i],
              created_at=stamp,valid_from=stamp,source_episode_ids=[uuid.UUID(int=i+101)],metadata_={}))
        # Reverse input to exercise deterministic ordering.
        decisions=_legacy_resolve(list(reversed(rows)),{})
        by_id={str(r.id):r for r in rows}
        out.append({"name":case["name"],"rows":[project(r) for r in rows],"decisions":[
          {"superseded_memory_id":str(d.superseded_memory_id),"superseding_memory_id":str(d.superseding_memory_id),
           "rule":d.rule,"score":d.score,"threshold":d.threshold,"details":d.details or {},
           "valid_to":by_id[str(d.superseded_memory_id)].valid_to.isoformat() if d.supersedes() else None}
          for d in decisions]})
    return out

def run_snapshot(data):
    def parse(t):
        if not t: return None
        d=datetime.fromisoformat(t.replace("Z","+00:00"))
        return d if d.tzinfo else d.replace(tzinfo=timezone.utc)
    rows=[MemoryRow(id=uuid.UUID(r["id"]),subject_id="synthetic",kind=r["kind"],
          content=r["content"],summary=r["content"],confidence=.8,status=r["status"],
          created_at=parse(r["created_at"]),valid_from=parse(r["valid_from"]),
          source_episode_ids=[uuid.uuid4()],metadata_={}) for r in data]
    decisions=_legacy_resolve(rows,{})
    by_id={str(r.id):r for r in rows}
    return {"rows":[project(r) for r in rows], "decisions":[
      {"superseded_memory_id":str(d.superseded_memory_id),"superseding_memory_id":str(d.superseding_memory_id),
       "rule":d.rule,"score":d.score,"threshold":d.threshold,"details":d.details or {},
       "valid_to":by_id[str(d.superseded_memory_id)].valid_to.isoformat() if d.supersedes() else None}
      for d in decisions]}

if __name__=="__main__":
    data=json.load(sys.stdin)
    with redirect_stdout(sys.stderr):
        result=run_snapshot(data["snapshot"]) if isinstance(data,dict) else run(data)
    print(json.dumps(result,ensure_ascii=False))
