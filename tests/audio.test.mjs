import assert from 'node:assert/strict';
import test from 'node:test';
import { ClipPlayer, SONG_CLIP_SECONDS, SONG_TRACK_ORDER, SPECTRUM_BIN_COUNT, songTrackPaths, tracksAfterMisses } from '../dist/audio.mjs';
import { BAND_NAMES } from '../dist/bands.mjs';
import { SONG_POOLS, isSongPool, normalizeSongPool, playableSongCount, songPoolBands, songPoolEntries, songPoolId, songPoolName } from '../dist/song-pools.mjs';

test('song rounds use a fixed duration and order, skip missing stems, and start with drums', () => {
  assert.equal(SONG_CLIP_SECONDS, 15);
  assert.deepEqual(SONG_TRACK_ORDER, ['drums', 'bass', 'keys', 'guitar', 'vocals']);

  const drums = './audio/catalog/demo-drums.webm';
  const bass = './audio/catalog/demo-bass.webm';
  const guitar = './audio/catalog/demo-guitar.webm';
  const vocals = './audio/catalog/demo-vocals.webm';
  assert.equal(songTrackPaths({ demo: { bass, guitar } }, 'demo'), null);
  assert.deepEqual(songTrackPaths({ demo: { drums, bass, guitar: 'invalid' } }, 'demo'), { drums, bass });
  const available = Object.keys(songTrackPaths({ demo: { vocals, guitar, drums } }, 'demo'));
  assert.deepEqual(available, ['drums', 'guitar', 'vocals']);
  assert.deepEqual(tracksAfterMisses(available, 0), ['drums']);
  assert.deepEqual(tracksAfterMisses(available, 1), ['drums', 'guitar']);
  assert.deepEqual(tracksAfterMisses(available, 4), available);
});

test('a song marked for a different opening requires that stem and unlocks the others in order', () => {
  const piano = { id: 'piano', band: 'ave-mujica', openingTrack: 'keys' };
  const partial = { id: 'partial', band: 'ave-mujica' };
  const stems = { vocals: './audio/catalog/piano-vocals.webm', keys: './audio/catalog/piano-keys.webm' };
  const published = { piano: stems, partial: stems };
  assert.equal(songTrackPaths(published, piano.id), null);
  assert.equal(songTrackPaths({ piano: { vocals: stems.vocals } }, piano.id, piano.openingTrack), null);
  const tracks = Object.keys(songTrackPaths(published, piano.id, piano.openingTrack));
  assert.deepEqual(tracksAfterMisses(tracks, 0), ['keys']);
  assert.deepEqual(tracksAfterMisses(tracks, 1), ['keys', 'vocals']);
  assert.equal(playableSongCount([piano, partial], published, 'ave-mujica'), 1);
});

test('song pools follow both rosters and count songs with a drum clip', () => {
  const entries = Object.keys(BAND_NAMES).map(band => ({ id: band, band }));
  assert.deepEqual(SONG_POOLS.slice(0, 3).map(pool => pool.id), ['all', 'bangdream', 'our-notes']);
  assert.equal(SONG_POOLS.length, entries.length + 3);
  assert.ok(entries.every(({ band }) => isSongPool(band)));
  const bangdream = songPoolEntries(entries, 'bangdream');
  const ourNotes = songPoolEntries(entries, 'our-notes');
  assert.equal(bangdream.length, 8);
  assert.deepEqual(ourNotes.map(entry => entry.band), ['mygo', 'ave-mujica', 'yumemita', 'millsage', 'ikka-dumb-rock']);
  assert.deepEqual(bangdream.filter(entry => ourNotes.includes(entry)).map(entry => entry.band), ['mygo']);
  assert.equal(songPoolEntries(entries, 'all').length, 12);
  assert.deepEqual(songPoolEntries(entries, 'roselia').map(entry => entry.band), ['roselia']);
  assert.deepEqual(songPoolEntries(entries, 'missing-pool'), []);

  const published = {
    mygo: Object.fromEntries(SONG_TRACK_ORDER.map(track => [track, './audio/catalog/mygo-' + track + '.webm'])),
    roselia: { drums: './audio/catalog/roselia-drums.webm' },
  };
  for (const pool of ['our-notes', 'mygo', 'roselia']) {
    assert.equal(playableSongCount(entries, published, pool), 1);
  }
  for (const pool of ['all', 'bangdream']) {
    assert.equal(playableSongCount(entries, published, pool), 2);
  }
});

