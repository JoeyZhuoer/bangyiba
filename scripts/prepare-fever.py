"""Cut private result previews from the original mixes already in local song packs.

Requires Python with NumPy and FFmpeg with libopus. Optional --cues accepts a
JSON object of song IDs to verified timestamps in seconds, in the archived mix.
For other songs, estimate a chorus or climax from repeated harmony and energy.
The result clip extends that cue to as much as 30 seconds of available audio.
"""

import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import math
import os
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory

import numpy as np


ROOT = Path(__file__).resolve().parent.parent
AUDIO_EXTENSIONS = {'.webm', '.m4a', '.mp3', '.flac', '.wav', '.ogg', '.opus', '.aac', '.mp4', '.aiff'}
SONG_ID = re.compile(r'[a-z0-9]+(?:-[a-z0-9]+)*')
CLIMAX_WINDOW_SECONDS = 12
MAX_CLIP_SECONDS = 30
RATE = 11025
WINDOW_SIZE = 2048
FRAMES_PER_STEP = 3
STEP = WINDOW_SIZE * FRAMES_PER_STEP / RATE
ALGORITHM = 'original-chorus-webm-v2'


def run_ffmpeg(ffmpeg, *arguments):
    result = subprocess.run([
        ffmpeg, '-hide_banner', '-nostdin', '-loglevel', 'error', *map(str, arguments),
    ], capture_output=True, timeout=90)
    if result.returncode:
        raise ValueError(result.stderr.decode(errors='replace').strip() or 'FFmpeg failed')
    return result.stdout


def read_json(path, fallback):
    try:
        return json.loads(path.read_text(encoding='utf-8'))
    except FileNotFoundError:
        return fallback


def source_for(pack, song):
    sources = pack / 'sources'
    song_id = song['id']
    direct = sorted(path for path in sources.glob(song_id + '.*')
                    if path.is_file() and path.suffix.lower() in AUDIO_EXTENSIONS)
    # One gameplay excerpt uses a live bass solo. Prefer the archived studio
    # recording for its full-mix reveal.
    if song.get('audioSourceKind') == 'official-live-performance':
        return next(iter(direct), None)

    manifest = read_json(pack / 'stems' / song_id / '.separation.json', {})
    current = manifest.get('preview', {}).get('source_filename')
    if current and Path(current).name == current and (sources / current).is_file():
        return sources / current
    return next(iter(direct), None)


def decode_mono(ffmpeg, source):
    raw = run_ffmpeg(ffmpeg, '-i', source, '-map', '0:a:0', '-ar', RATE,
                     '-ac', '1', '-c:a', 'pcm_f32le', '-f', 'f32le', 'pipe:1')
    return np.frombuffer(raw, dtype='<f4')


def features(samples):
    sample_count = WINDOW_SIZE * FRAMES_PER_STEP
    step_count = len(samples) // sample_count
    frames = samples[:step_count * sample_count].reshape(-1, WINDOW_SIZE)
    windows = np.hanning(WINDOW_SIZE)
    power = abs(np.fft.rfft(frames * windows, axis=1)) ** 2
    frequencies = np.fft.rfftfreq(WINDOW_SIZE, 1 / RATE)

    # Chroma recurrence detects repeated harmonic progressions. Compress energy
    # before comparison so a bridge or an intro cannot win by volume alone.
    usable = (frequencies >= 95) & (frequencies <= 2600)
    pitches = np.round(69 + 12 * np.log2(frequencies[usable] / 440)).astype(int) % 12
    chroma = np.stack([np.sqrt(power[:, usable][:, pitches == pitch].sum(axis=1))
                       for pitch in range(12)], axis=-1)
    chroma = chroma.reshape(step_count, FRAMES_PER_STEP, 12).mean(axis=1)
    chroma /= np.maximum(np.linalg.norm(chroma, axis=1, keepdims=True), 1e-8)

    bands = [(55, 240), (240, 1000), (1000, 4300)]
    energy = np.stack([power[:, (frequencies >= lo) & (frequencies < hi)].sum(axis=1)
                       for lo, hi in bands], axis=-1)
    energy = energy.reshape(step_count, FRAMES_PER_STEP, len(bands)).mean(axis=1)
    reference = np.maximum(np.quantile(energy, .88, axis=0), 1e-8)
    energy = np.minimum(np.sqrt(energy / reference), 1.4).mean(axis=1)
    return chroma, energy


