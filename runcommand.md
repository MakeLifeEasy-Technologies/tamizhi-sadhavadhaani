# Run the Tamizhi local chat

The **Missing** label means this project does not yet contain training text. The chat message “No trained checkpoint yet” is expected until you add text and finish a training run. This checkout does not include a pretrained model or Tamil corpus.

## 1. Add a Tamil text file

Put a UTF-8 `.txt` file containing Tamil text in `data/processed/train.txt`. For example, copy a file you are allowed to use for training:

```bash
mkdir -p data/processed
cp /path/to/your/tamil-text.txt data/processed/train.txt
```

Replace `/path/to/your/tamil-text.txt` with the actual path to your file. You can also add PDF, DOCX, EPUB, HTML, or text books under `data/raw/books/`, then extract them with `python -m tamizhi_llm extract`; review the extracted text before training.

## 2. Start the web app

From the project folder, activate the virtual environment, install dependencies if needed, and start the server:

```bash
source .venv/bin/activate
python -m pip install -r requirements.txt
python -m pip install -e . --no-deps
```

Install the Python GGUF runtime with Metal acceleration on macOS, then download the model weights into this project:

```bash
python -m pip install cmake
CMAKE_ARGS="-DGGML_METAL=on" python -m pip install -e '.[local-llm]'
python -m tamizhi_llm download-model
```

The model file is about 5.03 GB and is saved as `models/Qwen3-8B-Q4_K_M.gguf` (ignored by Git). If CMake cannot find a compiler, install Apple's command line tools with `xcode-select --install`, then retry the inference package install.

Start the web app:

```bash
python -m tamizhi_llm serve
```

If `.venv` does not exist yet, create it first with `python -m venv .venv`. On Windows PowerShell, use `.venv\Scripts\Activate.ps1` to activate it.

## 3. Train, then chat

Open **http://127.0.0.1:8000**. Chat loads the local Qwen3 GGUF file in the Python process, streams responses, and saves conversation history under `data/conversations/`. It is instructed to handle Tamil, English, Tanglish, and transliteration requests. Select **Train model** for the separate next-character experiment; it does not fine-tune Qwen3. Stop the app with **Ctrl+C**.











/////
python -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python -m pip install -e . --no-deps
python -m tamizhi_llm serve



python -m pip install -r requirements.txt
ollama pull qwen3:8b
python -m tamizhi_llm serve


xcode-select -p
cmake --version

.venv/bin/python -m pip install cmake
CMAKE_ARGS="-DGGML_METAL=on" .venv/bin/python -m pip install -e '.[local-llm]'

.venv/bin/python -m pip install llama-cpp-python --extra-index-url https://abetlen.github.io/llama-cpp-python/whl/metal

.venv/bin/python -m tamizhi_llm download-model

.venv/bin/python -m tamizhi_llm serve



python -m pip install -e '.[web]'

python -m pip install -e '.[web]'