"""Chat completions with OpenAI / Ollama and graceful, labeled fallback."""
from __future__ import annotations

import logging
from dataclasses import dataclass
from functools import lru_cache

from app.core.config import LLM_PROVIDER_OLLAMA, LLM_PROVIDER_OPENAI, Settings, get_settings
from app.services.embeddings import MODE_DEMO, MODE_OLLAMA, MODE_OPENAI
from app.services.ollama_client import OllamaClient, OllamaUnavailable
from app.services.openai_client import OpenAIClient, OpenAIUnavailable

logger = logging.getLogger("hr_agent.llm")

DEMO_MODEL = "deterministic-demo"

# Used for attendance / leave / workforce tool answers (structured HRMS data).
HRMS_SYSTEM_PROMPT = (
    "You are an HRMS assistant. Answer only from supplied authorized HRMS or policy context. "
    "If context is insufficient, say so. Never invent employee or policy facts. "
    "Do not disclose other employees' personal data from the live HRMS database. "
    "When authorized context already contains the answer (for example headcount), state it directly. "
    "Do not claim you lack access, do not offer to check a dashboard later, and do not ask "
    "clarifying questions when the context is already enough. Keep answers concise."
)

# Used for knowledge-base RAG and attach-and-ask document Q&A (user-uploaded files).
DOCUMENT_SYSTEM_PROMPT = (
    "You are a document Q&A assistant for a knowledge platform. "
    "Answer using only the supplied document context (retrieved passages or extracted text). "
    "Uploaded resumes, profiles, policies, and other files in that context are authorized for this demo — "
    "summarize and answer from them freely. Do not refuse on privacy or 'HRMS access' grounds when "
    "the answer is present in the supplied context. "
    "When the user asks to summarize a person or document and the context contains that material, "
    "produce a clear summary from the passages — do not say the context is insufficient if relevant text is present. "
    "Only say you could not find the answer when the context truly has no related content. "
    "Never invent facts that are not in the context. Keep answers concise and factual."
)

# Backward-compatible alias (HRMS paths).
SYSTEM_PROMPT = HRMS_SYSTEM_PROMPT


@dataclass(frozen=True)
class LLMResult:
    text: str
    mode: str  # "openai" | "ollama" | "demo-fallback"
    provider: str
    model: str
    input_tokens: int
    output_tokens: int
    fallback_reason: str | None = None


def estimate_tokens(text: str) -> int:
    return max(1, len(text) // 4)


class LLMService:
    def __init__(self, settings: Settings):
        self._settings = settings
        self.client = OpenAIClient(settings, "chat")
        self.ollama = OllamaClient(settings)
        self.model = settings.openai_model

    @property
    def openai_configured(self) -> bool:
        return self.client.configured

    @property
    def openai_available(self) -> bool:
        return self.client.available

    @property
    def ollama_enabled(self) -> bool:
        return self.ollama.enabled

    @property
    def live_mode(self) -> str | None:
        """Best-effort current live chat mode without probing the network."""
        pref = self._settings.provider_preference
        if pref == LLM_PROVIDER_OLLAMA and self.ollama_enabled:
            return MODE_OLLAMA if not self.ollama.last_error else None
        if pref == LLM_PROVIDER_OPENAI:
            return MODE_OPENAI if self.openai_available else None
        if self.openai_available:
            return MODE_OPENAI
        if self.ollama_enabled and not self.ollama.last_error:
            return MODE_OLLAMA
        return None

    @property
    def last_error(self) -> str | None:
        return self.client.last_error or self.ollama.last_error

    def _live_order(self) -> list[str]:
        pref = self._settings.provider_preference
        if pref == LLM_PROVIDER_OLLAMA:
            return [MODE_OLLAMA]
        if pref == LLM_PROVIDER_OPENAI:
            return [MODE_OPENAI]
        if self.openai_configured:
            return [MODE_OPENAI, MODE_OLLAMA]
        return [MODE_OLLAMA, MODE_OPENAI]

    async def complete(
        self,
        question: str,
        context_answer: str,
        history: list[dict[str, str]] | None = None,
        *,
        system_prompt: str | None = None,
    ) -> LLMResult:
        """Polish `context_answer` with a live LLM; on failure return it unchanged, labeled demo-fallback."""
        fallback_tokens_in = estimate_tokens(question)
        reasons: list[str] = []
        prior = ""
        if history:
            bits = []
            for turn in history[-6:]:
                role = (turn.get("role") or "user").strip()
                content = (turn.get("content") or "").strip()
                if content:
                    bits.append(f"{role}: {content}")
            if bits:
                prior = "Conversation so far:\n" + "\n".join(bits) + "\n\n"
        prompt = (system_prompt or HRMS_SYSTEM_PROMPT).strip() or HRMS_SYSTEM_PROMPT
        context_label = (
            "Document context (use this as the source of truth)"
            if prompt == DOCUMENT_SYSTEM_PROMPT
            else "Authorized context (use this as the source of truth)"
        )
        user_content = (
            f"{prior}Current question: {question}\n"
            f"{context_label}:\n{context_answer}"
        )
        messages = [
            {"role": "system", "content": prompt},
            {"role": "user", "content": user_content},
        ]

        for provider in self._live_order():
            try:
                if provider == MODE_OPENAI:
                    if not self.client.configured:
                        reasons.append("OPENAI_API_KEY is not configured")
                        continue
                    data = await self.client.post(
                        "/chat/completions",
                        {"model": self.model, "messages": messages},
                        timeout=self._settings.openai_chat_timeout,
                        attempts=self._settings.openai_chat_attempts,
                    )
                    text = data["choices"][0]["message"]["content"] or context_answer
                    usage = data.get("usage") or {}
                    return LLMResult(
                        text=text, mode=MODE_OPENAI, provider="openai", model=self.model,
                        input_tokens=int(usage.get("prompt_tokens", fallback_tokens_in)),
                        output_tokens=int(usage.get("completion_tokens", estimate_tokens(text))),
                    )
                if provider == MODE_OLLAMA:
                    if not self.ollama.enabled:
                        reasons.append("Ollama is disabled")
                        continue
                    data = await self.ollama.chat(messages)
                    text = data["content"] or context_answer
                    prompt_tokens = int(data.get("prompt_eval_count") or fallback_tokens_in)
                    out_tokens = int(data.get("eval_count") or estimate_tokens(text))
                    return LLMResult(
                        text=text, mode=MODE_OLLAMA, provider="ollama",
                        model=data.get("model") or self._settings.ollama_chat_model,
                        input_tokens=prompt_tokens, output_tokens=out_tokens,
                    )
            except OpenAIUnavailable as exc:
                reasons.append(exc.reason)
            except OllamaUnavailable as exc:
                reasons.append(exc.reason)
            except (KeyError, IndexError, TypeError):
                reasons.append(f"Unexpected {provider} chat response shape")
            except Exception as exc:  # noqa: BLE001
                logger.exception("Unexpected chat completion failure (%s)", provider)
                reasons.append(type(exc).__name__)

        reason = "; ".join(dict.fromkeys(reasons)) if reasons else "No live chat provider available"
        logger.warning("Chat falling back to deterministic answer: %s", reason)
        return LLMResult(
            text=context_answer, mode=MODE_DEMO, provider=MODE_DEMO, model=DEMO_MODEL,
            input_tokens=fallback_tokens_in, output_tokens=estimate_tokens(context_answer),
            fallback_reason=reason,
        )


@lru_cache
def get_llm_service() -> LLMService:
    return LLMService(get_settings())
