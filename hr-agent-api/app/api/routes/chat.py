from __future__ import annotations

import json

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile

from app.api.deps import get_pool
from app.core.config import get_settings
from app.schemas.chat import ChatResponse, ChatTurn, Question
from app.services.chat_orchestrator import handle_chat
from app.services.document_ask import DEFAULT_QUESTION, ask_about_bytes
from app.services.llm import get_llm_service
from app.services.parsing import SUPPORTED_EXTENSIONS, extension_of
from app.services.qdrant_store import get_knowledge_store
from app.services.gitlab_ask import handle_gitlab_ask
from app.services.redmine_ask import handle_redmine_ask

router = APIRouter(prefix="/api", tags=["chat"])


def _parse_history(raw: str | None) -> list[ChatTurn]:
    if not raw or not raw.strip():
        return []
    try:
        data = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise HTTPException(status_code=422, detail=f"history must be JSON: {exc}") from exc
    if not isinstance(data, list):
        raise HTTPException(status_code=422, detail="history must be a JSON array")
    out: list[ChatTurn] = []
    for item in data[-12:]:
        if not isinstance(item, dict):
            continue
        role = str(item.get("role") or "user")
        content = str(item.get("content") or "").strip()
        if content:
            out.append(ChatTurn(role=role, content=content))
    return out


@router.post("/chat", response_model=ChatResponse)
async def chat(req: Question, pool=Depends(get_pool)):
    return await handle_chat(pool, get_knowledge_store(), get_llm_service(), req)


@router.post("/chat/ask", response_model=ChatResponse)
async def chat_ask(
    question: str | None = Form(None),
    employee_code: str | None = Form(None),
    user_email: str = Form("employee@demo.local"),
    history: str | None = Form(None),
    mode: str | None = Form(None),
    file: UploadFile | None = File(None),
    pool=Depends(get_pool),
):
    """Ask any agent path: HRMS/policy, Redmine/GitLab MCP tools, or document summarize/Q&A."""
    q = (question or "").strip()
    turns = _parse_history(history)
    ask_mode = (mode or "").strip().lower()

    if ask_mode in {"redmine", "mcp-redmine"}:
        if not q:
            raise HTTPException(status_code=422, detail="question is required for Redmine mode")
        return await handle_redmine_ask(
            pool, get_llm_service(), question=q, history=turns, user_email=user_email)

    if ask_mode in {"gitlab", "mcp-gitlab"}:
        if not q:
            raise HTTPException(status_code=422, detail="question is required for GitLab mode")
        return await handle_gitlab_ask(
            pool, get_llm_service(), question=q, history=turns, user_email=user_email)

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
                user_email=user_email, record_execution=True)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    if not q:
        raise HTTPException(status_code=422, detail="question is required when no file is attached")
    req = Question(question=q, employee_code=employee_code or None, user_email=user_email, history=turns)
    return await handle_chat(pool, get_knowledge_store(), get_llm_service(), req)
