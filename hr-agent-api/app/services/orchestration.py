"""LangGraph supervisor orchestration.

Graph::

    classify ──► attendance ─┐
        ├──────► leave ──────┼──► finalize ──► END
        ├──────► policy ─────┤
        └──────► general ────┘

* ``classify`` is a deterministic keyword supervisor (same rules as the legacy ``/api/chat``).
* Tool nodes use the existing HRMS service and KB retrieval (with the legacy seeded policy
  store as a fallback when no KB documents are indexed).
* ``finalize`` calls the LLM service (labeled demo-fallback when OpenAI is unavailable).

Every node records a structured row in ``agent_execution_steps`` (inputs/outputs only; no
model reasoning is stored). The legacy ``/api/chat`` path is untouched.
"""
from __future__ import annotations

import logging
import time
import uuid
from typing import Any, TypedDict

import asyncpg
from langchain_core.runnables import RunnableConfig
from langgraph.graph import END, StateGraph

from app.core.config import get_settings
from app.core.errors import AppError, NotFoundError
from app.services import hrms, retrieval, usage
from app.services.chat_orchestrator import DEFAULT_ANSWER, MIN_DEMO_SCORE
from app.services.chat_orchestrator import _intent as _legacy_intent
from app.services.embeddings import MODE_DEMO
from app.services.llm import (
    DEMO_MODEL,
    DOCUMENT_SYSTEM_PROMPT,
    HRMS_SYSTEM_PROMPT,
    estimate_tokens,
    get_llm_service,
)
from app.services.qdrant_store import get_knowledge_store

logger = logging.getLogger("hr_agent.orchestration")

AGENT_BY_INTENT = {"policy": "HR Policy Agent", "attendance": "Attendance Agent",
                   "leave": "Leave Agent", "workforce": "HR Analytics Agent",
                   "general": "HR Assistant"}
DEFAULT_WORKFLOW = "HR Supervisor Workflow"
DEFAULT_KB = "HR Policies"


class State(TypedDict, total=False):
    query: str
    employee_code: str
    user_email: str
    intent: str
    agent: str
    context: str
    sources: list[dict[str, str]]
    notices: list[str]
    embedding_mode: str | None
    answer: str
    llm: dict[str, Any]


# --------------------------------------------------------------------------- #
# Step recorder
# --------------------------------------------------------------------------- #
class Recorder:
    def __init__(self, pool: asyncpg.Pool, execution_id: uuid.UUID):
        self.pool, self.execution_id = pool, execution_id
        self.order = 0
        self.steps: list[dict[str, Any]] = []

    def step(self, step_type: str, name: str, input_json: dict[str, Any]) -> "_Step":
        self.order += 1
        return _Step(self, self.order, step_type, name, input_json)


class _Step:
    def __init__(self, rec: Recorder, order: int, step_type: str, name: str, input_json: dict[str, Any]):
        self.rec, self.order, self.step_type, self.name, self.input = rec, order, step_type, name, input_json
        self.output: dict[str, Any] = {}
        self.model: str | None = None
        self.tokens = 0

    async def __aenter__(self) -> "_Step":
        self._t = time.perf_counter()
        return self

    async def __aexit__(self, exc_type, exc, tb) -> bool:
        latency = int((time.perf_counter() - self._t) * 1000)
        status = "failed" if exc else "completed"
        error = (exc.message if isinstance(exc, AppError) else f"{type(exc).__name__}: {exc}") if exc else None
        async with self.rec.pool.acquire() as c:
            sid = await c.fetchval(
                """INSERT INTO agent_execution_steps(execution_id,step_order,step_type,step_name,status,input_json,
                       output_json,model,tokens,latency_ms,error_message,started_at,ended_at)
                   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,now() - ($10::int * interval '1 millisecond'),now())
                   RETURNING id""",
                self.rec.execution_id, self.order, self.step_type, self.name, status, self.input, self.output,
                self.model, self.tokens, latency, error)
        self.rec.steps.append({"id": str(sid), "order": self.order, "type": self.step_type, "name": self.name,
                               "status": status, "input": self.input, "output": self.output, "model": self.model,
                               "tokens": self.tokens, "latency_ms": latency, "error": error})
        return False


