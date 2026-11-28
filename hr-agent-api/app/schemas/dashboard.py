from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel

from app.schemas.common import ProviderInfo


class Kpis(BaseModel):
    knowledge_bases: int
    documents: int
    indexed_documents: int
    vector_records: int
    chunks: int = 0
    agents: int
    active_agents: int
    total_executions: int
    successful_executions: int
    failed_executions: int
    tokens_consumed: int
    estimated_cost: float
    employees: int
    attendance_records: int


class ExecutionPoint(BaseModel):
    date: str
    count: int


class TokenPoint(BaseModel):
    date: str
    tokens: int


class ModelUsage(BaseModel):
    model: str
    provider: str | None = None
    tokens: int
    requests: int


class SuccessFailure(BaseModel):
    success: int
    failure: int


class Latency(BaseModel):
    avg_ms: float | None
    p50_ms: float | None
    p95_ms: float | None


class Charts(BaseModel):
    executions_over_time: list[ExecutionPoint]
    tokens_over_time: list[TokenPoint]
    model_usage: list[ModelUsage]
    success_failure: SuccessFailure
    latency: Latency


class RecentExecution(BaseModel):
    id: int
    user_email: str | None
    agent_name: str | None
    provider: str | None
    model: str | None
    input_tokens: int
    output_tokens: int
    total_tokens: int
    estimated_cost: float
    latency_ms: int
    status: str | None
    created_at: datetime | None


class Recent(BaseModel):
    executions: list[RecentExecution]
    documents: list[dict] = []
    ingestion_failures: list[dict] = []
    mcp_calls: list[dict] = []


class DashboardResponse(BaseModel):
    kpis: Kpis
    charts: Charts
    recent: Recent
    provider: ProviderInfo
