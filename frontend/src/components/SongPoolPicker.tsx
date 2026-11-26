// Song pool cards adapted from csgofriberg SingleLobby.tsx at 4ef158e (AGPL-3.0).
import { Layers3 } from 'lucide-react';
import { useId } from 'react';
import { songPoolBands, songPoolId } from '../../../dist/song-pools.mjs';
import { BandGlyph, type BandTheme, bandColors } from '../BandArtwork';
import ChoiceCard from './ChoiceCard';
import { PRESET_LOGOS } from './CharacterPoolPicker';

export interface SongPoolOption { id: string; name: string; band?: string; count: number }

export default function SongPoolPicker({ pools, value, count, onChange, disabled }: {
  pools: readonly SongPoolOption[];
  value: string | null;
  count: number;
  onChange: (pool: string | null) => void;
  disabled?: boolean;
}) {
  const name = useId();
  const selected = new Set<string>(songPoolBands(value) ?? []);

  function toggleBand(band: string, checked: boolean) {
    if (checked) selected.add(band);
    else selected.delete(band);
    onChange(songPoolId([...selected]));
  }

  return (
    <div className="pool-picker">
      <div className="pool-toolbar">
        <div className="pool-presets" role="group" aria-label="快速选择">
          {pools.filter(pool => !pool.band).map(pool => {
            const logo = PRESET_LOGOS[pool.id];
            return (
              <button key={pool.id} type="button" className="preset-chip" aria-pressed={value === pool.id}
                disabled={disabled} onClick={() => onChange(pool.id)}>
                {logo ? <img src={logo} alt="" decoding="async" /> : <Layers3 size={16} aria-hidden="true" />}
                <span>{pool.name}</span>
                <span className="preset-count">{pool.count} 首</span>
              </button>
            );
          })}
        </div>
        <div className="pool-summary" data-empty={count === 0}>
          <span role="status">已选 <strong>{count}</strong> 首</span>
          <button type="button" className="btn btn-ghost btn-sm" disabled={disabled || !value} onClick={() => onChange(null)}>清空</button>
        </div>
      </div>
      <fieldset className="choice-grid" disabled={disabled}>
        <legend className="sr-only">乐队</legend>
        {pools.filter(pool => pool.band).map(pool => (
          <ChoiceCard key={pool.id} type="checkbox" name={name} value={pool.id}
            checked={selected.has(pool.id)} onChange={checked => toggleBand(pool.id, checked)}
            style={bandColors(pool.band)} media={<BandGlyph band={pool.band as BandTheme} />}
            title={pool.name} meta={pool.count + ' 首'} />
        ))}
      </fieldset>
    </div>
  );
}
