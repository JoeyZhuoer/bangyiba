// Adapted from csgofriberg client/src/pages/SingleLobby.tsx at 4ef158e (AGPL-3.0).
import { Disc3, Play, User } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { normalizeCharacterPool, normalizeSongPool, SONG_POOLS } from '../../dist/song-pools.mjs';
import Page from './components/Page';
import CharacterPoolPicker from './components/CharacterPoolPicker';
import SongDifficultyPicker from './components/SongDifficultyPicker';
import SongPoolPicker from './components/SongPoolPicker';
import { useI18n, type Messages } from './i18n';
import { songHash } from './songDifficulty';
import type { Entry, QuizMode, SongDifficulty } from './types';

const POOL_KEYS = { song: 'bangyiba.songPool', character: 'bangyiba.characterPool' };
const messages: Messages = {
  '暂无可用曲池': ['利用できる楽曲プールがありません', 'No song pool available'],
  '选择角色题库': ['出題するキャラクターを選択', 'Choose a Character Pool'],
  '选择曲池': ['楽曲プールを選択', 'Choose a Song Pool'],
};

function savedPool(mode: QuizMode, initialPool: string): string | null {
  try {
    const selection = localStorage.getItem(POOL_KEYS[mode]);
    if (selection === '') return null;
    const normalize = mode === 'character' ? normalizeCharacterPool : normalizeSongPool;
    return normalize(selection) ?? initialPool;
  } catch { return initialPool; }
}

export default function PoolLobby({ mode, countEntries, initialPool, characters, nav, difficulty, onDifficultyChange }: {
  mode: QuizMode;
  countEntries: (id: string) => number;
  initialPool: string;
  characters: readonly Entry[];
  nav: ReactNode;
  difficulty: SongDifficulty;
  onDifficultyChange: (difficulty: SongDifficulty) => void;
}) {
  const { t } = useI18n(messages);
  const isCharacter = mode === 'character';
  const key = POOL_KEYS[mode];
  const pools = isCharacter ? [] : SONG_POOLS.map(pool => ({ ...pool, count: countEntries(pool.id) }));
  const [selected, setSelected] = useState(() => savedPool(mode, initialPool));
  const count = selected ? countEntries(selected) : 0;
  const selectedPool = count > 0 ? selected : null;

  const choose = (id: string | null) => {
    setSelected(id);
    try { localStorage.setItem(key, id ?? ''); } catch { /* Selection continues in this tab. */ }
  };

  const start = () => {
    if (selectedPool) {
      choose(selectedPool);
      location.hash = isCharacter ? 'character/' + selectedPool : songHash(difficulty, selectedPool);
    }
  };

  const action = (
    <div className="dock-actions">
      <span className="dock-hint" data-warn={!selectedPool}>
        {selectedPool ? '' : t(isCharacter ? '至少选择一支乐队' : '暂无可用曲池')}
      </span>
      <button type="button" className="btn btn-lg btn-primary" onClick={start} disabled={!selectedPool}>
        <Play size={18} aria-hidden="true" fill="currentColor" />
        {t('开始')}{selectedPool && <span className="btn-count">{t(isCharacter ? '{count} 人' : '{count} 首', { count })}</span>}
      </button>
    </div>
  );

  return (
    <Page title={t(isCharacter ? '猜角色' : '分轨猜曲')} nav={nav} className={'pool-lobby ' + mode + '-lobby'} dock={action}
      icon={isCharacter ? <User size={18} aria-hidden="true" /> : <Disc3 size={18} aria-hidden="true" />}>
      <header className="picker-intro">
        <h2>{t(isCharacter ? '选择角色题库' : '选择曲池')}</h2>
        {!isCharacter && <SongDifficultyPicker value={difficulty} onChange={onDifficultyChange} />}
      </header>
      {isCharacter
        ? <CharacterPoolPicker pool={selected} onChange={choose} countEntries={countEntries} characters={characters} />
        : <SongPoolPicker pools={pools} value={selected} count={count} onChange={choose} />}
    </Page>
  );
}
