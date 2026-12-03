"""In-process chat inference for a locally stored GGUF model."""

import importlib.util
import os
from pathlib import Path
import re
import threading
from typing import Any, Iterator


class LocalGGUFChatClient:
    def __init__(self) -> None:
        self.model_path = Path(
            os.environ.get("TAMIZHI_MODEL_PATH", "models/Qwen3-8B-Q4_K_M.gguf")
        )
        self.context_length = int(os.environ.get("TAMIZHI_CONTEXT_LENGTH", "8192"))
        self.gpu_layers = int(os.environ.get("TAMIZHI_GPU_LAYERS", "-1"))
        self._load_lock = threading.Lock()
        self._generation_lock = threading.Lock()
        self._model: Any | None = None

    @property
    def model(self) -> str:
        return self.model_path.stem.replace("-", " ")

    def model_available(self) -> bool:
        if importlib.util.find_spec("llama_cpp") is None:
            return False
        try:
            with self.model_path.open("rb") as model_file:
                return model_file.read(4) == b"GGUF"
        except OSError:
            return False

    def _get_model(self) -> Any:
        if self._model is not None:
            return self._model
        with self._load_lock:
            if self._model is not None:
                return self._model
            try:
                from llama_cpp import Llama
            except ImportError as error:
                raise RuntimeError(
                    "Install local inference support with `python -m pip install -e '.[local-llm]'`."
                ) from error
            if not self.model_available():
                raise FileNotFoundError(
                    f"Model weights not found at {self.model_path}. Run `python -m tamizhi_llm download-model`."
                )
            self._model = Llama(
                model_path=str(self.model_path),
                n_ctx=self.context_length,
                n_gpu_layers=self.gpu_layers,
                verbose=False,
            )
        return self._model

    def stream(self, messages: list[dict[str, str]]) -> Iterator[str]:
        with self._generation_lock:
            model = self._get_model()
            chunks = model.create_chat_completion(
                messages=messages,
                stream=True,
                temperature=0.7,
                top_p=0.8,
                top_k=20,
                min_p=0.0,
                presence_penalty=1.5,
                max_tokens=1024,
            )
            response: list[str] = []
            for chunk in chunks:
                content = chunk.get("choices", [{}])[0].get("delta", {}).get("content")
                if content:
                    response.append(content)

            # Some Qwen builds include reasoning markers in their visible content.
            # Remove complete reasoning blocks and any stray markers before they reach
            # the browser or the conversation history.
            answer = re.sub(
                r"<think>.*?</think>", "", "".join(response), flags=re.IGNORECASE | re.DOTALL
            )
            answer = re.sub(r"</?think>", "", answer, flags=re.IGNORECASE).strip()
            if answer:
                yield answer
