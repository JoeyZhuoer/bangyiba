"""Prepare 15-second previews from already-separated stems for the song quiz."""

import argparse
import fcntl
import hashlib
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
TRACKS = ("drums", "bass", "keys", "guitar", "vocals")
SOURCE_TYPES = (".webm", ".wav", ".flac", ".m4a", ".mp3", ".opus", ".ogg", ".aac")
PUBLISHED_PATH = re.compile(
    r"\./audio/catalog/([a-z0-9][a-z0-9_.-]*\.(?:mp3|m4a|wav|ogg|flac|webm))",
    re.IGNORECASE | re.ASCII,
)
SAMPLE_RATE = 48_000
CLIP_SECONDS = 15


def start_time(value):
    try:
        seconds = float(value)
    except ValueError as error:
        raise argparse.ArgumentTypeError("enter a time in seconds") from error
    if not math.isfinite(seconds) or seconds < 0:
        raise argparse.ArgumentTypeError("start must be a finite, nonnegative time")
    return seconds


def validate_song(song_id):
    if not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", song_id):
        raise ValueError(f"Invalid song ID: {song_id}")
    catalog = json.loads(CATALOG.read_text(encoding="utf-8"))["catalog"]
    song = next((song for song in catalog if song["id"] == song_id), None)
    if song is None:
        raise ValueError(f"Unknown song ID: {song_id}")
    opening_track = song.get("openingTrack", "drums")
    if opening_track not in TRACKS:
        raise ValueError(f"Invalid opening track for {song_id}")
    return opening_track


def stem_sources(track, source, opening_track):
    if track != "all":
        if not source.is_file():
            raise ValueError(f"Stem file not found: {source}")
        return {track: source}

    sources = {}
    for instrument in TRACKS:
        matches = [source / (instrument + extension) for extension in SOURCE_TYPES
                   if (source / (instrument + extension)).is_file()]
        if len(matches) > 1:
            raise ValueError(f"Expected at most one {instrument} stem in {source}, found {len(matches)}")
        if matches:
            sources[instrument] = matches[0]
    if opening_track not in sources:
        raise ValueError(f"Expected a {opening_track} stem in {source}")
    return sources


def encode_track(ffmpeg, source, start, destination):
    first = round(start * SAMPLE_RATE)
    frames = CLIP_SECONDS * SAMPLE_RATE
    filters = f"aresample={SAMPLE_RATE},atrim=start_sample={first}:end_sample={first + frames},asetpts=PTS-STARTPTS"
    command = [ffmpeg, "-hide_banner", "-nostdin", "-loglevel", "error", "-xerror"]
    subprocess.run(
        command + [
            "-i", str(source),
            "-map", "0:a:0", "-map_metadata", "-1", "-map_chapters", "-1",
            "-af", filters, "-ar", str(SAMPLE_RATE), "-ac", "2",
            "-c:a", "libopus", "-b:a", "128k", "-vbr", "on", "-bitexact", "-f", "webm", str(destination),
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
    if len(decoded.stdout) != 2 * frames:
        seconds = len(decoded.stdout) / (2 * SAMPLE_RATE)
        raise ValueError(
            f"Only {seconds:.3f} seconds available in {source.name} from {start:.3f}s. "
            f"Choose a start with {CLIP_SECONDS} seconds of available audio."
        )


def publish_tracks(song_id, encoded_files, replace_all=False):
    destinations = {}
    for track, encoded in encoded_files.items():
        checksum = hashlib.sha256(encoded.read_bytes()).hexdigest()[:16]
        destinations[track] = AUDIO_DIRECTORY / f"{song_id}-{track}-{checksum}.webm"

    # Lock the directory inode so replacing the JSON file keeps the lock valid.
    manifest_directory = os.open(MANIFEST.parent, os.O_RDONLY)
    try:
        fcntl.flock(manifest_directory, fcntl.LOCK_EX)
        manifest = json.loads(MANIFEST.read_text(encoding="utf-8")) if MANIFEST.exists() else {}
        tracks = manifest.setdefault(song_id, {})
        replaced_paths = list(tracks.values()) if replace_all else [tracks.get(track) for track in destinations]
        if replace_all:
            tracks.clear()
        tracks.update({track: f"./{destination.relative_to(DIST).as_posix()}"
                       for track, destination in destinations.items()})
        referenced_paths = {
            path.casefold()
            for song_tracks in manifest.values()
            for path in song_tracks.values()
            if isinstance(path, str)
        }
        with TemporaryDirectory(prefix=".prepare-track-", dir=MANIFEST.parent) as directory:
            staged_manifest = Path(directory) / MANIFEST.name
            staged_manifest.write_text(
                json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
                encoding="utf-8",
            )
            # Existing references still point to completed files until the new manifest is in place.
            for track, encoded in encoded_files.items():
                encoded.replace(destinations[track])
            staged_manifest.replace(MANIFEST)
        for path in replaced_paths:
            if isinstance(path, str) and path.casefold() not in referenced_paths:
                managed_path = PUBLISHED_PATH.fullmatch(path)
                if managed_path:
                    obsolete = AUDIO_DIRECTORY / managed_path[1]
                    if obsolete.is_file() and not obsolete.is_symlink():
                        obsolete.unlink(missing_ok=True)
    finally:
        os.close(manifest_directory)
    return destinations


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("song_id")
    parser.add_argument("track", choices=(*TRACKS, "all"))
    parser.add_argument("source", type=Path, help="One full stem, or a directory of full stems with 'all'")
    parser.add_argument("--start", type=start_time, default=0.0, metavar="SECONDS")
    parser.add_argument("--ffmpeg", default="ffmpeg", metavar="PATH")
    args = parser.parse_args()
    source = args.source.expanduser().resolve()

    try:
        opening_track = validate_song(args.song_id)
        sources = stem_sources(args.track, source, opening_track)
        AUDIO_DIRECTORY.mkdir(parents=True, exist_ok=True)
        with TemporaryDirectory(prefix=".prepare-track-", dir=AUDIO_DIRECTORY) as directory:
            encoded_files = {track: Path(directory) / (track + ".webm") for track in sources}
            for track, stem in sources.items():
                encode_track(args.ffmpeg, stem, args.start, encoded_files[track])
            destinations = publish_tracks(args.song_id, encoded_files, replace_all=args.track == "all")
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"Unable to publish track: {error}\n")

    for destination in destinations.values():
        print(f"Prepared {destination}")


if __name__ == "__main__":
    main()
