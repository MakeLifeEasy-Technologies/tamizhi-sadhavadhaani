#!/usr/bin/env python3
"""Generate Tamil song takes through a loopback-only ACE-Step server.

The model server and all uploaded reference audio must remain on this computer.
This client deliberately refuses non-loopback API URLs.
"""

from __future__ import annotations

import argparse
import json
import mimetypes
import re
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode, urljoin, urlparse
from urllib.request import Request, urlopen
from uuid import uuid4


PROJECT_ROOT = Path(__file__).resolve().parents[1]
ALLOWED_REFERENCE_SUFFIXES = {".mp3", ".wav", ".flac", ".m4a", ".ogg", ".opus", ".aac"}


class LocalMusicError(RuntimeError):
    pass


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Generate one local Tamil song take per supplied reference audio file."
    )
    parser.add_argument("--prompt", required=True, help="Original musical direction and mood")
    lyrics = parser.add_mutually_exclusive_group(required=True)
    lyrics.add_argument("--lyrics-file", type=Path, help="UTF-8 Tamil lyrics")
    lyrics.add_argument(
        "--auto-lyrics", action="store_true",
        help="Ask the local ACE-Step language model to write lyrics from --prompt",
    )
    parser.add_argument(
        "--reference", action="append", type=Path, default=[],
        help="Local style/timbre reference. Repeat for separate reference-based takes.",
    )
    parser.add_argument("--language", default="ta", help="ACE-Step vocal language code (default: ta)")
    parser.add_argument("--duration", type=float, default=210, help="Target seconds, from 10 to 600")
    parser.add_argument("--api", default="http://127.0.0.1:8001", help="Local ACE-Step API")
    parser.add_argument("--output-dir", type=Path, default=PROJECT_ROOT / "outputs/local_songs")
    parser.add_argument("--poll-seconds", type=float, default=5)
    parser.add_argument("--timeout-seconds", type=float, default=1800)
    return parser.parse_args()


def local_api_base(value: str) -> str:
    parsed = urlparse(value)
    if parsed.scheme != "http" or parsed.hostname not in {"localhost", "127.0.0.1", "::1"}:
        raise LocalMusicError("The API must use http://localhost, 127.0.0.1, or ::1 only.")
    if parsed.username or parsed.password or parsed.query or parsed.fragment:
        raise LocalMusicError("The API URL cannot contain credentials, query parameters, or a fragment.")
    return value.rstrip("/")


def request_json(base: str, route: str, payload: dict | None = None, timeout: float = 30) -> dict:
    body = None if payload is None else json.dumps(payload, ensure_ascii=False).encode("utf-8")
    headers = {"Accept": "application/json"}
    if body is not None:
        headers["Content-Type"] = "application/json; charset=utf-8"
    request = Request(f"{base}{route}", data=body, headers=headers)
    try:
        with urlopen(request, timeout=timeout) as response:
            result = json.loads(response.read().decode("utf-8"))
    except (HTTPError, URLError, TimeoutError, json.JSONDecodeError) as error:
        raise LocalMusicError(f"Local API request to {route} failed: {error}") from error
    if not isinstance(result, dict) or result.get("code", 200) != 200:
        raise LocalMusicError(f"Local API returned an error for {route}: {result}")
    return result


def multipart_request(base: str, fields: dict[str, str], file_path: Path) -> dict:
    boundary = f"----TamizhiLocalSong{uuid4().hex}"
    chunks: list[bytes] = []
    for name, value in fields.items():
        chunks.extend([
            f"--{boundary}\r\n".encode(),
            f'Content-Disposition: form-data; name="{name}"\r\n\r\n'.encode(),
            value.encode("utf-8"),
            b"\r\n",
        ])
    content_type = mimetypes.guess_type(file_path.name)[0] or "application/octet-stream"
    chunks.extend([
        f"--{boundary}\r\n".encode(),
        (
            f'Content-Disposition: form-data; name="reference_audio"; '
            f'filename="{file_path.name}"\r\n'
        ).encode("utf-8"),
        f"Content-Type: {content_type}\r\n\r\n".encode(),
        file_path.read_bytes(),
        b"\r\n",
        f"--{boundary}--\r\n".encode(),
    ])
    request = Request(
        f"{base}/release_task",
        data=b"".join(chunks),
        headers={"Content-Type": f"multipart/form-data; boundary={boundary}", "Accept": "application/json"},
    )
    try:
        with urlopen(request, timeout=60) as response:
            result = json.loads(response.read().decode("utf-8"))
    except (HTTPError, URLError, TimeoutError, json.JSONDecodeError) as error:
        raise LocalMusicError(f"Could not submit the local generation task: {error}") from error
    if not isinstance(result, dict) or result.get("code", 200) != 200:
        raise LocalMusicError(f"Local API rejected the generation task: {result}")
    return result


def unwrap(response: dict):
    if response.get("error"):
        raise LocalMusicError(str(response["error"]))
    return response.get("data")


def slug(value: str) -> str:
    value = re.sub(r"[^a-zA-Z0-9_-]+", "-", value).strip("-").lower()
    return value[:48] or "tamil-song"