test('song combinations share preset rosters and count each playable song once', () => {
  const mygo = { id: 'shared-track', band: 'mygo' };
  const roselia = { id: 'drum-track', band: 'roselia' };
  const unavailable = { id: 'no-drums', band: 'roselia' };
  const ave = { id: 'outside-track', band: 'ave-mujica' };
  const entries = [mygo, roselia, mygo, unavailable, ave];
  const published = {
    [mygo.id]: { drums: './audio/catalog/shared-track-drums.webm' },
    [roselia.id]: { drums: './audio/catalog/drum-track-drums.webm' },
    [unavailable.id]: { guitar: './audio/catalog/no-drums-guitar.webm' },
    [ave.id]: { drums: './audio/catalog/outside-track-drums.webm' },
  };
  const pool = normalizeSongPool('mygo+roselia');
  assert.equal(pool, 'roselia+mygo');
  assert.deepEqual(songPoolEntries(entries, pool), [mygo, roselia, unavailable]);
  assert.equal(playableSongCount(entries, published, pool), 2);
  assert.equal(playableSongCount(entries, published, 'all'), 3);
  assert.equal(songPoolId([...songPoolBands('bangdream'), ...songPoolBands('our-notes')]), 'all');
  assert.equal(songPoolId([...songPoolBands('our-notes')].reverse()), 'our-notes');
  assert.equal(songPoolId([]), null);
  assert.equal(songPoolName(pool), 'Roselia、MyGO!!!!!');
  assert.equal(songPoolName('all'), '全曲池');
  for (const invalid of ['mygo+mygo', 'all+mygo', 'roselia++mygo', 'mygo+unknown']) {
    assert.equal(isSongPool(invalid), false);
    assert.equal(playableSongCount(entries, published, invalid), 0);
  }
});

class TestBuffer {
  constructor(channels, length, sampleRate) {
    this.channels = Array.from({ length: channels }, () => new Float32Array(length));
    this.numberOfChannels = channels;
    this.length = length;
    this.sampleRate = sampleRate;
    this.duration = length / sampleRate;
  }

  getChannelData(channel) {
    return this.channels[channel];
  }
}

test('playback adds aligned stems at the same offset and only decodes new stems', async () => {
  const starts = [];
  const fetched = [];
  const values = { loud: [1.25, 0.375], drums: [0.25, 0.5], bass: [0.25, -0.25], guitar: [0.75, 0.125] };

  globalThis.AudioContext = class {
    sampleRate = 8;
    destination = {};

    createBuffer(channels, length, sampleRate) {
      return new TestBuffer(channels, length, sampleRate);
    }

    decodeAudioData(path) {
      const buffer = this.createBuffer(1, 128, this.sampleRate);
      buffer.getChannelData(0).set(values[path], 8);
      return buffer;
    }

    createBufferSource() {
      return {
        connect() {}, disconnect() {}, stop() {},
        start(when, offset, duration) {
          starts.push({ when, offset, duration, samples: this.buffer.getChannelData(0).slice(8, 10) });
        },
      };
    }

    async resume() {}
    async close() {}
  };

  const player = new ClipPlayer(async path => {
    fetched.push(path);
    return { ok: true, arrayBuffer: async () => path };
  });

  try {
    const available = ['drums', 'bass', 'guitar'];
    for (let index = 0; index < available.length; index += 1) {
      await player.play(tracksAfterMisses(available, index), SONG_CLIP_SECONDS, () => {}, () => {});
    }
    assert.deepEqual(fetched, ['drums', 'bass', 'guitar']);
    assert.deepEqual(starts.map(({ when, offset, duration }) => [when, offset, duration]), [
      [0, 0, 15], [0, 0, 15], [0, 0, 15],
    ]);
    assert.deepEqual(Array.from(starts[0].samples), [0.25, 0.5]);
    assert.deepEqual(Array.from(starts[1].samples), [0.5, 0.25]);
    const ceiling = 10 ** (-1.5 / 20);
    const limited = Float32Array.of(ceiling, 0.3 * ceiling);
    assert.deepEqual(starts[2].samples, limited);

    await player.play('loud', SONG_CLIP_SECONDS, () => {}, () => {});
    assert.deepEqual(starts.at(-1).samples, limited);
  } finally {
    player.dispose();
    delete globalThis.AudioContext;
  }
});

