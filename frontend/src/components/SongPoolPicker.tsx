// Song pool cards adapted from csgofriberg SingleLobby.tsx at 4ef158e (AGPL-3.0).
import { Layers3 } from 'lucide-react';
import { useId } from 'react';
import { BandGlyph, type BandTheme, bandColors } from '../BandArtwork';
import ChoiceCard from './ChoiceCard';
import { PRESET_INK, PRESET_LOGOS } from './CharacterPoolPicker';

export interface SongPoolOption { id: string; name: string; band?: string; count: number }

/** 曲池单选。有分轨的曲池做成方块；暂无分轨的乐队收在下方一行，只作说明。 */
export default function SongPoolPicker({ pools, value, onChange, disabled }: {
  pools: readonly SongPoolOption[];
  value: string | null | undefined;
  onChange: (pool: string) => void;
  disabled?: boolean;
}) {
  const name = useId();
  const playable = pools.filter(pool => pool.count > 0);
  const empty = pools.filter(pool => pool.count === 0);
  return (
    <div className="pool-picker">
      <fieldset className="choice-grid tile-grid" disabled={disabled}>
        <legend className="sr-only">曲池</legend>
        {playable.map(pool => {
          const logo = PRESET_LOGOS[pool.id];
          return (
            <ChoiceCard key={pool.id} type="radio" layout="tile" name={name} value={pool.id}
              checked={value === pool.id} onChange={() => onChange(pool.id)}
              style={pool.band ? bandColors(pool.band) : undefined}
              media={logo ? <img className="pool-logo" src={logo} alt="" decoding="async" data-logo-ink={PRESET_INK[pool.id] ?? 'dark'} />
                : pool.band ? <BandGlyph band={pool.band as BandTheme} /> : <Layers3 size={30} />}
              title={pool.name} meta={pool.count + ' 首'} />
          );
        })}
      </fieldset>
      {empty.length > 0 && (
        <div className="pool-empty">
          <span className="pool-empty-label">暂无分轨</span>
          <ul aria-label="暂无分轨的曲池">
            {empty.map(pool => <li key={pool.id}>
              {pool.band && <BandGlyph band={pool.band as BandTheme} />}{pool.name}
            </li>)}
          </ul>
        </div>
      )}
    </div>
  );
}
