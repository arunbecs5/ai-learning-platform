"""Ephemeral document Q&A / summarize (attach any PDF/TXT/DOCX → extract text → local LLM).

Not HRMS-specific: any uploaded document can be summarized or queried. Used by
``/api/chat/ask`` and ``/api/agents/execute`` when a file is attached.
"""
from __future__ import annotations

import logging
import time
import uuid
from typing import Any

from app.services.llm import DOCUMENT_SYSTEM_PROMPT, LLMService
from app.services.parsing import ParsingError, extension_of, parse_document
from app.services.usage import record_usage

logger = logging.getLogger("hr_agent.document_ask")

MAX_CONTEXT_CHARS = 24_000
DEFAULT_QUESTION = "Summarize this document clearly. Cover the main points, key facts, and any actions or deadlines."
DOCUMENT_AGENT = "Document Agent"


async def ask_about_bytes(
    pool,
    llm: LLMService,
    *,
    filename: str,
    data: bytes,
    question: str | None = None,
    user_email: str = "employee@demo.local",
    record_execution: bool = False,
    workflow_id: str | None = None,
) -> dict[str, Any]:
    started = time.perf_counter()
    steps: list[dict[str, Any]] = []
    ext = extension_of(filename)

    t0 = time.perf_counter()
    try:
        parsed = parse_document(filename, data)
    except ParsingError as exc:
        raise ValueError(str(exc)) from exc
    text = (parsed.text or "").strip()
    warning = (parsed.meta or {}).get("warning")
    steps.append({
        "name": "parse_attachment", "type": "tool", "status": "completed",
        "latency_ms": int((time.perf_counter() - t0) * 1000),
        "input": {"filename": filename, "bytes": len(data), "extension": ext},
        "output": {"chars": len(text), "pages": (parsed.meta or {}).get("pages"),
                   "parser": (parsed.meta or {}).get("parser"), "warning": warning},
    })
    if not text:
        raise ValueError(warning or "No extractable text in the attachment (scanned PDFs need OCR).")

    excerpt = text if len(text) <= MAX_CONTEXT_CHARS else text[:MAX_CONTEXT_CHARS] + "\n\n[…truncated…]"
    q = (question or "").strip() or DEFAULT_QUESTION
    context_answer = (
        f"Attached document: {filename}\n"
        f"Extracted characters: {len(text)}"
        + (f" (using first {MAX_CONTEXT_CHARS})" if len(text) > MAX_CONTEXT_CHARS else "")
        + f"\n\nDocument excerpt:\n{excerpt}"
    )

    t1 = time.perf_counter()
    result = await llm.complete(q, context_answer, system_prompt=DOCUMENT_SYSTEM_PROMPT)
    steps.append({
        "name": "llm_complete", "type": "llm", "status": "completed",
        "latency_ms": int((time.perf_counter() - t1) * 1000),
        "input": {"question": q, "context_chars": len(excerpt)},
        "output": {"mode": result.mode, "provider": result.provider, "model": result.model,
                   "fallback_reason": result.fallback_reason},
    })

    latency = int((time.perf_counter() - started) * 1000)
    total = result.input_tokens + result.output_tokens
    exec_id = None
    if record_execution:
        try:
            async with pool.acquire() as c:
                wf = None
                if workflow_id:
                    try:
                        wf = await c.fetchval("SELECT id FROM agent_workflows WHERE id=$1", uuid.UUID(workflow_id))
                    except ValueError:
                        wf = None
                exec_id = await c.fetchval(
                    """INSERT INTO agent_executions(workflow_id,user_email,query,status,agent_name,final_answer,mode,
                              total_tokens,latency_ms,completed_at)
                       VALUES($1,$2,$3,'success',$4,$5,$6,$7,$8,now()) RETURNING id""",
                    wf, user_email, f"[attachment:{filename}] {q}", DOCUMENT_AGENT, result.text,
                    result.mode, total, latency)
                for i, step in enumerate(steps, start=1):
                    await c.execute(
                        """INSERT INTO agent_execution_steps(execution_id,step_order,step_type,step_name,status,
                               input_json,output_json,latency_ms,started_at,ended_at)
                           VALUES($1,$2,$3,$4,$5,$6,$7,$8,now(),now())""",
                        exec_id, i, step["type"], step["name"], step["status"],
                        step.get("input") or {}, step.get("output") or {}, step["latency_ms"])
        except Exception:  # noqa: BLE001
            logger.warning("Could not persist document-ask execution", exc_info=True)
            exec_id = None

    try:
        await record_usage(pool, user_email=user_email, agent=DOCUMENT_AGENT, provider=result.provider,
                           model=result.model, input_tokens=result.input_tokens,
                           output_tokens=result.output_tokens, latency_ms=latency, status="success")
    except Exception:  # noqa: BLE001
        logger.warning("Could not record document-ask usage", exc_info=True)

    notices: list[str] = [
        "General document Q&A — text extracted from the attachment (not employee/HRMS-specific).",
    ]
    if warning:
        notices.append(str(warning))
    if len(text) > MAX_CONTEXT_CHARS:
        notices.append(f"Only the first {MAX_CONTEXT_CHARS:,} characters of the document were sent to the model.")
    if result.fallback_reason:
        notices.append(f"Live LLM unavailable ({result.fallback_reason}); returned excerpt-based fallback.")

    out: dict[str, Any] = {
        "answer": result.text,
        "agent": DOCUMENT_AGENT,
        "sources": [{"title": filename, "source": "attachment"}],
        "usage": {"input_tokens": result.input_tokens, "output_tokens": result.output_tokens,
                  "total_tokens": total, "latency_ms": latency},
        "mode": result.mode,
        "provider": result.provider,
        "model": result.model,
        "embedding_mode": None,
        "notice": " ".join(notices) or None,
        "employee_code": None,
        "employee_resolved_from": None,
        "attachment": {
            "filename": filename,
            "extension": ext,
            "chars": len(text),
            "pages": (parsed.meta or {}).get("pages"),
            "parser": (parsed.meta or {}).get("parser"),
            "truncated": len(text) > MAX_CONTEXT_CHARS,
        },
        "steps": [
            {"name": s["name"], "type": s["type"], "status": s["status"], "latency_ms": s["latency_ms"],
             "input": s.get("input"), "output": s.get("output")}
            for s in steps
        ],
    }
    if exec_id is not None:
        out["execution_id"] = str(exec_id)
    return out