def estimated_start(samples, prior):
    length = len(samples) / RATE
    if length <= CLIMAX_WINDOW_SECONDS:
        return 0
    chroma, energy = features(samples)
    if energy.max() <= .03:
        raise ValueError('no audible music in the source')
    clip_steps = math.ceil(CLIMAX_WINDOW_SECONDS / STEP)
    size = len(energy)
    beginning = min(math.ceil(length * .12 / STEP), math.ceil(8 / STEP))
    tail = min(math.ceil(length * .09 / STEP), math.ceil(12 / STEP))
    candidates = np.arange(beginning, size - clip_steps - tail + 1)
    if len(candidates) == 0:
        return (length - CLIMAX_WINDOW_SECONDS) * .5
    averages = np.convolve(energy, np.ones(clip_steps) / clip_steps, mode='valid')
    if size >= clip_steps * 4:
        recurrence = np.zeros(len(averages))
        # Compare the same stretch of harmony at an earlier or later chorus.
        # A high-energy repeat outside the opening section receives more weight.
        for lag in range(math.ceil(16 / STEP), min(size - clip_steps, math.ceil(150 / STEP)) + 1):
            similarity = (chroma[:-lag] * chroma[lag:]).sum(axis=1)
            sustained = np.convolve(similarity, np.ones(clip_steps) / clip_steps, mode='valid')
            comparable = np.maximum(sustained - .75, 0)
            earlier = np.minimum(averages[:-lag], averages[lag:])
            weighted = comparable * earlier
            recurrence[:-lag] = np.maximum(recurrence[:-lag], weighted)
            recurrence[lag:] = np.maximum(recurrence[lag:], weighted)
        scores = averages + 1.7 * recurrence
    else:
        scores = averages

    positions = candidates * STEP
    # Leave room for the hook to enter, and avoid matching a single beat
    # merely because the end of the selected window was loud.
    rise = energy[candidates + 1] - energy[candidates - 1]
    choice = scores[candidates] + .12 * np.clip(rise, -.2, .35)
    if prior is not None:
        overlap = np.minimum(positions + CLIMAX_WINDOW_SECONDS, prior + 15) - np.maximum(positions, prior)
        choice -= .09 * np.maximum(0, overlap) / CLIMAX_WINDOW_SECONDS
    best = positions[int(np.argmax(choice))]
    return round(float(best), 3)


def file_digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def clip_range(length, climax, manual):
    if not 0 <= climax < length:
        raise ValueError(f'cue {climax}s is outside the {length:.2f}s mix')
    # Estimated cues can move earlier so a late hook still gets a full
    # playback window. Manual start times retain their exact cue.
    length_ms = math.floor(length * 1000)
    maximum_ms = MAX_CLIP_SECONDS * 1000
    cue_ms = round(climax * 1000)
    start_ms = cue_ms if manual else min(cue_ms, max(0, length_ms - maximum_ms))
    start = start_ms / 1000
    duration = min(maximum_ms, length_ms - start_ms) / 1000
    if duration < 1:
        raise ValueError(f'only {duration:.3f}s of original audio available at the cue')
    return start, duration


