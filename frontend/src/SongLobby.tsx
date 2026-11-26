// Adapted from csgofriberg client/src/pages/SingleLobby.tsx at 4ef158e (AGPL-3.0).
import { Check, Disc3, Layers3, Play, User } from 'lucide-react';
import { type CSSProperties, type ReactNode, useState } from 'react';
import { BAND_THEMES } from '../../dist/bands.mjs';
import { isSongPool, normalizeCharacterPool, SONG_POOLS } from '../../dist/song-pools.mjs';
import { BandGlyph, type BandTheme } from './BandArtwork';
import bangdreamLogo from './assets/pool-logos/bangdream.png?url&no-inline';
import ourNotesLogo from './assets/pool-logos/our-notes.webp?url&no-inline';
import Page from './components/Page';
import CharacterPoolPicker from './components/CharacterPoolPicker';
import type { QuizMode } from './types';
import './song-lobby.css';

const POOL_KEYS = { song: 'bangyiba.songPool', character: 'bangyiba.characterPool' };
const POOL_LOGOS: Partial<Record<string, string>> = { bangdream: bangdreamLogo, 'our-notes': ourNotesLogo };

function savedPool(mode: QuizMode, initialPool: string): string | null {
  try {
    const selection = localStorage.getItem(POOL_KEYS[mode]);
    if (mode === 'character') return selection === '' ? null : normalizeCharacterPool(selection) ?? initialPool;
    return selection && isSongPool(selection) ? selection : initialPool;
  } catch { return initialPool; }
}

export default function PoolLobby({ mode, countEntries, initialPool, nav }: {
  mode: QuizMode;
  countEntries: (id: string) => number;
  initialPool: string;
  nav: ReactNode;
}) {
  const isCharacter = mode === 'character';
  const key = POOL_KEYS[mode];
  const pools = isCharacter ? [] : SONG_POOLS.map(pool => ({ ...pool, count: countEntries(pool.id) }));
  const [selected, setSelected] = useState(() => savedPool(mode, initialPool));
  const selectedPool = isCharacter ? (selected && countEntries(selected) > 0 ? selected : null)
    : (pools.find(pool => pool.id === selected && pool.count > 0) ?? pools.find(pool => pool.count > 0))?.id;

  const choose = (id: string | null) => {
    setSelected(id);
    try { localStorage.setItem(key, id ?? ''); } catch { /* Selection continues in this tab. */ }
  };

  const start = () => {
    if (selectedPool) {
      choose(selectedPool);
      location.hash = mode + '/' + selectedPool;
    }
  };

  const action = (
    <div className="single-lobby-action">
      <button type="button" className="btn btn-lg btn-green" onClick={start} disabled={!selectedPool}>
        <Play size={17} aria-hidden="true" /> 开始
      </button>
    </div>
  );

  return (
    <Page title={isCharacter ? '选择角色题库' : '选择曲库'} nav={nav} className={'quiz-pool-lobby ' + mode + '-lobby'} dock={action}
      icon={isCharacter ? <User size={17} aria-hidden="true" /> : <Disc3 size={17} aria-hidden="true" />}>
      {isCharacter ? <CharacterPoolPicker pool={selected} onChange={choose} countEntries={countEntries} /> : [
        { label: '曲库范围', entries: pools.filter(pool => !pool.band) },
        { label: '乐队曲库', entries: pools.filter(pool => pool.band) },
      ].map(({ label, entries }) => (
        <div className="single-difficulty-grid" key={label} role="group" aria-label={label}>
          {entries.map(pool => {
            const active = selectedPool === pool.id;
            const logo = POOL_LOGOS[pool.id];
            const color = pool.band ? BAND_THEMES[pool.band].bright : 'var(--primary)';
            return (
              <button type="button" key={pool.id}
                className={`single-difficulty-option${active ? ' active' : ''}${logo ? ' song-pool-branded' : ''}`}
                style={{ '--diff-color': color } as CSSProperties} aria-pressed={active}
                disabled={pool.count === 0} onClick={() => choose(pool.id)}>
                <span className={'single-difficulty-icon' + (logo ? ' song-pool-logo' : '')} aria-hidden="true">
                  {logo ? <img src={logo} alt="" decoding="async" />
                    : pool.band ? <BandGlyph band={pool.band as BandTheme} /> : <Layers3 size={20} />}
                </span>
                <span className="single-difficulty-copy">
                  <strong>{pool.name}</strong>
                  <small>{pool.count} 首</small>
                </span>
                <span className="single-difficulty-check" aria-hidden="true">{active && <Check size={17} />}</span>
              </button>
            );
          })}
        </div>
      ))}
    </Page>
  );
}
