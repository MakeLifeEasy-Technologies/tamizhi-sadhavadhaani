#!/bin/sh
set -eu

if [ "$#" -ne 3 ]; then
  echo "Usage: scripts/render_local_lyric_video.sh song.mp3 lyrics.srt output.mp4" >&2
  exit 2
fi

AUDIO=$1
CAPTIONS=$2
OUTPUT=$3
for file in "$AUDIO" "$CAPTIONS"; do
  if [ ! -f "$file" ]; then
    echo "File not found: $file" >&2
    exit 2
  fi
done
if ! command -v ffmpeg >/dev/null 2>&1; then
  echo "FFmpeg is required. Install it locally with: brew install ffmpeg" >&2
  exit 2
fi

mkdir -p "$(dirname "$OUTPUT")"
ffmpeg -hide_banner -y \
  -f lavfi -i "color=c=0x10182a:s=1920x1080:r=30" \
  -i "$AUDIO" \
  -vf "subtitles='$CAPTIONS':force_style='FontSize=46,Outline=2,Shadow=0,Alignment=2,MarginV=72'" \
  -c:v libx264 -preset medium -tune stillimage -crf 18 -pix_fmt yuv420p \
  -c:a aac -b:a 320k -shortest -movflags +faststart "$OUTPUT"