def prepare_clip(ffmpeg, pack, song, cue, previous, target_dir):
    song_id = song['id']
    source = source_for(pack, song)
    if source is None:
        raise ValueError('no original mix in the song pack')
    source_digest = file_digest(source)
    clip_strategy = 'manual' if cue is not None else 'estimated'
    if (previous and previous.get('format') == ALGORITHM
            and previous.get('sourceSha256') == source_digest
            and previous.get('selection') == clip_strategy and previous.get('cue') == cue
            and (target_dir / Path(previous['src']).name).is_file()):
        return previous

    samples = decode_mono(ffmpeg, source)
    length = len(samples) / RATE
    manifest = read_json(pack / 'stems' / song_id / '.separation.json', {})
    preview = manifest.get('preview', {})
    same_mix = preview.get('mix_source_sha256', manifest.get('source_sha256')) == source_digest
    prior = preview.get('start_seconds') if same_mix else None
    climax = cue
    if climax is None:
        same_selection = (previous and previous.get('sourceSha256') == source_digest
                          and previous.get('selection') == clip_strategy)
        previous_start = previous.get('startSeconds') if same_selection else None
        if type(previous_start) in (int, float) and 0 <= previous_start < length:
            climax = previous_start
        else:
            climax = estimated_start(samples, prior)
    start, duration = clip_range(length, climax, cue is not None)

    with TemporaryDirectory(dir=target_dir, prefix='.encode-') as work:
        staged = Path(work) / 'preview.webm'
        run_ffmpeg(ffmpeg, '-ss', start, '-i', source, '-map', '0:a:0',
                   '-map_metadata', '-1', '-map_chapters', '-1', '-t', duration,
                   '-af', f'afade=t=in:d=0.08,afade=t=out:st={duration - .24}:d=0.24',
                   '-ar', '48000', '-ac', '2', '-c:a', 'libopus', '-b:a', '128k',
                   '-vbr', 'on', '-bitexact', '-f', 'webm', staged)
        clip = decode_mono(ffmpeg, staged)
        if abs(len(clip) / RATE - duration) > .06 or np.sqrt(np.mean(clip ** 2)) < .008:
            raise ValueError('encoded original-mix clip is silent or has an invalid length')
        filename = f'{song_id}-{file_digest(staged)[:16]}.webm'
        staged.replace(target_dir / filename)
    return {'src': '/audio/fever/' + filename, 'duration': duration, 'startSeconds': start,
            'selection': clip_strategy, 'cue': cue, 'sourceFile': source.name,
            'sourceSha256': source_digest, 'format': ALGORITHM}


def prepare_pack(pack, args, cues):
    entries = read_json(pack / 'catalog.json', [])
    selected = [song for song in entries if not args.song or song['id'] in args.song]
    if not selected:
        return set(), 0
    target_dir = pack / 'preview' / 'audio' / 'fever'
    target_dir.mkdir(parents=True, exist_ok=True)
    manifest_file = pack / 'fever.json'
    existing = read_json(manifest_file, {})
    failures = 0
    with ThreadPoolExecutor(max_workers=args.jobs) as queue:
        tasks = {}
        for song in selected:
            song_id = song['id']
            if not SONG_ID.fullmatch(song_id):
                raise ValueError('invalid song ID: ' + song_id)
            tasks[song_id] = queue.submit(prepare_clip, args.ffmpeg, pack, song,
                                          cues.get(song_id), existing.get(song_id), target_dir)
        for song_id, task in tasks.items():
            try:
                item = task.result()
            except (OSError, ValueError, subprocess.SubprocessError) as error:
                print(f'{song_id}: {error}', flush=True)
                failures += 1
            else:
                existing[song_id] = item

    with TemporaryDirectory(dir=pack, prefix='.fever-') as work:
        staged = Path(work) / 'fever.json'
        staged.write_text(json.dumps(existing, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        staged.replace(manifest_file)
    print(f'{pack.name}: {len(tasks) - failures}/{len(tasks)} previews verified', flush=True)
    return set(tasks), failures


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--media', type=Path, default=ROOT / 'local-media')
    parser.add_argument('--ffmpeg', default='ffmpeg')
    parser.add_argument('--cues', type=Path)
    parser.add_argument('--song', action='append')
    parser.add_argument('--jobs', type=int, default=min(os.cpu_count() or 1, 6))
    args = parser.parse_args()
    if args.jobs < 1:
        parser.error('--jobs must be positive')
    cues = read_json(args.cues, {}) if args.cues else {}
    if (not isinstance(cues, dict) or any(not SONG_ID.fullmatch(song_id)
            or type(value) not in (int, float) or not math.isfinite(value) or value < 0
            for song_id, value in cues.items())):
        parser.error('--cues must map song IDs to non-negative timestamps in seconds')

    found = set()
    errors = 0
    for catalog in sorted(args.media.glob('*/catalog.json')):
        ids, failed = prepare_pack(catalog.parent, args, cues)
        found.update(ids)
        errors += failed
    if not found or (args.song and set(args.song) - found):
        parser.error('no matching song in the local packs: ' + ', '.join(sorted(set(args.song or []) - found)))
    return int(errors != 0)


if __name__ == '__main__':
    raise SystemExit(main())
