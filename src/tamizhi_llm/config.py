"""Load and validate the small JSON configuration used by the starter CLI."""

from dataclasses import dataclass
import json
from pathlib import Path
from typing import Any


@dataclass(frozen=True)
class ModelConfig:
    vocab_size: int = 16_000
    context_length: int = 256
    embedding_dim: int = 256
    num_layers: int = 4
    num_heads: int = 4
    dropout: float = 0.1


@dataclass(frozen=True)
class TrainingConfig:
    batch_size: int = 16
    learning_rate: float = 3e-4
    weight_decay: float = 0.1
    max_steps: int = 1_000
    seed: int = 42
    device: str = "auto"


@dataclass(frozen=True)
class DataConfig:
    train_path: str = "data/processed/train.txt"
    validation_path: str = "data/processed/validation.txt"


@dataclass(frozen=True)
class AppConfig:
    model: ModelConfig = ModelConfig()
    training: TrainingConfig = TrainingConfig()
    data: DataConfig = DataConfig()

    @classmethod
    def from_file(cls, path: str | Path) -> "AppConfig":
        """Read JSON configuration, filling omitted values with beginner defaults."""
        with Path(path).open(encoding="utf-8") as config_file:
            raw: dict[str, Any] = json.load(config_file)
        return cls(
            model=ModelConfig(**raw.get("model", {})),
            training=TrainingConfig(**raw.get("training", {})),
            data=DataConfig(**raw.get("data", {})),
        )
