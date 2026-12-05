// Adapted from csgofriberg client/src/pages/SingleLobby.tsx at 4ef158e (AGPL-3.0).
import { Gamepad2, Play } from 'lucide-react';
import { type ReactNode, useMemo, useState } from 'react';
import { normalizeCharacterPool, normalizeSongPool, SONG_POOLS } from '../../dist/song-pools.mjs';
import Page from './components/Page';
import CharacterPoolPicker from './components/CharacterPoolPicker';
import GameModePicker from './components/GameModePicker';
import SongDifficultyPicker from './components/SongDifficultyPicker';
import SongPoolPicker from './components/SongPoolPicker';
import { useI18n } from './i18n';
import { songHash } from './songDifficulty';
import { previousCharacterPool } from './soloStorage';
import type { Entry, QuizMode, SongDifficulty } from './types';

const POOL_KEYS = { song: 'bangyiba.songPool', character: 'bangyiba.characterPool' };

function savedPool(mode: QuizMode, initialPool: string): string | null {
  try {
    const selection = localStorage.getItem(POOL_KEYS[mode]);
    if (selection === '') return null;
    const normalize = mode === 'character' ? normalizeCharacterPool : normalizeSongPool;
    return normalize(selection) ?? initialPool;
  } catch { return initialPool; }
}

export default function SoloLobby({ mode, countEntries, characters, nav, difficulty, onChange }: {
  mode: QuizMode;
  countEntries: (mode: QuizMode, id: string) => number;
  characters: Entry[];
  nav: ReactNode;
  difficulty: SongDifficulty;
  onChange: (mode: QuizMode, difficulty: SongDifficulty) => void;
}) {
  const { t } = useI18n();
  const isCharacter = mode === 'character';
  const [characterPool, setCharacterPool] = useState(() => savedPool('character', previousCharacterPool(characters)));
  const [songPool, setSongPool] = useState(() => savedPool('song', 'all'));
  const songPools = useMemo(() => SONG_POOLS.map(pool => ({ ...pool, count: countEntries('song', pool.id) })), [countEntries]);
  const hasSongTracks = songPools.some(pool => pool.count > 0);
  const selected = isCharacter ? characterPool : songPool;
  const count = selected ? countEntries(mode, selected) : 0;

  const choose = (id: string | null) => {
    if (isCharacter) setCharacterPool(id);
    else setSongPool(id);
    try { localStorage.setItem(POOL_KEYS[mode], id ?? ''); } catch { /* Selection continues in this tab. */ }
  };

  const start = () => {
    if (selected && count > 0) {
      choose(selected);
      location.hash = isCharacter ? '#character/' + selected : songHash(difficulty, selected);
    }
  };

  const action = (
    <div className="dock-actions">
      <button type="button" className="btn btn-lg btn-primary" onClick={start} disabled={count === 0}>
        <Play size={18} aria-hidden="true" fill="currentColor" />
        {t('开始')}
      </button>
    </div>
  );

  return (
    <Page title="单人模式" nav={nav} className="solo-lobby" dock={action} animate={false}
      icon={<Gamepad2 size={18} aria-hidden="true" />}>
      <div className="game-lobby stage-enter">
        <div className="lobby-rules">
          <GameModePicker value={mode} onChange={next => onChange(next, difficulty)} hasSongTracks={hasSongTracks} />
          {!isCharacter && <SongDifficultyPicker value={difficulty} onChange={next => onChange(mode, next)} />}
        </div>
        <fieldset className="picker-section">
          <legend>{t(isCharacter ? '角色池' : '曲池')}</legend>
          {isCharacter
            ? <CharacterPoolPicker pool={characterPool} onChange={choose} countEntries={id => countEntries('character', id)} characters={characters} />
            : <SongPoolPicker pools={songPools} value={songPool} count={count} onChange={choose} />}
        </fieldset>
      </div>
    </Page>
  );
}
