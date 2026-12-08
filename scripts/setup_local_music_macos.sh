#!/bin/sh
set -eu

# Bootstrap the official local ACE-Step runtime on Apple Silicon. Model files are
# intentionally stored outside this project; this script refuses to proceed if
# the machine lacks the documented model space plus setup headroom.

PROJECT_ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
ACESTEP_HOME=${ACESTEP_HOME:-"$HOME/ACE-Step-1.5"}
MIN_FREE_GIB=${MIN_FREE_GIB:-20}

if [ "$(uname -s)" != "Darwin" ] || [ "$(uname -m)" != "arm64" ]; then
  echo "This setup script is for Apple Silicon macOS." >&2
  exit 2
fi
if ! command -v uv >/dev/null 2>&1; then
  echo "Install uv first: https://docs.astral.sh/uv/getting-started/installation/" >&2
  exit 2
fi
if ! command -v git >/dev/null 2>&1; then
  echo "Install Git first (for example, run xcode-select --install)." >&2
  exit 2
fi
if ! command -v python3.12 >/dev/null 2>&1; then
  echo "ACE-Step currently documents Python 3.11–3.12. Install Python 3.12 first." >&2
  exit 2
fi

SPACE_TARGET=$ACESTEP_HOME
while [ ! -d "$SPACE_TARGET" ]; do
  SPACE_TARGET=$(dirname "$SPACE_TARGET")
done
FREE_BYTES=$(python3.12 -c 'import shutil,sys; print(shutil.disk_usage(sys.argv[1]).free)' "$SPACE_TARGET")
MIN_BYTES=$((MIN_FREE_GIB * 1024 * 1024 * 1024))
if [ "$FREE_BYTES" -lt "$MIN_BYTES" ]; then
  FREE_GIB=$(python3.12 -c 'print(round(int(__import__("sys").argv[1]) / (1024**3), 1))' "$FREE_BYTES")
  echo "Only ${FREE_GIB} GiB is free; local music setup requires at least ${MIN_FREE_GIB} GiB." >&2
  echo "Free disk space, then rerun this script. No files were downloaded." >&2
  exit 2
fi

if [ -e "$ACESTEP_HOME" ] && [ ! -d "$ACESTEP_HOME/.git" ]; then
  echo "ACESTEP_HOME exists but is not an ACE-Step Git checkout: $ACESTEP_HOME" >&2
  exit 2
fi
if [ ! -d "$ACESTEP_HOME/.git" ]; then
  git clone https://github.com/ACE-Music/ACE-Step-1.5.git "$ACESTEP_HOME"
fi

cd "$ACESTEP_HOME"
mkdir -p "$ACESTEP_HOME/.cache/huggingface" "$ACESTEP_HOME/.cache/uv"
export HF_HOME="$ACESTEP_HOME/.cache/huggingface"
export UV_CACHE_DIR="$ACESTEP_HOME/.cache/uv"
export UV_LINK_MODE=copy
uv sync --python 3.12
uv run acestep-download
cat <<EOF

Runtime installed in: $ACESTEP_HOME
Project bridge:       $PROJECT_ROOT/scripts/local_song.py

Next:
  1. Set HOST=127.0.0.1, PORT=8001, CHECK_UPDATE=false, and
     ACESTEP_LM_BACKEND=mlx in $ACESTEP_HOME/.env (create it from .env.example).
  2. Start the local API: $PROJECT_ROOT/scripts/start_local_music_macos.sh
  4. From the project, run: python3.12 scripts/local_song.py --help

The first setup needs internet access for source, packages, and model weights.
After the weights are cached, generation requests go only to 127.0.0.1.
EOF
