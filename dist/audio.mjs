export const TRACKS = { drums: '鼓', bass: '贝斯', keys: '键盘', guitar: '吉他', vocals: '人声' };
export const SONG_CLIP_SECONDS = 15;
export const SPECTRUM_BIN_COUNT = 1024;
export const SONG_TRACK_ORDER = Object.freeze(Object.keys(TRACKS));
export const ORIGINAL_SONG_TRACKS = Object.freeze(['drums', 'bass', 'guitar']);
const PLAYBACK_CEILING = 10 ** (-1.5 / 20);

export function publishedTrackPath(mapping, songId, track) {
  const path = mapping[songId]?.[track];
  return typeof path === 'string' && /^\.\/audio\/catalog\/[a-z0-9][a-z0-9_.-]*\.(mp3|m4a|wav|ogg|flac|webm)$/i.test(path) ? path : null;
}

export function songTrackOrder(openingTrack = 'drums') {
  if (openingTrack === 'drums') return SONG_TRACK_ORDER;
  if (typeof openingTrack !== 'string' || !Object.hasOwn(TRACKS, openingTrack)) return [];
  return [openingTrack, ...SONG_TRACK_ORDER.filter(track => track !== openingTrack)];
}

export function songTrackPaths(mapping, songId, openingTrack = 'drums') {
  const paths = {};
  for (const track of songTrackOrder(openingTrack)) {
    const path = publishedTrackPath(mapping, songId, track);
    if (path) paths[track] = path;
  }
  return Object.hasOwn(paths, openingTrack) ? paths : null;
}

export function tracksAfterMisses(tracks, misses) {
  return tracks.slice(0, misses + 1);
}

export class ClipPlayer {
  #fetchClip;
  #context;
  #analyser;
  #playback;
  #startTimer;
  #revision = 0;
  #cacheScope = null;
  #buffers = new Map();

  constructor(fetchClip = (input, options) => fetch(input, options)) {
    this.#fetchClip = fetchClip;
  }

