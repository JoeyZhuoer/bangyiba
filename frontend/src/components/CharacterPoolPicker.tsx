// Character pool cards adapted from csgofriberg SingleLobby.tsx at 4ef158e (AGPL-3.0).
import { Check, Layers3 } from 'lucide-react';
import type { CSSProperties } from 'react';
import { BAND_THEMES } from '../../../dist/bands.mjs';
import { characterPoolBands, characterPoolId, SONG_POOLS } from '../../../dist/song-pools.mjs';
import { BandGlyph, type BandTheme } from '../BandArtwork';
import bangdreamLogo from '../assets/pool-logos/bangdream.png?url&no-inline';
import ourNotesLogo from '../assets/pool-logos/our-notes.webp?url&no-inline';
import './character-pool-picker.css';

const PRESETS = SONG_POOLS.filter(option => !option.band);
const BANDS = SONG_POOLS.filter(option => option.band);
const PRESET_LOGOS: Partial<Record<string, string>> = { bangdream: bangdreamLogo, 'our-notes': ourNotesLogo };

export default function CharacterPoolPicker({ pool, onChange, countEntries, disabled }: {
  pool: string | null;
  onChange: (pool: string | null) => void;
  countEntries: (pool: string) => number;
  disabled?: boolean;
}) {
  const selected = new Set<string>(characterPoolBands(pool) ?? []);
  const total = pool ? countEntries(pool) : 0;

  function toggleBand(band: string, checked: boolean) {
    if (checked) selected.add(band);
    else selected.delete(band);
    onChange(characterPoolId([...selected]));
  }

  return (
    <div className="character-pool-picker">
      <div className="single-difficulty-grid" role="group" aria-label="角色题库范围">
        {PRESETS.map(preset => {
          const active = pool === preset.id;
          const logo = PRESET_LOGOS[preset.id];
          const count = countEntries(preset.id);
          return (
            <button key={preset.id} type="button"
              className={`single-difficulty-option${active ? ' active' : ''}${logo ? ' character-pool-branded' : ''}`}
              aria-pressed={active} disabled={disabled || count === 0} onClick={() => onChange(preset.id)}>
              <span className={`single-difficulty-icon${logo ? ' character-pool-logo' : ''}`} aria-hidden="true">
                {logo ? <img src={logo} alt="" decoding="async" /> : <Layers3 size={20} />}
              </span>
              <span className="single-difficulty-copy">
                <strong>{preset.id === 'all' ? '全部角色' : preset.name}</strong>
                <small>{count} 人</small>
              </span>
              <span className="single-difficulty-check" aria-hidden="true">{active && <Check size={17} />}</span>
            </button>
          );
        })}
      </div>
      <div className="character-pool-status">
        <span role="status">已选 <strong>{total}</strong> 人</span>
        <button type="button" className="btn btn-ghost btn-sm" disabled={disabled || !pool} onClick={() => onChange(null)}>清空</button>
      </div>
      <div className="single-difficulty-grid" role="group" aria-label="乐队角色题库">
        {BANDS.map(option => {
          const band = option.id;
          const count = countEntries(band);
          const checked = selected.has(band);
          return (
            <label key={band} className={`single-difficulty-option character-pool-band${checked ? ' active' : ''}`}
              style={{ '--diff-color': BAND_THEMES[band].bright } as CSSProperties}>
              <span className="single-difficulty-icon" aria-hidden="true"><BandGlyph band={band as BandTheme} /></span>
              <span className="single-difficulty-copy"><strong>{option.name}</strong><small>{count} 人</small></span>
              <input type="checkbox" checked={checked} disabled={disabled || count === 0}
                onChange={event => toggleBand(band, event.target.checked)} />
            </label>
          );
        })}
      </div>
    </div>
  );
}
