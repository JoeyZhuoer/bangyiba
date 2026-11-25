"""Render the five original song-quiz demos with Python and FFmpeg."""

import array
import io
import math
from pathlib import Path
import random
import subprocess
import wave


SAMPLE_RATE = 32_000
DURATION = 12
OUTPUT_DIRECTORY = Path(__file__).resolve().parents[1] / "dist" / "audio" / "demo"

# A note is given as its beat, semitone offset from the bar's root, and length in beats.
# Drum patterns list the beats for kick, snare, and hi-hat.
SCORES = {
    "return-signal": {
        "tempo": 142,
        "roots": (40, 43, 45, 38),
        "guitar": ((0, 12, .22), (.5, 12, .27), (1, 19, .34), (1.75, 15, .2),
                   (2, 17, .34), (2.75, 19, .2), (3, 12, .49)),
        "bass": ((0, 0, .44), (.5, 0, .44), (1, 7, .46), (1.5, 0, .44),
                 (2, 0, .7), (3, 12, .44), (3.5, 7, .36)),
        "drums": ((0, .75, 2, 2.75, 3.5), (1, 3), (0, .5, 1, 1.5, 2, 2.5, 3, 3.5)),
    },
    "headwind": {
        "tempo": 112,
        "roots": (38, 41, 36, 34),
        "guitar": ((0, 7, .8), (1.25, 10, .32), (1.75, 12, .21), (2, 15, .75),
                   (3, 14, .38), (3.5, 10, .32)),
        "bass": ((0, 0, .87), (1.25, 0, .43), (1.75, 3, .2), (2, 7, .87),
                 (3, 0, .32), (3.5, 10, .33)),
        "drums": ((0, 1.25, 1.75, 2.5), (1, 3, 3.75), (0, .5, 1.3, 1.8, 2, 2.5, 3, 3.5)),
    },
    "blue-tail": {
        "tempo": 90,
        "roots": (36, 45, 41, 43),
        "guitar": ((0, 24, .96), (.5, 28, .94), (1, 31, .94), (1.5, 35, 1.05),
                   (2, 38, .92), (2.5, 35, .95), (3, 31, .82), (3.5, 28, .73)),
        "bass": ((0, 0, 1.28), (1.5, 7, .38), (2, 12, .86), (3, 7, .42), (3.5, 12, .36)),
        "drums": ((0, 1.5, 2.75), (2, 3.5), (0, .5, 1, 1.5, 2, 2.5, 3, 3.5)),
    },
    "midnight-platform": {
        "tempo": 163,
        "roots": (35, 38, 42, 40),
        "guitar": ((0, 12, .17), (.25, 12, .17), (.5, 14, .18), (.75, 15, .18),
                   (1, 19, .38), (1.5, 17, .41), (2, 15, .72), (3, 14, .75)),
        "bass": ((0, 0, .35), (.5, 0, .29), (1, 7, .41), (1.5, 12, .4),
                 (2, 0, .42), (2.5, 7, .37), (3, 10, .27), (3.5, 7, .4)),
        "drums": ((0, .5, 1.5, 2.25, 2.5, 3.5), (1, 3), (0, .5, 1, 1.5, 2, 2.5, 3, 3.25, 3.5, 3.75)),
    },
    "after-nightfall": {
        "tempo": 127,
        "roots": (45, 41, 36, 43),
        "guitar": ((0, 19, .43), (.5, 16, .43), (1, 24, .7), (2, 23, .91),
                   (3, 19, .39), (3.5, 16, .44)),
        "bass": ((0, 0, .7), (.75, 12, .21), (1, 7, .86), (2, 0, .41),
                 (2.5, 7, .44), (3, 12, .72)),
        "drums": ((0, .75, 2, 2.5), (1, 3), (0, .25, .5, 1.5, 2, 2.25, 2.5, 3.5, 3.75)),
    },
}


