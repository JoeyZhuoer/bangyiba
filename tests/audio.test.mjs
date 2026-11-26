import assert from 'node:assert/strict';
import test from 'node:test';
import { ClipPlayer, SONG_CLIP_SECONDS, SONG_STAGES, songTrackPaths } from '../dist/audio.mjs';
import { BAND_NAMES } from '../dist/bands.mjs';
import { SONG_POOLS, isSongPool, playableSongCount, songPoolEntries } from '../dist/song-pools.mjs';

test('song rounds use a fixed duration and order, and require a complete clip set', () => {
  assert.equal(SONG_CLIP_SECONDS, 15);
  assert.deepEqual(SONG_STAGES, [['drums'], ['drums', 'bass'], ['drums', 'bass', 'guitar']]);

  const drums = './audio/catalog/demo-drums.webm';
  const bass = './audio/catalog/demo-bass.webm';
  const guitar = './audio/catalog/demo-guitar.webm';
  assert.equal(songTrackPaths({ demo: { drums, bass } }, 'demo'), null);
  assert.equal(songTrackPaths({ demo: { drums, bass, guitar: 'invalid' } }, 'demo'), null);
  assert.deepEqual(songTrackPaths({ demo: { drums, bass, guitar } }, 'demo'), { drums, bass, guitar });
});

test('song pools follow both rosters and count only complete songs', () => {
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
    mygo: Object.fromEntries(SONG_STAGES.at(-1).map(track => [track, './audio/catalog/mygo-' + track + '.webm'])),
    roselia: { drums: './audio/catalog/roselia-drums.webm' },
  };
  for (const pool of ['all', 'bangdream', 'our-notes', 'mygo']) {
    assert.equal(playableSongCount(entries, published, pool), 1);
  }
  assert.equal(playableSongCount(entries, published, 'roselia'), 0);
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
    for (const tracks of SONG_STAGES) {
      await player.play(tracks, SONG_CLIP_SECONDS, () => {}, () => {});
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