def wait_for_task(base: str, task_id: str, interval: float, timeout: float) -> list[dict]:
    started = time.monotonic()
    while time.monotonic() - started < timeout:
        data = unwrap(request_json(base, "/query_result", {"task_id_list": [task_id]}))
        if not data:
            raise LocalMusicError(f"Local API returned no status for task {task_id}.")
        row = data[0] if isinstance(data, list) else data
        status = int(row.get("status", 0))
        if status == 1:
            result = row.get("result", "[]")
            if isinstance(result, str):
                result = json.loads(result)
            if isinstance(result, dict):
                result = [result]
            return result
        if status == 2:
            raise LocalMusicError(f"Local generation failed: {row.get('result', row)}")
        print(f"Generation running locally for {int(time.monotonic() - started)}s…", flush=True)
        time.sleep(interval)
    raise LocalMusicError(f"Timed out waiting for local task {task_id}; the server may still be running it.")


def save_result(base: str, row: dict, destination: Path) -> None:
    file_url = row.get("file")
    if not isinstance(file_url, str):
        raise LocalMusicError("The local server completed without returning an audio file path.")
    url = urljoin(f"{base}/", file_url)
    parsed = urlparse(url)
    if parsed.scheme != "http" or parsed.hostname not in {"localhost", "127.0.0.1", "::1"}:
        raise LocalMusicError("The local server returned a non-loopback audio URL; refusing to fetch it.")
    try:
        with urlopen(url, timeout=120) as response:
            data = response.read()
    except (HTTPError, URLError, TimeoutError) as error:
        raise LocalMusicError(f"Could not download the generated audio from the local server: {error}") from error
    if not data:
        raise LocalMusicError("The local server returned an empty audio file.")
    destination.write_bytes(data)


def main() -> int:
    args = parse_args()
    try:
        base = local_api_base(args.api)
        lyrics_text = ""
        if args.lyrics_file is not None:
            lyrics_path = args.lyrics_file.expanduser().resolve()
            if not lyrics_path.is_file():
                raise LocalMusicError(f"Lyrics file not found: {lyrics_path}")
            lyrics_text = lyrics_path.read_text(encoding="utf-8").strip()
            if not lyrics_text:
                raise LocalMusicError("The lyrics file is empty.")
        if not 10 <= args.duration <= 600:
            raise LocalMusicError("Duration must be between 10 and 600 seconds.")
        references = [path.expanduser().resolve() for path in args.reference]
        for reference in references:
            if not reference.is_file() or reference.suffix.lower() not in ALLOWED_REFERENCE_SUFFIXES:
                raise LocalMusicError(f"Unsupported or missing reference audio: {reference}")
        unwrap(request_json(base, "/health"))
        args.output_dir.mkdir(parents=True, exist_ok=True)
        take_sources: list[Path | None] = references or [None]
        for index, reference in enumerate(take_sources, start=1):
            fields = {
                "prompt": args.prompt,
                "task_type": "text2music",
                "vocal_language": args.language,
                "audio_format": "mp3",
                "audio_duration": str(args.duration),
                "thinking": "true",
            }
            if args.auto_lyrics:
                fields["sample_mode"] = "true"
                fields["sample_query"] = args.prompt
            else:
                fields["lyrics"] = lyrics_text
            if reference is None:
                response = request_json(base, "/release_task", fields)
                source_name = "no-reference"
            else:
                response = multipart_request(base, fields, reference)
                source_name = slug(reference.stem)
            submitted = unwrap(response)
            task_id = submitted.get("task_id") if isinstance(submitted, dict) else None
            if not task_id:
                raise LocalMusicError(f"Local API returned no task_id: {submitted}")
            print(f"Take {index}/{len(take_sources)} submitted to local ACE-Step ({source_name}).")
            generated = wait_for_task(base, str(task_id), args.poll_seconds, args.timeout_seconds)
            if not generated:
                raise LocalMusicError(f"Task {task_id} succeeded but returned no audio result.")
            stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
            stem = f"{stamp}_{index:02d}_{source_name}"
            audio_path = args.output_dir / f"{stem}.mp3"
            save_result(base, generated[0], audio_path)
            final_lyrics = lyrics_text or str(generated[0].get("lyrics", "")).strip()
            if final_lyrics:
                (args.output_dir / f"{stem}.lyrics.txt").write_text(
                    final_lyrics + "\n", encoding="utf-8"
                )
            manifest = {
                "created_at": datetime.now(timezone.utc).isoformat(),
                "engine": "ACE-Step 1.5 local API",
                "task_id": str(task_id),
                "audio_file": audio_path.name,
                "lyrics_file": f"{stem}.lyrics.txt" if final_lyrics else None,
                "reference_audio": str(reference) if reference else None,
                "prompt": args.prompt,
                "language": args.language,
                "requested_duration_seconds": args.duration,
                "server_metadata": generated[0].get("metas", {}),
            }
            (args.output_dir / f"{stem}.json").write_text(
                json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
            )
            print(f"Saved {audio_path}")
        return 0
    except (LocalMusicError, OSError, ValueError, KeyError, json.JSONDecodeError) as error:
        print(f"local-song: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
