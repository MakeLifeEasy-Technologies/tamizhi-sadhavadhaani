"""Small command line for exploring the starter project."""

import argparse
from pathlib import Path

from tamizhi_llm.config import AppConfig
from tamizhi_llm.data.documents import extract_documents, split_corpus
from tamizhi_llm.tokenization.character import CharacterTokenizer
from tamizhi_llm.training.trainer import train
from tamizhi_llm.utils.device import get_device


def main() -> None:
    parser = argparse.ArgumentParser(description="Tamil language model starter")
    parser.add_argument("--config", default="configs/small.json", help="Path to a JSON config")
    parser.add_argument(
        "--show-config", action="store_true", help="Load the config and print the selected device"
    )
    commands = parser.add_subparsers(dest="command")
    tokenizer_parser = commands.add_parser("train-tokenizer", help="Build the starter character vocabulary")
    tokenizer_parser.add_argument("--text", default="data/processed/train.txt")
    tokenizer_parser.add_argument("--output", default="outputs/tokenizer")
    extract_parser = commands.add_parser("extract", help="Extract text from common document formats")
    extract_parser.add_argument("--input", default="data/raw/books")
    extract_parser.add_argument("--output", default="data/interim/corpus.txt")
    extract_parser.add_argument("--append", action="store_true", help="Append to existing corpus")
    extract_parser.add_argument("--overwrite", action="store_true", help="Replace existing corpus")
    split_parser = commands.add_parser("split-data", help="Split extracted books into train and validation")
    split_parser.add_argument("--input", default="data/interim/corpus.txt")
    split_parser.add_argument("--output-dir", default="data/processed")
    split_parser.add_argument("--validation-ratio", type=float, default=0.05)
    split_parser.add_argument("--seed", type=int, default=42)
    split_parser.add_argument("--overwrite", action="store_true", help="Replace existing split files")
    train_parser = commands.add_parser("train", help="Train the small decoder model")
    train_parser.add_argument("--tokenizer", default="outputs/tokenizer")
    train_parser.add_argument("--steps", type=int, help="Override max_steps for a short run")
    commands.add_parser("serve", help="Open the local chat and training web interface")
    download_parser = commands.add_parser(
        "download-model", help="Download the default local chat model into the project"
    )
    download_parser.add_argument("--directory", default="models", help="Folder for the model file")
    args = parser.parse_args()

    if args.command == "extract":
        try:
            count, skipped = extract_documents(
                args.input, args.output, append=args.append, overwrite=args.overwrite
            )
        except (FileNotFoundError, FileExistsError, ValueError, RuntimeError) as error:
            parser.error(str(error))
        print(f"Extracted {count} sections to {args.output}; review and clean before training.")
        if skipped:
            print("Skipped unsupported files: " + ", ".join(skipped))
    elif args.command == "split-data":
        try:
            train_path, validation_path = split_corpus(
                args.input,
                args.output_dir,
                validation_ratio=args.validation_ratio,
                seed=args.seed,
                overwrite=args.overwrite,
            )
        except (FileNotFoundError, FileExistsError, ValueError) as error:
            parser.error(str(error))
        print(f"Wrote {train_path} and {validation_path}")
    elif args.command == "train-tokenizer":
        text_path = Path(args.text)
        texts = [line for line in text_path.read_text(encoding="utf-8").splitlines() if line]
        if not texts:
            parser.error(f"No text lines found in {text_path}")
        tokenizer = CharacterTokenizer.train(texts)
        tokenizer.save(args.output)
        print(f"Saved character tokenizer ({tokenizer.vocab_size} tokens) to {args.output}")
    elif args.command == "train":
        config = AppConfig.from_file(args.config)
        tokenizer = CharacterTokenizer.load(args.tokenizer)
        checkpoint = train(config, tokenizer, args.steps)
        print(f"Saved checkpoint to {checkpoint}")
    elif args.command == "download-model":
        try:
            from huggingface_hub import hf_hub_download
        except ImportError:
            parser.error("Install model download support with: python -m pip install -e '.[local-llm]'")
        downloaded_path = Path(hf_hub_download(
            repo_id="Qwen/Qwen3-8B-GGUF",
            filename="Qwen3-8B-Q4_K_M.gguf",
            local_dir=args.directory,
        ))
        model_path = downloaded_path.with_name("tamizhi-local.gguf")
        if downloaded_path != model_path:
            downloaded_path.replace(model_path)
        print(f"Downloaded local chat model to {model_path}")
    elif args.command == "serve":
        from tamizhi_llm.web.server import run

        run()
    elif args.show_config:
        config_path = Path(args.config)
        config = AppConfig.from_file(config_path)
        print(f"Loaded {config_path}")
        print(f"Model: {config.model}")
        print(f"Training: {config.training}")
        print(f"Device: {get_device(config.training.device)}")
        print("Next: prepare text, train a tokenizer, and start a small training run.")
    else:
        parser.print_help()


if __name__ == "__main__":
    main()
