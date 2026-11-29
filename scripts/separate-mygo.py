"""Prepare a local library of aligned MyGO!!!!! Opus stems and quiz previews."""

import argparse
from array import array
import fcntl
import hashlib
import json
import math
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory


PROJECT = Path(__file__).resolve().parents[1]
MEDIA_ROOT = PROJECT / 'local-media' / 'mygo'
MODEL_FILE = '5c90dfd2-34c22ccb.th'
TRACKS = ('guitar', 'bass', 'drums')
OPTIONAL_TRACKS = ('keys', 'vocals')
SOURCE_SUFFIXES = {'.webm', '.m4a', '.wav', '.mp3', '.flac', '.ogg', '.opus', '.aac', '.aiff', '.mp4'}
ID = re.compile(r'[a-z0-9]+(?:-[a-z0-9]+)*')
FORMAT = 'webm-opus-vbr-128k-v2'
PREVIEW_SECONDS = 15
PREVIEW_FORMAT = 'webm-opus-vbr-128k-15s-v1'
SAMPLE_RATE = 48_000
PROBE_RATE = 8_000
WINDOW_STEP = 0.5


def song_id(value):
    if not ID.fullmatch(value):
        raise argparse.ArgumentTypeError(f'invalid song ID: {value}')
    return value


def mapping(value):
    identifier, separator, location = value.partition('=')
    if not separator or not location:
        raise argparse.ArgumentTypeError('enter SONG_ID=PATH')
    return song_id(identifier), Path(location).expanduser().resolve()


def digest(path):
    checksum = hashlib.sha256()
    with path.open('rb') as file:
        for chunk in iter(lambda: file.read(1024 * 1024), b''):
            checksum.update(chunk)
    return checksum.hexdigest()


def run_ffmpeg(ffmpeg, *args):
    return subprocess.run(
        [ffmpeg, '-hide_banner', '-nostdin', '-loglevel', 'error', '-xerror', *map(str, args)],
        check=True, capture_output=True,
    ).stdout


def audio_profile(ffmpeg, path, keep_envelope=False):
    decoded = run_ffmpeg(ffmpeg, '-i', path, '-map', '0:a:0', '-ar', PROBE_RATE,
                         '-ac', 2, '-f', 'f32le', 'pipe:1')
    if not decoded or len(decoded) % 8:
        raise ValueError(f'invalid decoded audio: {path}')
    frames = len(decoded) // 8
    seconds = frames / PROBE_RATE
    if not keep_envelope:
        return seconds, []

    samples = array('f')
    samples.frombytes(decoded)
    if sys.byteorder != 'little':
        samples.byteswap()
    step = int(2 * PROBE_RATE * WINDOW_STEP)
    envelope = []
    for index in range(0, len(samples), step):
        segment = samples[index:index + step]
        power = math.fsum(sample * sample for sample in segment) / len(segment)
        envelope.append(math.sqrt(power))
    return seconds, envelope


def choose_preview(profiles):
    seconds = min(duration for duration, _ in profiles)
    if seconds < PREVIEW_SECONDS:
        raise ValueError(f'only {seconds:.3f}s of audio for a {PREVIEW_SECONDS}s preview')
    width = math.ceil(PREVIEW_SECONDS / WINDOW_STEP)
    if min(len(envelope) for _, envelope in profiles) <= width:
        return 0.

    # Scale each stem to its own level before favoring sections audible across the selected tracks.
    cumulative = []
    for _, envelope in profiles:
        ranked = sorted(envelope)
        reference = max(ranked[int(.85 * (len(ranked) - 1))], .000001)
        prefixes = [0.]
        for level in envelope:
            prefixes.append(prefixes[-1] + min(level / reference, 1.5))
        cumulative.append(prefixes)

    best_index = 0
    best_score = -1.
    max_index = min(int((seconds - PREVIEW_SECONDS) / WINDOW_STEP), *(len(row) - width - 1 for row in cumulative))
    for start in range(max_index + 1):
        means = [(row[start + width] - row[start]) / width for row in cumulative]
        score = min(means) + .25 * sum(means) / len(means)
        if score > best_score:
            best_index, best_score = start, score
    return best_index * WINDOW_STEP


def encode(ffmpeg, source, destination, start=None):
    command = ['-i', source, '-map', '0:a:0', '-map_metadata', '-1', '-map_chapters', '-1']
    if start is not None:
        first = round(start * SAMPLE_RATE)
        end = first + PREVIEW_SECONDS * SAMPLE_RATE
        command.extend(['-af', f'aresample={SAMPLE_RATE},atrim=start_sample={first}:end_sample={end},asetpts=PTS-STARTPTS'])
    run_ffmpeg(ffmpeg, *command, '-ar', SAMPLE_RATE, '-ac', '2', '-c:a', 'libopus',
               '-b:a', '128k', '-vbr', 'on', '-bitexact', '-f', 'webm', destination)


def read_manifest(path):
    try:
        data = json.loads(path.read_text(encoding='utf-8'))
        return data if isinstance(data, dict) else {}
    except (FileNotFoundError, json.JSONDecodeError):
        return {}


