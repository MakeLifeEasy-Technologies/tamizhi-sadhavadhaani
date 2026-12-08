Run this in the first terminal and leave it open. The API server keeps running there:

```bash
ACESTEP_HOME="/Volumes/AAOS_LAB/ACE-Step-1.5" scripts/start_local_music_macos.sh
```

In a **second terminal**, from the project directory, generate a Tamil indie pop song with lyrics drafted by ACE-Step:

```bash
python3.12 scripts/local_song.py \
  --prompt "Original Tamil indie pop song, heartfelt and uplifting, modern Chennai sound, warm synths, melodic guitar, gentle electronic drums, catchy chorus, expressive vocals, lyrics about hope and new beginnings" \
  --auto-lyrics \
  --reference data/raw/song1.mp3 \
  --duration 210
```

The MP3 and sidecar files will be saved under `outputs/local_songs/`. Use `--reference data/raw/myvoice.mp3` instead if you want the model to take guidance from that recording.