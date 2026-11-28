from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from pydantic import BaseModel, Field, model_validator

from app.api.deps import get_pool, parse_uuid
from app.core.config import get_settings
from app.core.errors import ConflictError, NotFoundError
from app.services import orchestration
from app.services import usage as usage_service
from app.services.document_ask import DEFAULT_QUESTION, ask_about_bytes
from app.services.llm import get_llm_service
from app.services.parsing import SUPPORTED_EXTENSIONS, extension_of

router = APIRouter(prefix="/api", tags=["agents"])


# --------------------------------------------------------------------------- #
# Legacy agent list (agent_configs) - unchanged
# --------------------------------------------------------------------------- #
@router.get("/agents")
async def agents(pool=Depends(get_pool)):
    return await usage_service.list_agents(pool)


# --------------------------------------------------------------------------- #
# Supervisor execution
# --------------------------------------------------------------------------- #
class ExecuteIn(BaseModel):
    query: str | None = None
    question: str | None = None  # alias, same shape as /api/chat
    employee_code: str | None = None  # optional; EMP#### in the query also works
    user_email: str = "employee@demo.local"
    workflow_id: str | None = None

    @model_validator(mode="after")
    def _need_query(self):
        self.query = (self.query or self.question or "").strip()
        if not self.query:
            raise ValueError("query is required")
        return self


@router.post("/agents/execute")
async def execute_agent(body: ExecuteIn, pool=Depends(get_pool)):
    return await orchestration.execute(pool, body.query, body.employee_code, body.user_email, body.workflow_id)


@router.post("/agents/ask")
async def ask_any_agent(
    question: str | None = Form(None),
    query: str | None = Form(None),
    employee_code: str | None = Form(None),
    user_email: str = Form("employee@demo.local"),
    workflow_id: str | None = Form(None),
    file: UploadFile | None = File(None),
    pool=Depends(get_pool),
):
    """Run any agent path with optional document attachment (general PDF summarize / Q&A).

    - With ``file``: Document Agent (extract text → Ollama/OpenAI). Not employee-specific.
    - Without ``file``: same supervisor routing as ``POST /api/agents/execute``.
    """
    q = (question or query or "").strip()
    if file is not None and file.filename:
        if not q:
            q = DEFAULT_QUESTION
        data = await file.read()
        max_bytes = get_settings().max_upload_mb * 1024 * 1024
        if len(data) > max_bytes:
            raise HTTPException(status_code=413, detail=f"Attachment exceeds {get_settings().max_upload_mb} MB")
        ext = extension_of(file.filename)
        if ext not in SUPPORTED_EXTENSIONS:
            raise HTTPException(
                status_code=422,
                detail=f"Unsupported attachment type '{ext}'. Use: {', '.join(sorted(SUPPORTED_EXTENSIONS))}")
        try:
            return await ask_about_bytes(
                pool, get_llm_service(), filename=file.filename, data=data, question=q,
                user_email=user_email, record_execution=True, workflow_id=workflow_id)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
    if not q:
        raise HTTPException(status_code=422, detail="question is required when no file is attached")
    return await orchestration.execute(pool, q, employee_code, user_email, workflow_id)


# --------------------------------------------------------------------------- #
# Agent definitions
# --------------------------------------------------------------------------- #
class AgentDefinitionIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str = ""
    agent_type: str = "rag"
    system_prompt: str = ""
    llm_provider: str = "openai"
    model: str = "gpt-4.1-mini"
    temperature: float = Field(0.2, ge=0, le=2)
    max_tokens: int = Field(1024, ge=1, le=32000)
    knowledge_base_ids: list[str] = []
    tools: list[Any] = []
    enabled: bool = True


@router.get("/agent-definitions")
async def list_agent_definitions(pool=Depends(get_pool)):
    async with pool.acquire() as c:
        rows = await c.fetch("SELECT * FROM agent_definitions ORDER BY created_at, name")
    return [dict(r) for r in rows]


@router.post("/agent-definitions", status_code=201)
async def create_agent_definition(body: AgentDefinitionIn, pool=Depends(get_pool)):
    kb_ids = [parse_uuid(i, "Knowledge base") for i in body.knowledge_base_ids]
    async with pool.acquire() as c:
        if await c.fetchval("SELECT 1 FROM agent_definitions WHERE lower(name)=lower($1)", body.name):
            raise ConflictError("An agent definition with this name already exists")
        if kb_ids:
            found = await c.fetchval("SELECT count(*) FROM knowledge_bases WHERE id = ANY($1::uuid[])", kb_ids)
            if found != len(set(kb_ids)):
                raise NotFoundError("One or more knowledge bases were not found")
        row = await c.fetchrow(
            """INSERT INTO agent_definitions(name,description,agent_type,system_prompt,llm_provider,model,temperature,
                   max_tokens,knowledge_base_ids,tools,enabled) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
               RETURNING *""",
            body.name, body.description, body.agent_type, body.system_prompt, body.llm_provider, body.model,
            body.temperature, body.max_tokens, kb_ids, body.tools, body.enabled)
    return dict(row)


