"""Small interface to keep model and data code independent of tokenizer choice."""

from pathlib import Path
from typing import Protocol, Sequence


class Tokenizer(Protocol):
    @property
    def vocab_size(self) -> int: ...

    @property
    def eos_token_id(self) -> int: ...

    def encode(self, text: str) -> list[int]: ...

    def decode(self, token_ids: Sequence[int]) -> str: ...

    def save(self, directory: str | Path) -> None: ...
