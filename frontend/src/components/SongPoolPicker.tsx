// Song pool cards adapted from csgofriberg SingleLobby.tsx at 4ef158e (AGPL-3.0).
import { Layers3 } from 'lucide-react';
import { useId } from 'react';
import { BandGlyph, type BandTheme, bandColors } from '../BandArtwork';
import ChoiceCard from './ChoiceCard';
import { PRESET_LOGOS } from './CharacterPoolPicker';

export interface SongPoolOption { id: string; name: string; band?: string; count: number }

/** 曲池单选。没有可出题曲目的曲池保持可见但不可选。 */
export default function SongPoolPicker({ pools, value, onChange, disabled }: {
  pools: readonly SongPoolOption[];
  value: string | null | undefined;
  onChange: (pool: string) => void;
  disabled?: boolean;
}) {
  const name = useId();
  const groups = [
    { label: '范围', entries: pools.filter(pool => !pool.band) },
    { label: '乐队', entries: pools.filter(pool => pool.band) },
  ];
  return (
    <div className="pool-picker">
      {groups.map(({ label, entries }) => (
        <fieldset key={label} className="choice-grid" disabled={disabled}>
          <legend className="sr-only">{label}</legend>
          {entries.map(pool => {
            const logo = PRESET_LOGOS[pool.id];
            return (
              <ChoiceCard key={pool.id} type="radio" name={name} value={pool.id}
                checked={value === pool.id} disabled={pool.count === 0} onChange={() => onChange(pool.id)}
                style={pool.band ? bandColors(pool.band) : undefined}
                media={logo ? <img className="pool-logo" src={logo} alt="" decoding="async" />
                  : pool.band ? <BandGlyph band={pool.band as BandTheme} /> : <Layers3 size={22} />}
                title={pool.name} meta={pool.count ? pool.count + ' 首' : '暂无分轨'} />
            );
          })}
        </fieldset>
      ))}
    </div>
  );
}
