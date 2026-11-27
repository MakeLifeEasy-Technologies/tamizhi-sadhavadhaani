"""A tiny Unicode character tokenizer for the first end-to-end experiment.

This is intentionally simple. For serious training, replace it with a trained
subword tokenizer while preserving the Tokenizer interface.
"""

import json
import unicodedata
from pathlib import Path
from typing import Sequence


class CharacterTokenizer:
    SPECIAL_TOKENS = ("<pad>", "<unk>", "<eos>")

    def __init__(self, vocabulary: list[str]) -> None:
        if vocabulary[: len(self.SPECIAL_TOKENS)] != list(self.SPECIAL_TOKENS):
            raise ValueError("Vocabulary must start with the required special tokens")
        if len(set(vocabulary)) != len(vocabulary):
            raise ValueError("Vocabulary entries must be unique")
        self._vocabulary = vocabulary
        self._token_to_id = {token: index for index, token in enumerate(vocabulary)}

    @classmethod
    def train(cls, texts: Sequence[str]) -> "CharacterTokenizer":
        """Build a character vocabulary from normalized training text only."""
        characters = sorted(
            {character for text in texts for character in unicodedata.normalize("NFC", text)}
            - set(cls.SPECIAL_TOKENS)
        )
        return cls([*cls.SPECIAL_TOKENS, *characters])

    @property
    def vocab_size(self) -> int:
        return len(self._vocabulary)

    @property
    def vocabulary(self) -> list[str]:
        """Return the exact vocabulary used to encode a checkpoint."""
        return self._vocabulary.copy()

    @property
    def eos_token_id(self) -> int:
        return self._token_to_id["<eos>"]

    def encode(self, text: str) -> list[int]:
        unknown_id = self._token_to_id["<unk>"]
        return [
            self._token_to_id.get(character, unknown_id)
            for character in unicodedata.normalize("NFC", text)
        ]

    def decode(self, token_ids: Sequence[int]) -> str:
        ignored = {"<pad>", "<eos>"}
        return "".join(
            token
            for token_id in token_ids
            if (token := self._vocabulary[token_id]) not in ignored and token != "<unk>"
        )

    def save(self, directory: str | Path) -> None:
        path = Path(directory)
        path.mkdir(parents=True, exist_ok=True)
        (path / "vocabulary.json").write_text(
            json.dumps(self._vocabulary, ensure_ascii=False, indent=2), encoding="utf-8"
        )

    @classmethod
    def load(cls, directory: str | Path) -> "CharacterTokenizer":
        vocabulary = json.loads((Path(directory) / "vocabulary.json").read_text(encoding="utf-8"))
        return cls(vocabulary)