def add_note(samples, start, duration, pitch, instrument, strength):
    offset = round(start * SAMPLE_RATE)
    angular_frequency = math.tau * 440 * 2 ** ((pitch - 69) / 12)
    sin = math.sin
    exp = math.exp
    frames = min(round(duration * SAMPLE_RATE), len(samples) - offset)
    for index in range(frames):
        time = index / SAMPLE_RATE
        phase = time * angular_frequency
        envelope = min(1, time / .004, (frames - index) / 380)
        if instrument == "guitar":
            body = sin(phase) + .40 * sin(phase * 2.001) + .17 * sin(phase * 3.005)
            pick = (.23 * sin(phase * 4.01) + .16 * sin(phase * 7.03)) * exp(-10 * time)
            note = math.tanh(1.45 * (body * exp(-2.5 * time) + pick))
        else:
            body = sin(phase) + .34 * sin(2 * phase) + .17 * sin(3 * phase) + .07 * sin(4 * phase)
            note = body * exp(-2.7 * time)
        samples[offset + index] += note * envelope * strength


def add_drum(samples, start, drum, strength, noise):
    offset = round(start * SAMPLE_RATE)
    duration = {"kick": .29, "snare": .20, "hihat": .10}[drum]
    frames = min(round(duration * SAMPLE_RATE), len(samples) - offset)
    sin = math.sin
    exp = math.exp
    for index in range(frames):
        time = index / SAMPLE_RATE
        envelope = min(1, time / .002, (frames - index) / 180)
        if drum == "kick":
            # A short pitch sweep produces the beater transient and settles at 50 Hz.
            phase = math.tau * (50 * time + 2.2 * (1 - exp(-61 * time)))
            sound = sin(phase) * exp(-13 * time)
        elif drum == "snare":
            tone = sin(math.tau * 180 * time) + .32 * sin(math.tau * 327 * time)
            sound = noise.uniform(-1, 1) * .8 * exp(-22 * time) + .33 * tone * exp(-33 * time)
        else:
            metal = sin(math.tau * 4703 * time) + sin(math.tau * 6431 * time)
            sound = (.5 * noise.uniform(-1, 1) + .1 * metal) * exp(-50 * time)
        samples[offset + index] += sound * envelope * strength


def render(score, instrument, seed):
    samples = [0.0] * (SAMPLE_RATE * DURATION)
    noise = random.Random(seed)
    seconds_per_beat = 60 / score["tempo"]
    for bar in range(math.ceil(DURATION / (4 * seconds_per_beat))):
        root = score["roots"][bar % len(score["roots"])]
        if instrument == "drums":
            drums = zip(("kick", "snare", "hihat"), score["drums"], (1.0, .83, .31))
            for drum, beats, strength in drums:
                for beat in beats:
                    start = (4 * bar + beat) * seconds_per_beat
                    add_drum(samples, start, drum, strength * noise.uniform(.88, 1.0), noise)
        else:
            for beat, pitch, length in score[instrument]:
                start = (4 * bar + beat) * seconds_per_beat
                add_note(samples, start, length * seconds_per_beat, root + pitch, instrument,
                         noise.uniform(.88, 1.0))
    return samples


def encode_mp3(samples, destination):
    peak = max(abs(sample) for sample in samples)
    fade_frames = round(SAMPLE_RATE * .12)
    pcm = array.array("h")
    for index, sample in enumerate(samples):
        fade = min(1, (len(samples) - index - 1) / fade_frames)
        pcm.append(round(25_000 * sample * fade / peak))

    wav = io.BytesIO()
    with wave.open(wav, "wb") as output:
        output.setparams((1, 2, SAMPLE_RATE, 0, "NONE", ""))
        output.writeframes(pcm.tobytes())

    subprocess.run(
        [
            "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
            "-i", "pipe:0", "-map_metadata", "-1",
            "-c:a", "libmp3lame", "-b:a", "64k", str(destination),
        ],
        input=wav.getvalue(),
        check=True,
    )


def main():
    OUTPUT_DIRECTORY.mkdir(parents=True, exist_ok=True)
    for seed, (song_id, score) in enumerate(SCORES.items()):
        for instrument in ("guitar", "bass", "drums"):
            destination = OUTPUT_DIRECTORY / f"{song_id}-{instrument}.mp3"
            encode_mp3(render(score, instrument, seed), destination)


if __name__ == "__main__":
    main()