def write_manifest(path, data, scratch):
    staged = scratch / 'manifest.json'
    staged.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    staged.replace(path)


def valid_files(paths, recorded):
    return isinstance(recorded, dict) and all(
        isinstance(recorded.get(track), dict) and path.is_file() and
        path.stat().st_size == recorded[track].get('bytes') and digest(path) == recorded[track].get('sha256')
        for track, path in paths.items()
    )


def describe_files(paths, seconds):
    return {track: {'seconds': round(seconds[track], 6), 'bytes': path.stat().st_size, 'sha256': digest(path)}
            for track, path in paths.items()}


def verify_alignment(seconds, description):
    if max(seconds.values()) - min(seconds.values()) > .025:
        raise ValueError(f'{description} do not have aligned durations: {seconds}')


def discover_sources(directory):
    sources = {}
    if directory.is_dir():
        for path in sorted(directory.iterdir()):
            if path.is_file() and path.suffix.lower() in SOURCE_SUFFIXES and ID.fullmatch(path.stem):
                sources.setdefault(path.stem, []).append(path)
    return sources


def separated_wavs(source, reuse, scratch, ffmpeg, checkpoint, runtime, tracks):
    if reuse:
        wavs = reuse
    else:
        wavs = scratch / 'wavs'
        if runtime:
            python = runtime / 'venv' / 'bin' / 'python'
            runner = runtime / 'separate.py'
            if not (python.is_file() and runner.is_file()):
                raise ValueError(f'Demucs runtime not found: {runtime}')
            command = [python, runner, source, wavs]
        else:
            if not checkpoint.is_file():
                raise ValueError(f'Demucs model not found: {checkpoint}')
            runner = Path(__file__).with_name('run-demucs.py')
            command = [sys.executable, runner, source, wavs, '--ffmpeg', ffmpeg, '--checkpoint', checkpoint]
            for track in OPTIONAL_TRACKS:
                if track in tracks:
                    command.extend(['--include', track])
        subprocess.run(command, check=True)
    files = {track: wavs / (track + '.wav') for track in tracks}
    if 'keys' in files and not files['keys'].is_file() and (wavs / 'piano.wav').is_file():
        files['keys'] = wavs / 'piano.wav'
    missing = [path.name for path in files.values() if not path.is_file()]
    if missing:
        raise ValueError(f'missing stems in {wavs}: {", ".join(missing)}')
    return files


