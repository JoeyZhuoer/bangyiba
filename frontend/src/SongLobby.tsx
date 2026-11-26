// Adapted from csgofriberg client/src/pages/SingleLobby.tsx at 4ef158e (AGPL-3.0).
import { Disc3, Play, User } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { isSongPool, normalizeCharacterPool, SONG_POOLS } from '../../dist/song-pools.mjs';
import Page from './components/Page';
import CharacterPoolPicker from './components/CharacterPoolPicker';
import SongPoolPicker from './components/SongPoolPicker';
import type { Entry, QuizMode } from './types';

const POOL_KEYS = { song: 'bangyiba.songPool', character: 'bangyiba.characterPool' };

function savedPool(mode: QuizMode, initialPool: string): string | null {
  try {
    const selection = localStorage.getItem(POOL_KEYS[mode]);
    if (mode === 'character') return selection === '' ? null : normalizeCharacterPool(selection) ?? initialPool;
    return selection && isSongPool(selection) ? selection : initialPool;
  } catch { return initialPool; }
}

export default function PoolLobby({ mode, countEntries, initialPool, characters, nav }: {
  mode: QuizMode;
  countEntries: (id: string) => number;
  initialPool: string;
  characters: readonly Entry[];
  nav: ReactNode;
}) {
  const isCharacter = mode === 'character';
  const key = POOL_KEYS[mode];
  const pools = isCharacter ? [] : SONG_POOLS.map(pool => ({ ...pool, count: countEntries(pool.id) }));
  const [selected, setSelected] = useState(() => savedPool(mode, initialPool));
  const selectedPool = isCharacter ? (selected && countEntries(selected) > 0 ? selected : null)
    : (pools.find(pool => pool.id === selected && pool.count > 0) ?? pools.find(pool => pool.count > 0))?.id;
  const count = selectedPool ? countEntries(selectedPool) : 0;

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
    <div className="dock-actions">
      <span className="dock-hint" data-warn={!selectedPool}>
        {selectedPool ? (isCharacter ? '答案和候选都来自所选乐队' : '每题 15 秒，最多三次机会')
          : isCharacter ? '至少选择一支乐队' : '暂无可用曲池'}
      </span>
      <button type="button" className="btn btn-lg btn-primary" onClick={start} disabled={!selectedPool}>
        <Play size={18} aria-hidden="true" fill="currentColor" />
        开始{selectedPool && <span className="btn-count">{count} {isCharacter ? '人' : '首'}</span>}
      </button>
    </div>
  );

  return (
    <Page title={isCharacter ? '猜角色' : '分轨猜曲'} nav={nav} className={'pool-lobby ' + mode + '-lobby'} dock={action}
      icon={isCharacter ? <User size={18} aria-hidden="true" /> : <Disc3 size={18} aria-hidden="true" />}>
      <header className="picker-intro">
        <h2>{isCharacter ? '选择角色题库' : '选择曲池'}</h2>
        <p>{isCharacter ? '可以多选乐队，不同组合分别保存进度。' : '首次只有鼓，每猜错一次加入贝斯、吉他。'}</p>
      </header>
      {isCharacter
        ? <CharacterPoolPicker pool={selected} onChange={choose} countEntries={countEntries} characters={characters} />
        : <SongPoolPicker pools={pools} value={selectedPool} onChange={choose} />}
    </Page>
  );
}