test('synchronized playback starts on the audio clock, catches up when late, and can be cancelled', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const starts = [];
  const reports = [];
  let activations = 0;
  let stops = 0;
  let finishes = 0;
  globalThis.AudioContext = class {
    currentTime = 10;
    sampleRate = 8;
    destination = {};

    createBuffer(channels, length, sampleRate) { return new TestBuffer(channels, length, sampleRate); }
    decodeAudioData() { return this.createBuffer(1, 120, this.sampleRate); }
    createBufferSource() {
      return {
        connect() {}, disconnect() {},
        stop() { stops += 1; },
        start(...timing) { starts.push(timing); },
      };
    }

    async resume() { activations += 1; }
    async close() {}
  };
  const player = new ClipPlayer(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(0) }));
  const play = delay => player.play('drums', 15, (duration, _heights, offset) => reports.push([duration, offset]),
    () => { finishes += 1; }, { delay: () => delay });

  try {
    await player.unlock();
    assert.equal(activations, 1);
    await play(2);
    assert.deepEqual(starts, [[12, 0, 15]]);
    t.mock.timers.tick(1999);
    assert.deepEqual(reports, []);
    player.stop();
    t.mock.timers.tick(1);
    assert.equal(stops, 1);
    assert.deepEqual(reports, []);

    await play(-3.5);
    assert.deepEqual(starts.at(-1), [10, 3.5, 11.5]);
    assert.deepEqual(reports, [[15, 3.5]]);
    await play(-15);
    assert.equal(starts.length, 2);
    assert.equal(finishes, 1);
  } finally {
    player.dispose();
    delete globalThis.AudioContext;
  }
});

test('live spectrum samples the mixed audio path and follows the scheduled clip clock', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const decoded = Promise.withResolvers();
  const decoding = Promise.withResolvers();
  const sources = [];
  const analysers = [];
  let context;
  let ended = 0;

  globalThis.AudioContext = class {
    state = 'suspended';
    currentTime = 10;
    sampleRate = 48_000;
    destination = {};

    constructor() { context = this; }
    createBuffer(channels, length, sampleRate) { return new TestBuffer(channels, length, sampleRate); }
    async decodeAudioData() {
      decoding.resolve();
      await decoded.promise;
      return this.createBuffer(1, this.sampleRate * 15, this.sampleRate);
    }

    createAnalyser() {
      const analyser = {
        connections: [],
        connect(node) { this.connections.push(node); },
        disconnect() { this.connections.length = 0; },
        getByteFrequencyData(bins) { bins.fill(96); },
      };
      analysers.push(analyser);
      return analyser;
    }

    createBufferSource() {
      const source = {
        connections: [],
        connect(node) { this.connections.push(node); },
        disconnect() { this.connections.length = 0; },
        stop() {},
        start() {},
      };
      sources.push(source);
      return source;
    }

    async resume() { this.state = 'running'; }
    async close() { this.state = 'closed'; }
  };

  const player = new ClipPlayer(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(0) }));
  const bins = new Uint8Array(SPECTRUM_BIN_COUNT);
  const play = delay => player.play('drums', 15, () => {}, () => { ended += 1; }, { delay: () => delay });

  try {
    assert.equal(player.sampleSpectrum(bins), null);
    const pending = play(2);
    await decoding.promise;
    assert.equal(player.sampleSpectrum(bins), null);
    decoded.resolve();
    await pending;

    assert.equal(analysers.length, 1);
    const [analyser] = analysers;
    assert.equal(analyser.fftSize, SPECTRUM_BIN_COUNT * 2);
    assert.deepEqual(sources[0].connections, [analyser]);
    assert.deepEqual(analyser.connections, [context.destination]);
    context.currentTime = 11;
    assert.equal(player.sampleSpectrum(bins), null);
    context.currentTime = 13.5;
    assert.deepEqual(player.sampleSpectrum(bins), { sampleRate: 48_000, progress: 0.1 });
    assert.ok(bins.every(bin => bin === 96));
    context.state = 'suspended';
    assert.equal(player.sampleSpectrum(bins), null);
    await player.unlock();
    assert.equal(player.sampleSpectrum(bins).progress, 0.1);

    player.stop();
    assert.equal(player.sampleSpectrum(bins), null);
    assert.deepEqual(sources[0].connections, []);
    await play(-3.5);
    assert.equal(analysers.length, 1);
    assert.deepEqual(sources[1].connections, [analyser]);
    assert.equal(player.sampleSpectrum(bins).progress, 3.5 / 15);
    context.currentTime += 11.5;
    assert.equal(player.sampleSpectrum(bins), null);
    sources[1].onended();
    assert.equal(ended, 1);
    assert.equal(player.sampleSpectrum(bins), null);

    await play(0);
    assert.equal(player.sampleSpectrum(bins).progress, 0);
    player.dispose();
    assert.equal(player.sampleSpectrum(bins), null);
    assert.deepEqual(analyser.connections, []);
    assert.equal(context.state, 'closed');
  } finally {
    player.dispose();
    delete globalThis.AudioContext;
  }
});