# --------------------------------------------------------------------------- #
# Graph nodes
# --------------------------------------------------------------------------- #
def _rec(config: RunnableConfig) -> Recorder:
    return config["configurable"]["rec"]


def _pool(config: RunnableConfig) -> asyncpg.Pool:
    return config["configurable"]["pool"]


_LEAVE_POLICY_WORDS = ("process", "procedure", "apply", "application", "rule", "approval", "quota", "carry",
                       "certificate", "how many days", "entitle")


def classify_intent(query: str) -> str:
    """Legacy keyword rules plus a few extra phrases so e.g. 'leave application process' reaches the policy agent."""
    q = query.lower()
    intent = _legacy_intent(q)
    if intent == "general" and "leave" in q:
        return "policy" if any(w in q for w in _LEAVE_POLICY_WORDS) else "leave"
    return intent


async def classify(state: State, config: RunnableConfig) -> State:
    async with _rec(config).step("supervisor", "classify_intent", {"query": state["query"]}) as s:
        intent = classify_intent(state["query"])
        s.output = {"intent": intent, "route": AGENT_BY_INTENT[intent], "method": "keyword-rules"}
    return {"intent": intent, "agent": AGENT_BY_INTENT[intent], "notices": [], "sources": []}


def _route(state: State) -> str:
    return state["intent"]


async def attendance_node(state: State, config: RunnableConfig) -> State:
    async with _rec(config).step("tool", "hrms.get_attendance", {"employee_code": state["employee_code"]}) as s:
        data = await hrms.get_attendance(_pool(config), state["employee_code"])
        context = (f"Attendance summary for {data['employee']['employee_code']} ({data['period']}): "
                   + ", ".join(f"{x['status']}: {x['days']} days" for x in data["breakdown"]) + ".")
        s.output = {"period": data["period"], "breakdown": data["breakdown"]}
    return {"context": context}


async def leave_node(state: State, config: RunnableConfig) -> State:
    async with _rec(config).step("tool", "hrms.get_leave_balance", {"employee_code": state["employee_code"]}) as s:
        rows = await hrms.get_leave_balance(_pool(config), state["employee_code"])
        context = "Your demo leave balances: " + ", ".join(
            f"{x['name']}: {x['remaining']} days remaining" for x in rows) + "."
        s.output = {"balances": [{"leave_type": x["name"], "entitled": float(x["entitled"]),
                                  "used": float(x["used"]), "remaining": float(x["remaining"])} for x in rows]}
    return {"context": context}


async def _policy_kb_ids(pool: asyncpg.Pool) -> list[str]:
    async with pool.acquire() as c:
        ids = await c.fetchval("SELECT knowledge_base_ids FROM agent_definitions WHERE name=$1 AND enabled",
                               AGENT_BY_INTENT["policy"])
        if ids:
            return [str(i) for i in ids]
        kb = await c.fetchval("SELECT id FROM knowledge_bases WHERE name=$1", DEFAULT_KB)
    return [str(kb)] if kb else []


