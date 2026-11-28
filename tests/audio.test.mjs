import assert from 'node:assert/strict';
import test from 'node:test';
import { ClipPlayer, SONG_CLIP_SECONDS, SONG_TRACK_ORDER, songTrackPaths, tracksAfterMisses } from '../dist/audio.mjs';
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
