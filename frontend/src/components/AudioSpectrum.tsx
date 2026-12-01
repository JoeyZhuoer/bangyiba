import { useEffect, useRef, useState } from 'react';
import { SPECTRUM_BIN_COUNT, type ClipPlayer } from '../../../dist/audio.mjs';
import '../ui/spectrum.css';

export type AudioSpectrumState = 'idle' | 'loading' | 'playing' | 'complete';

const MIN_BANDS = 12;
const MAX_BANDS = 28;
const REST_HEIGHT = 0.065;
const MAX_HEIGHT = 0.97;
const NOISE_FLOOR = 0.18;
const MIN_VISUAL_REFERENCE = 0.32;
const REFERENCE_HEADROOM = 1.08;
const REFERENCE_ATTACK = 0.065;
const REFERENCE_RELEASE = 0.55;
const SPRING = 24;
const SPRING_DAMPING = 0.78;

function frequencyEdges(count: number, sampleRate: number) {
  const lowest = 50;
  const highest = Math.min(12_000, sampleRate / 2);
  const binWidth = sampleRate / (SPECTRUM_BIN_COUNT * 2);
  return Array.from({ length: count + 1 }, (_, index) =>
    Math.min(SPECTRUM_BIN_COUNT, lowest * (highest / lowest) ** (index / count) / binWidth));
}

function bandLevel(bins: Uint8Array, start: number, end: number) {
  let energy = 0;
  // Weight the edge bins by their overlap so narrow bass bands vary smoothly.
  for (let bin = Math.floor(start); bin < Math.ceil(end); bin += 1) {
    const weight = Math.min(end, bin + 1) - Math.max(start, bin);
    energy += weight * bins[bin] ** 2;
  }
  const intensity = Math.sqrt(energy / (end - start)) / 255;
  return Math.max(0, (intensity - NOISE_FLOOR) / (1 - NOISE_FLOOR));
}

export default function AudioSpectrum({ player, state }: { player: ClipPlayer | null; state: AudioSpectrumState }) {
  const root = useRef<HTMLDivElement>(null);
  const bars = useRef<HTMLDivElement>(null);
  const spring = useRef<{ height: number; velocity: number }[]>([]);
  const [bandCount, setBandCount] = useState(MIN_BANDS);

  useEffect(() => {
    const container = root.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      const count = Math.floor(entry.contentRect.width / 17);
      setBandCount(Math.min(MAX_BANDS, Math.max(MIN_BANDS, count)));
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const container = root.current;
    const capsules = Array.from(bars.current?.children ?? []) as HTMLElement[];
    if (!container) return;

    const bins = new Uint8Array(SPECTRUM_BIN_COUNT);
    const levels = new Float32Array(capsules.length);
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const live = state === 'playing' && player !== null;
    const bands = capsules.map((_, index) => spring.current[index] ?? { height: REST_HEIGHT, velocity: 0 });
    spring.current = bands;
    let sampleRate = 0;
    let edges: number[] = [];
    let visualReference = 0;
    let lastFrame = 0;
    let frame = 0;
    let timer = 0;

    function update(now: number) {
      const reduced = reducedMotion.matches;
      const sample = live ? player.sampleSpectrum(bins) : null;
      container.style.setProperty('--clip-progress', String(state === 'complete' ? 1 : sample?.progress ?? 0));
      const step = lastFrame ? Math.min((now - lastFrame) / 1000, 0.025) : 1 / 60;
      lastFrame = now;

      if (sample && !reduced) {
        if (sampleRate !== sample.sampleRate) {
          sampleRate = sample.sampleRate;
          edges = frequencyEdges(bandCount, sampleRate);
        }
        let peak = 0;
        for (let index = 0; index < levels.length; index += 1) {
          const level = bandLevel(bins, edges[index], edges[index + 1]);
          levels[index] = level;
          peak = Math.max(peak, level);
        }
        // A shared, bounded reference expands quieter clips while keeping the frequency balance.
        // The slow release lets an isolated beat stand out instead of lifting each quiet gap.
        if (peak > 0 || visualReference > 0) {
          const reference = Math.min(1, Math.max(MIN_VISUAL_REFERENCE, peak * REFERENCE_HEADROOM));
          const response = reference > visualReference ? REFERENCE_ATTACK : REFERENCE_RELEASE;
          visualReference = visualReference === 0 ? reference :
            visualReference + (reference - visualReference) * (1 - Math.exp(-step / response));
        }
      }
      let settling = false;
      for (let index = 0; index < bands.length; index += 1) {
        const band = bands[index];
        const normalized = sample && !reduced && visualReference > 0
          ? Math.min(1, levels[index] / visualReference) : 0;
        const target = REST_HEIGHT + (MAX_HEIGHT - REST_HEIGHT) * normalized ** 0.85;
        if (reduced) {
          band.height = REST_HEIGHT;
          band.velocity = 0;
        } else {
          const force = SPRING ** 2 * (target - band.height) - 2 * SPRING_DAMPING * SPRING * band.velocity;
          band.velocity += force * step;
          band.height += band.velocity * step;
          if (Math.abs(target - band.height) < 0.002 && Math.abs(band.velocity) < 0.02) {
            band.height = target;
            band.velocity = 0;
          } else {
            settling = true;
          }
        }
        capsules[index].style.setProperty('--band-height', `${Math.max(REST_HEIGHT, Math.min(1, band.height)) * 100}%`);
      }

      if (live || settling) {
        if (reduced) timer = window.setTimeout(() => update(performance.now()), 250);
        else frame = requestAnimationFrame(update);
      }
    }

    function cancelFrame() {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      lastFrame = 0;
    }
    function refresh() {
      cancelFrame();
      if (!document.hidden) frame = requestAnimationFrame(update);
    }
    refresh();
    document.addEventListener('visibilitychange', refresh);
    reducedMotion.addEventListener('change', refresh);
    return () => {
      document.removeEventListener('visibilitychange', refresh);
      reducedMotion.removeEventListener('change', refresh);
      cancelFrame();
    };
  }, [bandCount, player, state]);

  return <div className="audio-spectrum" data-state={state} ref={root} aria-hidden="true">
    <div className="audio-spectrum-bars" ref={bars}>
      {Array.from({ length: bandCount }, (_, index) => <i key={index} />)}
    </div>
    <div className="audio-spectrum-progress"><i /></div>
  </div>;
}