async def policy_node(state: State, config: RunnableConfig) -> State:
    pool = _pool(config)
    kb_ids = await _policy_kb_ids(pool)
    top_k = 3
    notices: list[str] = []
    async with _rec(config).step("retrieval", "knowledge_base_search",
                                 {"query": state["query"], "knowledge_base_ids": kb_ids, "top_k": top_k}) as s:
        hits: list[dict[str, Any]] = []
        mode = None
        backend = None
        for kb_id in kb_ids:
            out = await retrieval.search_kb(pool, kb_id, state["query"], top_k)
            mode, backend = out["embedding"]["mode"], out["backend"]
            hits.extend(out["results"])
            if out["embedding"]["mode"] == MODE_DEMO:
                notices.append("Policy search used offline demo-fallback vectors (not OpenAI embeddings).")
        hits.sort(key=lambda h: h["score"], reverse=True)
        hits = [h for h in hits if mode != MODE_DEMO or h["score"] >= MIN_DEMO_SCORE][:top_k]
        s.output = {"embedding_mode": mode, "backend": backend,
                    "hits": [{"chunk_id": h["chunk_id"], "title": h["title"], "filename": h["filename"],
                              "score": h["score"]} for h in hits]}
    if hits:
        context = "\n\n".join(h["content"] for h in hits[:2])
        return {"context": context, "sources": retrieval.sources_of(hits[:2]), "embedding_mode": mode,
                "notices": list(dict.fromkeys(notices))}

    # No KB hits (e.g. nothing indexed yet): use the legacy seeded policy store.
    async with _rec(config).step("retrieval", "legacy_policy_store_search",
                                 {"query": state["query"], "limit": top_k}) as s:
        outcome = await get_knowledge_store().search(state["query"], limit=top_k)
        best = outcome.results[0] if outcome.results else None
        usable = bool(best) and (outcome.embedding_mode != MODE_DEMO or best["score"] >= MIN_DEMO_SCORE)
        s.output = {"embedding_mode": outcome.embedding_mode, "backend": outcome.backend,
                    "hits": [{"title": r["payload"]["title"], "score": round(r["score"], 6)}
                             for r in outcome.results]}
    if outcome.embedding_mode == MODE_DEMO:
        notices.append("Policy search used offline demo-fallback vectors (not OpenAI embeddings).")
    if usable:
        payload = best["payload"]
        return {"context": payload["text"], "sources": [{"title": payload["title"], "source": payload["source"]}],
                "embedding_mode": outcome.embedding_mode, "notices": list(dict.fromkeys(notices))}
    return {"context": "I could not find a matching policy document.", "embedding_mode": outcome.embedding_mode,
            "notices": list(dict.fromkeys(notices))}


async def workforce_node(state: State, config: RunnableConfig) -> State:
    from app.services.chat_orchestrator import _format_workforce

    async with _rec(config).step("tool", "hrms.get_workforce_summary", {}) as s:
        data = await hrms.get_workforce_summary(_pool(config))
        context = _format_workforce(data, focus=state["query"])
        s.output = data
    return {"context": context, "sources": [{"title": "HRMS employees", "source": "hrms.workforce_summary"}]}


async def general_node(state: State, config: RunnableConfig) -> State:
    """Fall back to any indexed knowledge base (uploaded resumes/docs) before the capability blurb."""
    from app.services.chat_orchestrator import _search_knowledge_bases

    pool = _pool(config)
    async with _rec(config).step("retrieval", "knowledge_base_search_general",
                                 {"query": state["query"]}) as s:
        hit, kb_mode, notices = await _search_knowledge_bases(pool, state["query"])
        s.output = {
            "hit": bool(hit),
            "filename": (hit or {}).get("filename"),
            "score": (hit or {}).get("score"),
            "embedding_mode": kb_mode,
        }
    if hit:
        return {
            "agent": "Knowledge Agent",
            "context": hit.get("content") or DEFAULT_ANSWER,
            "sources": [{
                "title": str(hit.get("title") or hit.get("filename") or "Document"),
                "source": str(hit.get("filename") or hit.get("knowledge_base") or "knowledge_base"),
            }],
            "embedding_mode": kb_mode or hit.get("embedding_mode"),
            "notices": list(notices),
        }
    async with _rec(config).step("respond", "general_assistant", {"query": state["query"]}) as s:
        s.output = {"note": "No specialist tool matched; returning capability summary"}
    return {"context": DEFAULT_ANSWER}


