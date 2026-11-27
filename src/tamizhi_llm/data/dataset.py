"""Dataset placeholders. Implement after choosing a tokenizer and text format."""

from pathlib import Path

import torch
from torch.utils.data import Dataset

from tamizhi_llm.tokenization.base import Tokenizer


class TokenBlockDataset(Dataset[tuple[torch.Tensor, torch.Tensor]]):
    """Fixed-length next-token examples from a one-dimensional token ID tensor."""

    def __init__(self, token_ids: torch.Tensor, context_length: int) -> None:
        if token_ids.ndim != 1:
            raise ValueError("token_ids must be a one-dimensional tensor")
        self.token_ids = token_ids
        self.context_length = context_length

    @classmethod
    def from_text_file(
        cls, path: str | Path, context_length: int, tokenizer: Tokenizer
    ) -> "TokenBlockDataset":
        """Encode a UTF-8 text corpus and use EOS between documents."""
        text = Path(path).read_text(encoding="utf-8")
        document_ids = [tokenizer.encode(document) for document in text.splitlines() if document]
        flattened: list[int] = []
        for document in document_ids:
            flattened.extend(document)
            flattened.append(tokenizer.eos_token_id)
        return cls(torch.tensor(flattened, dtype=torch.long), context_length)

    def __len__(self) -> int:
        return max(0, len(self.token_ids) - self.context_length)

    def __getitem__(self, index: int) -> tuple[torch.Tensor, torch.Tensor]:
        chunk = self.token_ids[index : index + self.context_length + 1]
        return chunk[:-1], chunk[1:]