test('fever fades start at the synchronized offset and finish cleanly when skipped', async t => {
  let context;
  let finished = 0;
  const sources = [];
  const gains = [];
  globalThis.AudioContext = class {
    currentTime = 10;
    state = 'running';
    sampleRate = 1000;
    destination = {};

    constructor() { context = this; }
    async resume() {}
    async close() { this.state = 'closed'; }
    createBuffer(channels, length, sampleRate) { return new TestBuffer(channels, length, sampleRate); }
    decodeAudioData() { return this.createBuffer(1, 30 * this.sampleRate, this.sampleRate); }
    createBufferSource() {
      const source = {
        stopped: [],
        connect(node) { this.connected = node; },
        disconnect() { this.connected = null; },
        start(...args) { this.started = args; },
        stop(time) { this.stopped.push(time); },
      };
      sources.push(source);
      return source;
    }
    createGain() {
      const changes = [];
      const node = {
        changes,
        gain: {
          setValueAtTime: (...args) => changes.push(['set', ...args]),
          linearRampToValueAtTime: (...args) => changes.push(['ramp', ...args]),
          cancelScheduledValues: (...args) => changes.push(['cancel', ...args]),
        },
        connect(output) { this.connected = output; },
        disconnect() { this.connected = null; },
      };
      gains.push(node);
      return node;
    }
  };
  const player = new ClipPlayer(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(0) }));
  t.after(() => {
    player.dispose();
    delete globalThis.AudioContext;
  });
  const roundOver = () => { finished += 1; };
  await player.play('fever', 30, () => {}, roundOver, {
    delay: () => -0.4, fades: { inSeconds: 0.15, outSeconds: 0.25, stopSeconds: 0.12 },
  });
  const [source] = sources;
  const [gain] = gains;
  assert.deepEqual(source.started, [10, 0.4, 29.6]);
  assert.equal(source.connected, gain);
  assert.deepEqual(gain.changes, [
    ['set', 0, 10], ['ramp', 1, 10.15], ['set', 1, 39.35], ['ramp', 0, 39.6],
  ]);

  context.currentTime = 10.075;
  player.setCacheScope('next-round');
  player.stop();
  assert.equal(source.stopped.length, 1);
  assert.ok(Math.abs(source.stopped[0] - 10.195) < 1e-8);
  assert.deepEqual(gain.changes[4], ['cancel', 10.075]);
  assert.ok(Math.abs(gain.changes[5][1] - 0.5) < 1e-8);
  assert.deepEqual(gain.changes[6], ['ramp', 0, source.stopped[0]]);

  await player.play('drums', 15, () => {}, roundOver);
  source.onended();
  assert.equal(finished, 0);
  assert.equal(source.connected, null);
  assert.equal(gain.connected, null);
  assert.equal(sources[1].connected, context.destination);
  assert.equal(gains.length, 1);
  sources[1].onended();
  assert.equal(finished, 1);
});

const stageUrl = (stage, track) => `/audio?stage=${stage}&track=${track}`;
const clipResponse = url => ({ ok: true, arrayBuffer: async () => url });

