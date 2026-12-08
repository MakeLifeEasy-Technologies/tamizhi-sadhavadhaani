# Local Tamil Music Studio
deactivate 2>/dev/null

source "/Volumes/AAOS_LAB/ACE-Step-1.5/.venv/bin/activate"


This workflow runs song generation on the Mac through ACE-Step 1.5's local API.
The project bridge only accepts loopback API addresses, uploads reference files to
that local process, and saves the generated MP3 and sidecars under `outputs/`.
No PixVerse, hosted inference endpoint, or external API key is used.

## Machine fit

The current machine is an Apple M1 MacBook Air with 16 GB unified memory. ACE-Step
documents support for Apple Silicon through MLX and recommends about 10 GB for its
core models. The internal disk is nearly full, so use the mounted USB drive for the
checkout, packages, cache, and generated songs. The drive is mounted as
`/Volumes/AAOS_LAB` and had 53 GiB free at inspection.

The initial setup needs internet access to obtain ACE-Step source, Python packages,
and model weights. Once cached, you can disable update checks and use generation
fully offline. The API server must bind to `127.0.0.1`; do not change it to
`0.0.0.0` for this private workflow.

## Install and start the local engine

```bash
ACESTEP_HOME="/Volumes/AAOS_LAB/ACE-Step-1.5" scripts/setup_local_music_macos.sh
```

The setup script checks free space on the selected drive, installs the local
runtime and downloads its model cache there. Start the local API in a second
terminal:

```bash
ACESTEP_HOME="/Volumes/AAOS_LAB/ACE-Step-1.5" scripts/start_local_music_macos.sh
```

ACE-Step 1.5 accepts supplied lyrics, a vocal-language setting, and one reference
audio file for style/timbre guidance. The reference is conditioning material; it
does not guarantee a clone of the sampled singer. Use `myvoice.mp3` as the
reference if you want the model to take guidance from your recording. Use a song
reference for a separate style-guided take. The bridge makes one take per
`--reference`, because the model accepts one reference track per generation.

## Generate reference-guided takes

You can supply your own original Tamil lyrics or ask the local model to draft them.
For supplied lyrics, use a UTF-8 text file with stanza boundaries and labels such
as `[Verse]`, `[Chorus]`, and `[Bridge]`:

```bash
deactivate 2>/dev/null

source "/Volumes/AAOS_LAB/ACE-Step-1.5/.venv/bin/activate"
```

Each reference produces a separate MP3, lyrics file, and JSON manifest in
`outputs/local_songs/`. Remove any `--reference` line for a text-and-lyrics-only
take. To ask the local ACE-Step language model for lyrics, replace
`--lyrics-file data/processed/song-lyrics.txt` with `--auto-lyrics`; describe the
song's theme in `--prompt`. The script requires the ACE-Step API to be running at
`127.0.0.1:8001`.
`--duration` is a target, not a promise that the generated track will have exactly
that length.

## Spotify and YouTube use

The ACE-Step project states that its generated music may be used commercially;
the code and model are published under its license. Keep a copy of the model
license and model card used for the release, and review every generated take for
melody, lyrics, and accidental resemblance to the references before publishing.
Use only reference recordings you have permission to use. The model's reference
audio feature guides style and timbre; it does not create a legally guaranteed
voice identity match.

The bridge delivers MP3 and lyrics sidecars. It does not yet render a timed lyric
video: that requires measured lyric timestamps and a local video renderer. Do not
publish estimated line timings as if they were aligned to the actual vocals.

Once you have an SRT checked against the actual singing, render a simple 1080p
lyric video locally (install FFmpeg once with `brew install ffmpeg`):

```bash
scripts/render_local_lyric_video.sh \
  outputs/local_songs/your-song.mp3 \
  outputs/local_songs/your-song.srt \
  outputs/local_songs/your-song-lyric-video.mp4
```

The renderer uses a dark background, burns in the supplied Tamil captions, and
keeps the song audio. It does not guess caption timings or create artwork.
