export const TRACKS = { guitar: '吉他', bass: '贝斯', drums: '鼓' };

export function publishedTrackPath(mapping, songId, track) {
  const path = mapping[songId]?.[track];
  return typeof path === 'string' && /^\.\/audio\/catalog\/[a-z0-9][a-z0-9_.-]*\.(mp3|m4a|wav|ogg|flac|webm)$/i.test(path) ? path : null;
}

export class ClipPlayer {
  #fetchClip;
  #context;
  #source;
  #revision = 0;
  #lastInput;
  #lastBuffer;

  constructor(fetchClip = fetch) {
    this.#fetchClip = fetchClip;
  }

  #audioContext() {
    this.#context ??= new AudioContext();
    return this.#context;
  }

  async #decode(input) {
    if (input === this.#lastInput) return this.#lastBuffer;
    const response = await this.#fetchClip(input);
    if (!response.ok) throw new Error('Could not load the clip');
    const buffer = await this.#audioContext().decodeAudioData(await response.arrayBuffer());
    this.#lastInput = input;
    this.#lastBuffer = buffer;
    return buffer;
  }

  stop() {
    this.#revision += 1;
    if (this.#source) {
      this.#source.onended = null;
      this.#source.stop();
      this.#source.disconnect();
      this.#source = null;
    }
  }

  async play(input, seconds, onStart, onEnd) {
    this.stop();
    const revision = this.#revision;
    const context = this.#audioContext();
    const [, buffer] = await Promise.all([context.resume(), this.#decode(input)]);
    if (revision !== this.#revision) return;

    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    const duration = Math.min(seconds, buffer.duration);
    source.onended = () => {
      source.disconnect();
      if (this.#source !== source) return;
      this.#source = null;
      onEnd();
    };
    this.#source = source;
    source.start(0, 0, duration);
    onStart(duration, waveform(buffer, duration));
  }
}

function waveform(buffer, seconds) {
  const data = buffer.getChannelData(0);
  const sampleCount = Math.min(data.length, Math.floor(seconds * buffer.sampleRate));
  const barCount = 52;
  const samplesPerBar = Math.floor(sampleCount / barCount);
  if (samplesPerBar < 1) return [];

  const peaks = Array.from({ length: barCount }, (_, index) => {
    let peak = 0;
    const start = index * samplesPerBar;
    const step = Math.max(1, Math.floor(samplesPerBar / 60));
    for (let sample = start; sample < start + samplesPerBar; sample += step) {
      peak = Math.max(peak, Math.abs(data[sample]));
    }
    return peak;
  });
  const maximum = Math.max(...peaks, 0.01);
  return peaks.map(peak => Math.max(8, Math.round(peak / maximum * 100)));
}
