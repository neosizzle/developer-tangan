"""The ONLY place that talks to the LLM. Everything goes through `LLM.structured(schema, system, user)`,
which returns a validated Pydantic object. Backed by LangChain's ChatOllama with JSON-schema structured
output; tests swap in a fake that implements the same protocol."""

import logging
from typing import Protocol, TypeVar

import httpx
import ollama
from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, SystemMessage
from langchain_ollama import ChatOllama
from pydantic import BaseModel

from app.config import Settings

log = logging.getLogger(__name__)
T = TypeVar("T", bound=BaseModel)


class LLMError(RuntimeError):
    pass


class LLM(Protocol):
    async def structured(self, schema: type[T], system: str, user: str) -> T: ...


class OllamaLLM:
    def __init__(self, settings: Settings, retries: int = 1):
        self.settings = settings
        self.retries = retries
        self.chat = ChatOllama(
            model=settings.ollama_model,
            base_url=settings.ollama_host,
            temperature=0.2,
            num_ctx=settings.ollama_num_ctx,
            client_kwargs={"timeout": settings.ollama_timeout},
        )

    async def structured(self, schema: type[T], system: str, user: str) -> T:
        runnable = self.chat.with_structured_output(schema, method="json_schema", include_raw=True)
        messages: list[BaseMessage] = [SystemMessage(system), HumanMessage(user)]
        last_error: Exception | None = None
        for attempt in range(self.retries + 1):
            try:
                out = await runnable.ainvoke(messages)
            except (httpx.ConnectError, ConnectionError) as exc:
                raise LLMError(
                    f"Ollama is not reachable at {self.settings.ollama_host}. Start it with `ollama serve`."
                ) from exc
            except ollama.ResponseError as exc:
                hint = f" Run `ollama pull {self.settings.ollama_model}`." if exc.status_code == 404 else ""
                raise LLMError(f"Ollama error: {exc.error}.{hint}") from exc
            parsed, error = out.get("parsed"), out.get("parsing_error")
            if parsed is not None and error is None:
                return parsed if isinstance(parsed, schema) else schema.model_validate(parsed)
            last_error = error or ValueError("empty response")
            log.warning("LLM output failed %s validation (attempt %d): %s", schema.__name__, attempt + 1, last_error)
            raw = out.get("raw")
            if isinstance(raw, AIMessage):
                messages = [*messages, raw]
            messages = [
                *messages,
                HumanMessage(
                    f"That output was invalid ({last_error}). Reply again with only valid JSON for the schema."
                ),
            ]
        raise LLMError(f"LLM did not return a valid {schema.__name__}: {last_error}")


async def ollama_status(settings: Settings) -> dict:
    """Reachability and whether the configured model is pulled."""
    try:
        async with httpx.AsyncClient(timeout=5) as client:
            response = await client.get(f"{settings.ollama_host}/api/tags")
            response.raise_for_status()
    except (httpx.HTTPError, ValueError):
        return {"reachable": False, "model": settings.ollama_model, "model_pulled": False}
    names = {model.get("name", "") for model in response.json().get("models", [])}
    wanted = settings.ollama_model
    pulled = wanted in names or f"{wanted}:latest" in names
    return {"reachable": True, "model": wanted, "model_pulled": pulled}