async def finalize(state: State, config: RunnableConfig) -> State:
    llm = get_llm_service()
    agent = state.get("agent") or ""
    sources = state.get("sources") or []
    from_kb = bool(sources) and not any(str(s.get("source") or "").startswith("hrms.") for s in sources)
    system_prompt = (
        DOCUMENT_SYSTEM_PROMPT
        if from_kb or agent in ("HR Policy Agent", "Knowledge Agent")
        else HRMS_SYSTEM_PROMPT
    )
    async with _rec(config).step("llm", "finalize_answer",
                                 {"query": state["query"], "context_chars": len(state.get("context", "")),
                                  "agent": state["agent"]}) as s:
        result = await llm.complete(
            state["query"],
            state.get("context", DEFAULT_ANSWER),
            system_prompt=system_prompt,
        )
        s.model, s.tokens = result.model, result.input_tokens + result.output_tokens
        s.output = {"mode": result.mode, "provider": result.provider, "fallback_reason": result.fallback_reason,
                    "input_tokens": result.input_tokens, "output_tokens": result.output_tokens,
                    "answer_preview": result.text[:300]}
    notices = list(state.get("notices", []))
    if result.mode == MODE_DEMO:
        why = f" ({result.fallback_reason})" if result.fallback_reason else ""
        notices.insert(0, f"Answer is deterministic demo-fallback, not generated by OpenAI{why}.")
    return {"answer": result.text, "notices": notices,
            "llm": {"mode": result.mode, "provider": result.provider, "model": result.model,
                    "input_tokens": result.input_tokens, "output_tokens": result.output_tokens}}


def _build_graph():
    g = StateGraph(State)
    g.add_node("classify", classify)
    g.add_node("attendance", attendance_node)
    g.add_node("leave", leave_node)
    g.add_node("policy", policy_node)
    g.add_node("workforce", workforce_node)
    g.add_node("general", general_node)
    g.add_node("finalize", finalize)
    g.set_entry_point("classify")
    g.add_conditional_edges(
        "classify", _route,
        {k: k for k in ("attendance", "leave", "policy", "workforce", "general")})
    for node in ("attendance", "leave", "policy", "workforce", "general"):
        g.add_edge(node, "finalize")
    g.add_edge("finalize", END)
    return g.compile()


_graph = None


def get_graph():
    global _graph
    if _graph is None:
        _graph = _build_graph()
    return _graph


