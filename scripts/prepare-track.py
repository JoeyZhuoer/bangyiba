"""Prepare one already-separated instrument stem for the deployed song quiz."""

import argparse
import fcntl
import json
import math
import os
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory


DIST = Path(__file__).resolve().parents[1] / "dist"
CATALOG = DIST / "data" / "songs.json"
MANIFEST = DIST / "data" / "published-tracks.json"
AUDIO_DIRECTORY = DIST / "audio" / "catalog"
TRACKS = ("guitar", "bass", "drums")
SAMPLE_RATE = 44_100
MIN_SECONDS = 2
MAX_SECONDS = 12


def start_time(value):
    try:
        seconds = float(value)
    except ValueError as error:
        raise argparse.ArgumentTypeError("enter a time in seconds") from error
    if not math.isfinite(seconds) or seconds < 0:
        raise argparse.ArgumentTypeError("start must be a finite, nonnegative time")
    return seconds


def validate_source(song_id, source):
    if not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", song_id):
        raise ValueError(f"Invalid song ID: {song_id}")
    catalog = json.loads(CATALOG.read_text(encoding="utf-8"))["catalog"]
    if not any(song["id"] == song_id for song in catalog):
        raise ValueError(f"Unknown song ID: {song_id}")
    if not source.is_file():
        raise ValueError(f"Stem file not found: {source}")


def encode_track(ffmpeg, source, start, destination):
    # Allow room for MP3 frame padding within the 12-second file limit.
    clip_seconds = MAX_SECONDS - 0.06
    command = [ffmpeg, "-hide_banner", "-nostdin", "-loglevel", "error", "-xerror"]
    subprocess.run(
        command + [
            "-ss", f"{start:.6f}", "-i", str(source),
            "-map", "0:a:0", "-map_metadata", "-1", "-map_chapters", "-1",
            "-t", str(clip_seconds), "-ar", str(SAMPLE_RATE),
            "-c:a", "libmp3lame", "-b:a", "96k", str(destination),
        ],
        check=True,
    )
    decoded = subprocess.run(
        command + [
            "-i", str(destination), "-map", "0:a:0",
            "-ac", "1", "-ar", str(SAMPLE_RATE), "-f", "s16le", "pipe:1",
        ],
        check=True,
        stdout=subprocess.PIPE,
    )
    seconds = len(decoded.stdout) / (2 * SAMPLE_RATE)
    if not MIN_SECONDS <= seconds <= MAX_SECONDS:
        raise ValueError(
            f"Clip is {seconds:.3f} seconds long. "
            f"Select a segment between {MIN_SECONDS} and {MAX_SECONDS} seconds."
        )


def publish_track(song_id, track, encoded, destination):
    # Lock the directory inode so replacing the JSON file keeps the lock valid.
    manifest_directory = os.open(MANIFEST.parent, os.O_RDONLY)
    try:
        fcntl.flock(manifest_directory, fcntl.LOCK_EX)
        manifest = json.loads(MANIFEST.read_text(encoding="utf-8")) if MANIFEST.exists() else {}
        tracks = manifest.setdefault(song_id, {})
        relative_path = f"./{destination.relative_to(DIST).as_posix()}"
        if tracks.get(track) == relative_path:
            encoded.replace(destination)
            return

        tracks[track] = relative_path
        with TemporaryDirectory(prefix=".prepare-track-", dir=MANIFEST.parent) as directory:
            staged_manifest = Path(directory) / MANIFEST.name
            staged_manifest.write_text(
                json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
                encoding="utf-8",
            )
            encoded.replace(destination)
            staged_manifest.replace(MANIFEST)
    finally:
        os.close(manifest_directory)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("song_id")
    parser.add_argument("track", choices=TRACKS)
    parser.add_argument("source", type=Path)
    parser.add_argument("--start", type=start_time, default=0.0, metavar="SECONDS")
    parser.add_argument("--ffmpeg", default="ffmpeg", metavar="PATH")
    args = parser.parse_args()
    source = args.source.expanduser().resolve()

    try:
        validate_source(args.song_id, source)
        AUDIO_DIRECTORY.mkdir(parents=True, exist_ok=True)
        destination = AUDIO_DIRECTORY / f"{args.song_id}-{args.track}.mp3"
        with TemporaryDirectory(prefix=".prepare-track-", dir=AUDIO_DIRECTORY) as directory:
            encoded = Path(directory) / destination.name
            encode_track(args.ffmpeg, source, args.start, encoded)
            publish_track(args.song_id, args.track, encoded, destination)
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"Unable to publish track: {error}\n")

    print(f"Prepared {destination}")


if __name__ == "__main__":
    main()
