from __future__ import annotations

from pydantic import BaseModel, Field


class ChatTurn(BaseModel):
    role: str  # "user" | "assistant"
    content: str


class Question(BaseModel):
    question: str
    employee_code: str | None = None  # optional; EMP#### / email in the question also work
    user_email: str = "employee@demo.local"
    history: list[ChatTurn] = Field(default_factory=list)  # prior turns for follow-ups


ChatRequest = Question


class KnowledgeSearchRequest(BaseModel):
    question: str
    limit: int = Field(default=3, ge=1, le=20)
    # Accepted for backwards compatibility with the old shared Question model.
    employee_code: str | None = None
    user_email: str | None = None


class ChatSource(BaseModel):
    title: str
    source: str


class ChatUsage(BaseModel):
    input_tokens: int
    output_tokens: int
    total_tokens: int
    latency_ms: int


class ChatResponse(BaseModel):
    answer: str
    agent: str
    sources: list[ChatSource]
    usage: ChatUsage
    mode: str  # "openai" | "ollama" | "demo-fallback"
    provider: str
    model: str
    embedding_mode: str | None = None  # set when the answer used knowledge search
    notice: str | None = None  # human-readable explanation when running in fallback mode
    employee_code: str | None = None
    employee_resolved_from: str | None = None
    attachment: dict | None = None
    intent: str | None = None