# --------------------------------------------------------------------------- #
# Workflows
# --------------------------------------------------------------------------- #
class WorkflowIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str = ""
    definition: dict[str, Any] = Field(default_factory=lambda: {"nodes": [], "edges": []})
    enabled: bool = True

    @model_validator(mode="after")
    def _shape(self):
        if not isinstance(self.definition.get("nodes", []), list) or not isinstance(self.definition.get("edges", []), list):
            raise ValueError("definition.nodes and definition.edges must be lists")
        self.definition.setdefault("nodes", [])
        self.definition.setdefault("edges", [])
        return self


@router.get("/workflows")
async def list_workflows(pool=Depends(get_pool)):
    async with pool.acquire() as c:
        rows = await c.fetch(
            """SELECT w.*, (SELECT count(*) FROM agent_executions e WHERE e.workflow_id=w.id) AS execution_count
               FROM agent_workflows w ORDER BY w.created_at""")
    return [dict(r) for r in rows]


@router.post("/workflows", status_code=201)
async def create_workflow(body: WorkflowIn, pool=Depends(get_pool)):
    async with pool.acquire() as c:
        if await c.fetchval("SELECT 1 FROM agent_workflows WHERE lower(name)=lower($1)", body.name):
            raise ConflictError("A workflow with this name already exists")
        row = await c.fetchrow(
            "INSERT INTO agent_workflows(name,description,definition,enabled) VALUES($1,$2,$3,$4) RETURNING *",
            body.name, body.description, body.definition, body.enabled)
    return dict(row)


@router.get("/workflows/{workflow_id}")
async def get_workflow(workflow_id: str, pool=Depends(get_pool)):
    wid = parse_uuid(workflow_id, "Workflow")
    async with pool.acquire() as c:
        row = await c.fetchrow("SELECT * FROM agent_workflows WHERE id=$1", wid)
        if not row:
            raise NotFoundError("Workflow not found")
        recent = await c.fetch(
            "SELECT id,agent_name,status,latency_ms,started_at FROM agent_executions WHERE workflow_id=$1 "
            "ORDER BY started_at DESC LIMIT 10", wid)
    return {**dict(row), "recent_executions": [dict(r) for r in recent]}


@router.patch("/workflows/{workflow_id}")
async def update_workflow(workflow_id: str, body: WorkflowIn, pool=Depends(get_pool)):
    wid = parse_uuid(workflow_id, "Workflow")
    async with pool.acquire() as c:
        existing = await c.fetchrow("SELECT id FROM agent_workflows WHERE id=$1", wid)
        if not existing:
            raise NotFoundError("Workflow not found")
        clash = await c.fetchval(
            "SELECT 1 FROM agent_workflows WHERE lower(name)=lower($1) AND id<>$2", body.name, wid)
        if clash:
            raise ConflictError("A workflow with this name already exists")
        row = await c.fetchrow(
            """UPDATE agent_workflows
               SET name=$2, description=$3, definition=$4, enabled=$5, updated_at=now()
               WHERE id=$1 RETURNING *""",
            wid, body.name, body.description, body.definition, body.enabled)
    return dict(row)


# --------------------------------------------------------------------------- #
# Executions
# --------------------------------------------------------------------------- #
@router.get("/executions")
async def list_executions(status: str | None = None, agent: str | None = None,
                          limit: int = Query(50, ge=1, le=500), offset: int = Query(0, ge=0), pool=Depends(get_pool)):
    where, args = [], []
    if status:
        args.append(status)
        where.append(f"e.status=${len(args)}")
    if agent:
        args.append(agent)
        where.append(f"e.agent_name=${len(args)}")
    args += [limit, offset]
    sql = ("""SELECT e.id,e.workflow_id,e.agent_name,e.user_email,e.query,e.status,e.final_answer,e.mode,
                     e.total_tokens,e.estimated_cost,e.latency_ms,e.error_message,e.started_at,e.completed_at,
                     (SELECT count(*) FROM agent_execution_steps s WHERE s.execution_id=e.id) AS step_count
              FROM agent_executions e """
           + (f"WHERE {' AND '.join(where)} " if where else "")
           + f"ORDER BY e.started_at DESC LIMIT ${len(args) - 1} OFFSET ${len(args)}")
    async with pool.acquire() as c:
        rows = await c.fetch(sql, *args)
    return [dict(r) for r in rows]


@router.get("/executions/{execution_id}")
async def get_execution(execution_id: str, pool=Depends(get_pool)):
    eid = parse_uuid(execution_id, "Execution")
    async with pool.acquire() as c:
        row = await c.fetchrow(
            """SELECT e.*, w.name AS workflow_name FROM agent_executions e
               LEFT JOIN agent_workflows w ON w.id=e.workflow_id WHERE e.id=$1""", eid)
        if not row:
            raise NotFoundError("Execution not found")
        steps = await c.fetch("SELECT * FROM agent_execution_steps WHERE execution_id=$1 ORDER BY step_order", eid)
    return {**dict(row), "steps": [dict(s) for s in steps]}
