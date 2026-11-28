"""Optional LangChain agent helpers.

The core Tamizhi package does not require LangChain. Install the ``agents`` extra
to create tool-using agents from any LangChain-compatible chat model.
"""

from collections.abc import Sequence
from typing import Any


def create_agent(
    model: Any,
    tools: Sequence[Any],
    *,
    system_prompt: str | None = None,
) -> Any:
    """Build a LangChain agent graph for a chat model and its tools.

    The returned object follows LangGraph's compiled graph interface and can be
    called with ``invoke``/``stream``. ``model`` may be any chat model that
    supports tool calling; ``tools`` may be LangChain tools or decorated
    functions.
    """
    try:
        from langchain.agents import create_agent as langchain_create_agent
    except ImportError as error:
        raise RuntimeError(
            "Agent support requires the optional dependencies. Install with "
            "`python -m pip install -e '.[agents]'`."
        ) from error

    options: dict[str, Any] = {"model": model, "tools": list(tools)}
    if system_prompt is not None:
        options["system_prompt"] = system_prompt
    return langchain_create_agent(**options)
