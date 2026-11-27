#!/bin/sh
set -eu

URL_LIST=${1:-data/raw/web_urls.txt}
OUTPUT_DIR=${2:-data/raw/web_pages}

if [ ! -f "$URL_LIST" ]; then
    printf 'URL list not found: %s\n' "$URL_LIST" >&2
    printf 'Copy data/raw/web_urls.example.txt to data/raw/web_urls.txt and add article URLs.\n' >&2
    exit 1
fi

mkdir -p "$OUTPUT_DIR"
count=0
while IFS= read -r url || [ -n "$url" ]; do
    case "$url" in
        ''|'#'*) continue ;;
        http://*|https://*) ;;
        *) printf 'Skipping non-http(s) URL: %s\n' "$url" >&2; continue ;;
    esac

    count=$((count + 1))
    destination=$(printf '%s/page-%04d.html' "$OUTPUT_DIR" "$count")
    printf 'Downloading %s\n' "$url"
    if ! curl --fail --location --silent --show-error \
        --max-time 45 --max-filesize 20000000 --retry 2 \
        --user-agent 'TamizhiLLMResearch/0.1' \
        --output "$destination" "$url"; then
        rm -f "$destination"
        printf 'Failed: %s\n' "$url" >&2
    fi
    sleep 2
done < "$URL_LIST"

printf 'Downloaded pages to %s\n' "$OUTPUT_DIR"