function scopedPlayback(t, fetchClip = clipResponse) {
  const fetched = [];
  const decoded = [];
  const starts = [];
  globalThis.AudioContext = class {
    sampleRate = 8;
    destination = {};

    createBuffer(channels, length, sampleRate) { return new TestBuffer(channels, length, sampleRate); }
    decodeAudioData(url) {
      decoded.push(url);
      return this.createBuffer(1, 120, this.sampleRate);
    }
    createBufferSource() {
      return { connect() {}, disconnect() {}, stop() {}, start() { starts.push(true); } };
    }
    async resume() {}
    async close() {}
  };
  const player = new ClipPlayer((url, { signal }) => {
    fetched.push(url);
    return fetchClip(url, signal);
  });
  t.after(() => {
    player.dispose();
    delete globalThis.AudioContext;
  });
  const play = (stage, ...tracks) => player.play(
    tracks.map(track => ({ cacheKey: track, url: stageUrl(stage, track) })), SONG_CLIP_SECONDS, () => {}, () => {},
  );
  return { player, play, fetched, decoded, starts };
}

test('a room round reuses decoded stems across stage URLs and clears them at scope changes', async t => {
  const { player, play, fetched, decoded, starts } = scopedPlayback(t);
  player.setCacheScope('owner:room:1');
  await play(1, 'drums');
  player.stop();
  player.setCacheScope('owner:room:1');
  await play(2, 'drums', 'bass');
  await play(3, 'drums', 'bass', 'guitar');

  const firstRound = [stageUrl(1, 'drums'), stageUrl(2, 'bass'), stageUrl(3, 'guitar')];
  assert.deepEqual(fetched, firstRound);
  assert.deepEqual(decoded, firstRound);

  player.setCacheScope('owner:room:2');
  await play(1, 'drums');
  player.setCacheScope(null);
  player.setCacheScope('owner:room:2');
  await play(1, 'drums');
  player.setCacheScope('newOwner:room:2');
  await play(1, 'drums');
  assert.deepEqual(fetched, [...firstRound, ...Array(3).fill(stageUrl(1, 'drums'))]);
  assert.deepEqual(decoded, fetched);
  assert.equal(starts.length, 6);
});

test('a new stage replaces a stale pending authorization and failed stems can retry', async t => {
  const stale = Promise.withResolvers();
  let staleSignal;
  let bassAttempts = 0;
  const { player, play, fetched, decoded, starts } = scopedPlayback(t, (url, signal) => {
    if (url === stageUrl(1, 'drums')) {
      staleSignal = signal;
      return stale.promise;
    }
    if (url === stageUrl(2, 'bass') && ++bassAttempts === 1) return { ok: false };
    return clipResponse(url);
  });
  player.setCacheScope('owner:room:1');
  const oldPlayback = assert.rejects(play(1, 'drums'), /authorization/);
  await assert.rejects(play(2, 'drums', 'bass'), /Could not load the clip/);
  assert.equal(staleSignal.aborted, true);
  stale.reject(new Error('Expired authorization'));
  await oldPlayback;

  await play(2, 'drums', 'bass');
  await play(3, 'drums', 'bass', 'guitar');
  assert.deepEqual(fetched, [
    stageUrl(1, 'drums'), stageUrl(2, 'drums'), stageUrl(2, 'bass'), stageUrl(2, 'bass'), stageUrl(3, 'guitar'),
  ]);
  assert.deepEqual(decoded, [stageUrl(2, 'drums'), stageUrl(2, 'bass'), stageUrl(3, 'guitar')]);
  assert.equal(starts.length, 2);
});

test('leaving a room aborts pending stems and a late response cannot restore playback or the cache', async t => {
  const pending = Promise.withResolvers();
  let abandonedSignal;
  const { player, play, fetched, starts } = scopedPlayback(t, (url, signal) => {
    if (!abandonedSignal) {
      abandonedSignal = signal;
      return pending.promise;
    }
    return clipResponse(url);
  });
  player.setCacheScope('owner:room:1');
  const oldPlayback = play(1, 'drums');
  player.setCacheScope(null);
  assert.equal(abandonedSignal.aborted, true);
  player.setCacheScope('owner:anotherRoom:1');
  await play(1, 'drums');
  pending.resolve(clipResponse(stageUrl(1, 'drums')));
  await oldPlayback;
  await play(2, 'drums', 'bass');
  assert.deepEqual(fetched, [stageUrl(1, 'drums'), stageUrl(1, 'drums'), stageUrl(2, 'bass')]);
  assert.equal(starts.length, 2);
});
