"""Run the verified Demucs six-source model on one local source."""

import argparse
import hashlib
import os
from pathlib import Path
import subprocess

import numpy as np
import soundfile as sf
import torch
from demucs.apply import apply_model
from demucs.states import load_model


CHECKSUM = '34c22ccb381c6f9fdbf324f04e1e2fe21aaaf293f5ded163a162697ff9a02ddd'
STEMS = ('guitar', 'bass', 'drums')
OPTIONAL_STEMS = {'keys': 'piano', 'vocals': 'vocals'}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--ffmpeg', required=True)
    parser.add_argument('--checkpoint', type=Path, required=True)
    parser.add_argument('--include', choices=OPTIONAL_STEMS, action='append', default=[])
    args = parser.parse_args()

    with args.checkpoint.open('rb') as file:
        if hashlib.file_digest(file, 'sha256').hexdigest() != CHECKSUM:
            raise SystemExit('The model file does not match the official six-source checkpoint')

    # The verified official checkpoint contains Demucs model class data.
    os.environ['TORCH_FORCE_NO_WEIGHTS_ONLY_LOAD'] = '1'
    torch.set_num_threads(min(4, os.cpu_count() or 1))
    model = load_model(args.checkpoint).eval()
    files = {stem: stem for stem in STEMS}
    files.update({stem: OPTIONAL_STEMS[stem] for stem in args.include})
    if not set(files.values()).issubset(model.sources):
        raise SystemExit(f'Unexpected model sources: {model.sources}')

    command = [args.ffmpeg, '-nostdin', '-v', 'error', '-i', str(args.source), '-map', '0:a:0',
               '-f', 'f32le', '-ac', '2', '-ar', str(model.samplerate), '-']
    decoded = subprocess.run(command, check=True, capture_output=True).stdout
    samples = np.frombuffer(decoded, dtype='<f4').reshape(-1, 2).copy()
    if not len(samples):
        raise SystemExit('The source contains no audio')

    mix = torch.from_numpy(samples.T.copy())
    reference = mix.mean(0)
    mean, deviation = reference.mean(), reference.std()
    if not torch.isfinite(deviation) or deviation <= 1e-12:
        raise SystemExit('Audio is silent or cannot be normalized')

    with torch.inference_mode():
        separated = apply_model(model, ((mix - mean) / deviation)[None], device='cpu',
                                shifts=0, split=True, overlap=.25, progress=True)[0] * deviation + mean

    args.output.mkdir(parents=True, exist_ok=True)
    for stem, model_stem in files.items():
        audio = separated[model.sources.index(model_stem)].T.numpy()
        if audio.shape != samples.shape or not np.isfinite(audio).all():
            raise RuntimeError(f'Invalid samples for {stem}: {audio.shape}')
        sf.write(args.output / f'{stem}.wav', audio, model.samplerate, subtype='FLOAT')


if __name__ == '__main__':
    main()