def process_song(identifier, source, reuse, root, runtime, ffmpeg, checkpoint, include):
    stems = root / 'stems' / identifier
    preview = root / 'preview' / 'audio' / 'catalog'
    stems.mkdir(parents=True, exist_ok=True)
    preview.mkdir(parents=True, exist_ok=True)
    document = stems / '.separation.json'

    # The directory inode stays the same even as complete files are atomically replaced.
    lock = os.open(stems, os.O_RDONLY)
    try:
        fcntl.flock(lock, fcntl.LOCK_EX)
        saved = read_manifest(document)
        tracks = (*TRACKS, *(track for track in OPTIONAL_TRACKS
                            if track in include or track in (saved.get('tracks') or {})))
        full_files = {track: stems / (track + '.webm') for track in tracks}
        preview_files = {track: preview / (identifier + '-' + track + '.webm') for track in tracks}
        checksum = digest(source) if source is not None else saved.get('source_sha256')
        current = bool(checksum) and saved.get('source_sha256') == checksum and saved.get('format') == FORMAT
        full_ready = current and valid_files(full_files, saved.get('tracks'))
        if source is None and not full_ready:
            raise ValueError('full stems do not match the saved manifest')
        preview_info = saved.get('preview') if isinstance(saved.get('preview'), dict) else {}
        if full_ready and preview_info.get('format') == PREVIEW_FORMAT and valid_files(preview_files, preview_info.get('tracks')):
            return 'existing', saved

        with TemporaryDirectory(prefix='.separate-', dir=stems) as work:
            scratch = Path(work)
            if not full_ready:
                source_seconds, _ = audio_profile(ffmpeg, source)
                if source_seconds < PREVIEW_SECONDS:
                    raise ValueError(f'source must contain at least {PREVIEW_SECONDS} seconds of audio')
                wavs = separated_wavs(source, reuse, scratch, ffmpeg, checkpoint, runtime, tracks)
                full_staged = {track: scratch / path.name for track, path in full_files.items()}
                lengths = {}
                for track in tracks:
                    encode(ffmpeg, wavs[track], full_staged[track])
                    lengths[track], _ = audio_profile(ffmpeg, full_staged[track])
                    if abs(lengths[track] - source_seconds) > .10:
                        raise ValueError(f'{track} has {lengths[track]:.3f}s, source has {source_seconds:.3f}s')
                verify_alignment(lengths, 'Full stems')
                saved = {'format': FORMAT, 'source_sha256': checksum,
                         'source_seconds': round(source_seconds, 6), 'tracks': describe_files(full_staged, lengths)}
                for track in tracks:
                    full_staged[track].replace(full_files[track])

            duration = min(track['seconds'] for track in saved['tracks'].values())
            start = preview_info.get('start_seconds') if full_ready else None
            if not isinstance(start, (int, float)) or not 0 <= start <= duration - PREVIEW_SECONDS:
                profiles = [audio_profile(ffmpeg, full_files[track], keep_envelope=True) for track in tracks]
                start = choose_preview(profiles)
            with TemporaryDirectory(prefix='.preview-', dir=preview) as directory:
                preview_staged = {track: Path(directory) / path.name for track, path in preview_files.items()}
                lengths = {}
                for track in tracks:
                    encode(ffmpeg, full_files[track], preview_staged[track], start)
                    lengths[track], _ = audio_profile(ffmpeg, preview_staged[track])
                    if lengths[track] != PREVIEW_SECONDS:
                        raise ValueError(f'{track} preview is {lengths[track]:.3f}s, expected {PREVIEW_SECONDS}s')
                verify_alignment(lengths, 'Previews')
                recorded = preview_info.get('tracks') or {}
                ready_tracks = describe_files(preview_staged, lengths)
                for track in OPTIONAL_TRACKS:
                    if track in preview_staged:
                        continue
                    path = preview / (identifier + '-' + track + '.webm')
                    if full_ready and start == preview_info.get('start_seconds') and valid_files({track: path}, recorded):
                        ready_tracks[track] = recorded[track]
                    else:
                        path.unlink(missing_ok=True)
                saved['preview'] = {'format': PREVIEW_FORMAT, 'start_seconds': start, 'tracks': ready_tracks}
                if len(ready_tracks) > len(preview_staged) and 'supplemental_separation_model' in preview_info:
                    saved['preview']['supplemental_separation_model'] = preview_info['supplemental_separation_model']
                for track in sorted(tracks, key=lambda track: track == 'drums'):
                    preview_staged[track].replace(preview_files[track])
                write_manifest(document, saved, scratch)
        return 'preview regenerated' if full_ready else 'prepared', saved
    finally:
        os.close(lock)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('songs', nargs='*', type=song_id, help='Song IDs, or all discovered IDs when omitted')
    parser.add_argument('--media-root', type=Path, default=MEDIA_ROOT, help='Local library root')
    parser.add_argument('--source', action='append', type=mapping, default=[], metavar='SONG_ID=PATH')
    parser.add_argument('--reuse-wav', action='append', type=mapping, default=[], metavar='SONG_ID=DIRECTORY')
    parser.add_argument('--previews-only', action='store_true', help='Use existing verified full stems without separating audio')
    parser.add_argument('--include', choices=OPTIONAL_TRACKS, action='append', default=[],
                        help='Keep an additional instrument where present in the source')
    parser.add_argument('--runtime', type=Path, help='Use an existing runner directory with venv/ and separate.py')
    parser.add_argument('--checkpoint', type=Path, help='Verified six-source model (default: MEDIA_ROOT/models)')
    parser.add_argument('--ffmpeg', default=shutil.which('ffmpeg'))
    args = parser.parse_args()
    if not args.ffmpeg:
        parser.error('FFmpeg with libopus is required')

    root = args.media_root.expanduser().resolve()
    if root == PROJECT / 'dist' or (PROJECT / 'dist') in root.parents:
        parser.error('choose a local media root outside dist/')
    checkpoint = args.checkpoint or (root / 'models' / MODEL_FILE)
    sources = discover_sources(root / 'sources')
    sources.update({identifier: [path] for identifier, path in args.source})
    reuse = dict(args.reuse_wav)
    available = sources
    if args.previews_only:
        stem_root = root / 'stems'
        available = [path.name for path in stem_root.iterdir() if path.is_dir() and ID.fullmatch(path.name)] if stem_root.is_dir() else []
    songs = list(dict.fromkeys(args.songs)) or sorted(available)
    if not songs:
        directory = root / ('stems' if args.previews_only else 'sources')
        parser.error(f'no songs found under {directory}')

    failures = 0
    for identifier in songs:
        try:
            source = None
            if not args.previews_only:
                paths = sources.get(identifier, [])
                if not paths:
                    raise ValueError('no input source')
                if len(paths) != 1:
                    raise ValueError('multiple sources match this ID, choose one with --source')
                source = paths[0]
            result, metadata = process_song(identifier, source, reuse.get(identifier), root, args.runtime,
                                            args.ffmpeg, checkpoint, args.include)
            full = metadata['tracks']['guitar']['seconds']
            preview = metadata['preview']
            print(f'{identifier}: {result}, {full:.3f}s full, {preview["tracks"]["guitar"]["seconds"]:.3f}s preview '
                  f'from {preview["start_seconds"]:.3f}s', flush=True)
        except (OSError, ValueError, TypeError, KeyError, subprocess.CalledProcessError) as error:
            details = error.stderr.decode(errors='replace').strip() if isinstance(error, subprocess.CalledProcessError) and error.stderr else str(error)
            print(f'{identifier}: failed: {details}', file=sys.stderr, flush=True)
            failures += 1

    print(f'{len(songs) - failures}/{len(songs)} songs ready', flush=True)
    return 1 if failures else 0


if __name__ == '__main__':
    raise SystemExit(main())
