#!/bin/sh
set -eu

ACESTEP_HOME=${ACESTEP_HOME:-"$HOME/ACE-Step-1.5"}
if [ ! -x "$ACESTEP_HOME/start_api_server_macos.sh" ]; then
  echo "ACE-Step local API launcher not found under: $ACESTEP_HOME" >&2
  echo "Run scripts/setup_local_music_macos.sh first." >&2
  exit 2
fi

export HF_HOME="$ACESTEP_HOME/.cache/huggingface"
export UV_CACHE_DIR="$ACESTEP_HOME/.cache/uv"
export UV_LINK_MODE=copy
export HOST=127.0.0.1
export PORT=8001
export CHECK_UPDATE=false
export ACESTEP_LM_BACKEND=mlx

cd "$ACESTEP_HOME"
exec ./start_api_server_macos.sh