# --------------------------------------------------------------------------- #
# Public API
# --------------------------------------------------------------------------- #
async def execute(pool: asyncpg.Pool, query: str, employee_code: str | None = None,
                  user_email: str = "employee@demo.local", workflow_id: str | None = None) -> dict[str, Any]:
    from app.services.employee_resolve import resolve_employee

    started = time.perf_counter()
    resolved = await resolve_employee(pool, query, employee_code=employee_code)
    employee_code = resolved.employee_code
    async with pool.acquire() as c:
        if workflow_id:
            try:
                wf = await c.fetchval("SELECT id FROM agent_workflows WHERE id=$1", uuid.UUID(workflow_id))
            except ValueError:
                wf = None
            if not wf:
                raise NotFoundError("Workflow not found")
        else:
            wf = await c.fetchval("SELECT id FROM agent_workflows WHERE name=$1", DEFAULT_WORKFLOW)
        exec_id = await c.fetchval(
            """INSERT INTO agent_executions(workflow_id,user_email,query,status) VALUES($1,$2,$3,'running')
               RETURNING id""", wf, user_email, query)
    rec = Recorder(pool, exec_id)
    agent = AGENT_BY_INTENT[classify_intent(query)]
    try:
        final = await get_graph().ainvoke(
            {"query": query, "employee_code": employee_code, "user_email": user_email},
            config={"configurable": {"rec": rec, "pool": pool}})
    except Exception as exc:
        latency = int((time.perf_counter() - started) * 1000)
        message = exc.message if isinstance(exc, AppError) else f"{type(exc).__name__}"
        async with pool.acquire() as c:
            await c.execute("""UPDATE agent_executions SET status='failed', agent_name=$2, error_message=$3,
                                      latency_ms=$4, completed_at=now() WHERE id=$1""",
                            exec_id, agent, message, latency)
            await c.execute("UPDATE agent_definitions SET execution_count=execution_count+1 WHERE name=$1", agent)
        try:
            await usage.record_usage(pool, user_email=user_email, agent=agent, provider=MODE_DEMO, model=DEMO_MODEL,
                                     input_tokens=estimate_tokens(query), output_tokens=0, latency_ms=latency,
                                     status="failed")
        except Exception:  # noqa: BLE001
            logger.warning("Could not record failed usage", exc_info=True)
        raise

    latency = int((time.perf_counter() - started) * 1000)
    llm = final["llm"]
    total = llm["input_tokens"] + llm["output_tokens"]
    cost = usage.estimate_cost(get_settings(), llm["provider"], llm["input_tokens"], llm["output_tokens"])
    agent = final["agent"]
    async with pool.acquire() as c:
        await c.execute(
            """UPDATE agent_executions SET status='success', agent_name=$2, final_answer=$3, mode=$4, total_tokens=$5,
                      estimated_cost=$6, latency_ms=$7, completed_at=now() WHERE id=$1""",
            exec_id, agent, final["answer"], llm["mode"], total, cost, latency)
        await c.execute("UPDATE agent_definitions SET execution_count=execution_count+1, "
                        "success_count=success_count+1 WHERE name=$1", agent)
    await usage.record_usage(pool, user_email=user_email, agent=agent, provider=llm["provider"], model=llm["model"],
                             input_tokens=llm["input_tokens"], output_tokens=llm["output_tokens"],
                             latency_ms=latency, status="success")
    notices = list(final.get("notices") or [])
    if resolved.source.startswith("prompt"):
        notices.append(f"Employee {employee_code} was resolved from your question ({resolved.source}).")
    return {
        "answer": final["answer"], "agent": agent, "sources": final.get("sources", []),
        "usage": {"input_tokens": llm["input_tokens"], "output_tokens": llm["output_tokens"],
                  "total_tokens": total, "latency_ms": latency},
        "mode": llm["mode"], "provider": llm["provider"], "model": llm["model"],
        "embedding_mode": final.get("embedding_mode"), "notice": " ".join(notices) or None,
        "execution_id": str(exec_id), "steps": rec.steps,
        "employee_code": employee_code, "employee_resolved_from": resolved.source,
    }


async def seed_agent_definitions(pool: asyncpg.Pool) -> None:
    """Create default agent definitions (idempotent, only when the table is empty)."""
    async with pool.acquire() as c:
        if await c.fetchval("SELECT count(*) FROM agent_definitions"):
            return
        kb = await c.fetchval("SELECT id FROM knowledge_bases WHERE name=$1", DEFAULT_KB)
        s = get_settings()
        rows = [
            ("HR Policy Agent", "Answers policy questions from the HR Policies knowledge base", "rag",
             "Answer only from retrieved policy context.", [kb] if kb else [], ["knowledge_base_search"]),
            ("Attendance Agent", "Summarises attendance from HRMS", "tool",
             "Answer only from authorised HRMS attendance data.", [], ["hrms.get_attendance"]),
            ("Leave Agent", "Reports leave balances from HRMS", "tool",
             "Answer only from authorised HRMS leave data.", [], ["hrms.get_leave_balance"]),
        ]
        for name, desc, typ, prompt, kbs, tools in rows:
            await c.execute(
                """INSERT INTO agent_definitions(name,description,agent_type,system_prompt,llm_provider,model,
                       knowledge_base_ids,tools) VALUES($1,$2,$3,$4,'openai',$5,$6,$7) ON CONFLICT (name) DO NOTHING""",
                name, desc, typ, prompt, s.openai_model, kbs, tools)