  #audioContext() {
    this.#context ??= new AudioContext();
    return this.#context;
  }

  async unlock() {
    await this.#audioContext().resume();
  }

  #audioOutput(context) {
    if (this.#analyser) return this.#analyser;
    if (!context.createAnalyser) return context.destination;

    const analyser = context.createAnalyser();
    analyser.fftSize = SPECTRUM_BIN_COUNT * 2;
    analyser.minDecibels = -88;
    analyser.maxDecibels = -20;
    analyser.smoothingTimeConstant = 0.25;
    analyser.connect(context.destination);
    this.#analyser = analyser;
    return analyser;
  }

  sampleSpectrum(bins) {
    const context = this.#context;
    const playback = this.#playback;
    if (!this.#analyser || !playback || context.state !== 'running') return null;
    const elapsed = context.currentTime - playback.startAt;
    const position = playback.offset + elapsed;
    if (elapsed < 0 || position >= playback.duration) return null;
    this.#analyser.getByteFrequencyData(bins);
    return { sampleRate: context.sampleRate, progress: position / playback.duration };
  }

  async #load(url, context, signal) {
    const response = await this.#fetchClip(url, { signal });
    if (!response.ok) throw new Error('Could not load the clip');
    return context.decodeAudioData(await response.arrayBuffer());
  }

  #decode({ url, cacheKey }, context) {
    const cached = this.#buffers.get(cacheKey);
    if (cached?.decoded || cached?.url === url) return cached.promise;
    // A pending request for an older stage may no longer be authorized.
    cached?.controller.abort();
    const controller = new AbortController();
    const clip = { url, controller, decoded: false, promise: null };
    clip.promise = this.#load(url, context, controller.signal).then(buffer => {
      clip.decoded = true;
      return buffer;
    }, error => {
      if (this.#buffers.get(cacheKey) === clip) this.#buffers.delete(cacheKey);
      throw error;
    });
    this.#buffers.set(cacheKey, clip);
    return clip.promise;
  }

  #removeBuffer(key, clip) {
    this.#buffers.delete(key);
    if (!clip.decoded) clip.controller.abort();
  }

  #clearBuffers() {
    for (const [key, clip] of this.#buffers) this.#removeBuffer(key, clip);
  }

  setCacheScope(scope) {
    if (this.#cacheScope === scope) return false;
    this.#cacheScope = scope;
    this.stop();
    this.#clearBuffers();
    return true;
  }

  stop() {
    this.#revision += 1;
    clearTimeout(this.#startTimer);
    if (this.#playback) {
      const { source } = this.#playback;
      this.#playback = undefined;
      source.onended = null;
      source.stop();
      source.disconnect();
    }
  }

  dispose() {
    this.stop();
    this.#clearBuffers();
    this.#cacheScope = null;
    this.#analyser?.disconnect();
    this.#analyser = undefined;
    if (this.#context && this.#context.state !== 'closed') {
      void this.#context.close().catch(() => {});
    }
    this.#context = undefined;
  }

  async play(input, seconds, onStart, onEnd, schedule) {
    this.stop();
    const inputs = (Array.isArray(input) ? input : [input]).map(clip => (
      typeof clip === 'string' ? { url: clip, cacheKey: clip } : clip
    ));
    if (!inputs.length) throw new Error('No clips to play');
    const activeKeys = new Set(inputs.map(clip => clip.cacheKey));
    for (const [key, clip] of this.#buffers) {
      if (!activeKeys.has(key)) this.#removeBuffer(key, clip);
    }

    const revision = this.#revision;
    const context = this.#audioContext();
    const [, buffers] = await Promise.all([
      context.resume(), Promise.all(inputs.map(clip => this.#decode(clip, context))),
    ]);
    if (revision !== this.#revision) return;

    const buffer = mixClips(buffers, seconds, context);
    const duration = Math.min(seconds, buffer.duration);
    const heights = waveform(buffer, duration);
    const delay = schedule ? schedule.delay() : 0;
    const offset = Math.max(0, -delay);
    if (offset >= duration && schedule) {
      onEnd();
      return;
    }
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.#audioOutput(context));
    source.onended = () => {
      source.disconnect();
      if (this.#playback?.source !== source) return;
      clearTimeout(this.#startTimer);
      this.#playback = undefined;
      onEnd();
    };
    const wait = Math.max(0, delay);
    const startAt = context.currentTime + wait;
    source.start(schedule ? startAt : 0, offset, duration - offset);
    this.#playback = { source, startAt, offset, duration };
    const announceStart = () => {
      if (this.#playback?.source === source) onStart(duration, heights, offset);
    };
    if (wait > 0) this.#startTimer = setTimeout(announceStart, wait * 1000);
    else announceStart();
  }
}

function mixClips(buffers, seconds, context) {
  const channels = Math.max(...buffers.map(buffer => buffer.numberOfChannels));
  const frames = Math.min(Math.ceil(seconds * context.sampleRate), ...buffers.map(buffer => buffer.length));
  const mix = context.createBuffer(channels, frames, context.sampleRate);
  let peak = PLAYBACK_CEILING;
  for (let channel = 0; channel < channels; channel += 1) {
    const output = mix.getChannelData(channel);
    for (const buffer of buffers) {
      const inputChannel = buffer.numberOfChannels === 1 ? 0 : channel;
      if (inputChannel >= buffer.numberOfChannels) continue;
      const input = buffer.getChannelData(inputChannel);
      for (let frame = 0; frame < frames; frame += 1) output[frame] += input[frame];
    }
    for (const sample of output) peak = Math.max(peak, Math.abs(sample));
  }
  // Leave headroom for both a single stem and a sum, keeping their relative levels.
  if (peak > PLAYBACK_CEILING) {
    const gain = PLAYBACK_CEILING / peak;
    for (let channel = 0; channel < channels; channel += 1) {
      const output = mix.getChannelData(channel);
      for (let frame = 0; frame < frames; frame += 1) output[frame] *= gain;
    }
  }
  return mix;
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
