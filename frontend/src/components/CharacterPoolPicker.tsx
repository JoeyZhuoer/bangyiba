// Character pool cards adapted from csgofriberg SingleLobby.tsx at 4ef158e (AGPL-3.0).
import { Layers3 } from 'lucide-react';
import { useId } from 'react';
import { BAND_THEMES } from '../../../dist/bands.mjs';
import { characterPoolBands, characterPoolId, SONG_POOLS } from '../../../dist/song-pools.mjs';
import { BandGlyph, type BandTheme, bandColors, CharacterAvatar } from '../BandArtwork';
import bangdreamLogo from '../assets/pool-logos/bangdream.png?url&no-inline';
import ourNotesLogo from '../assets/pool-logos/our-notes.webp?url&no-inline';
import type { Entry } from '../types';
import ChoiceCard from './ChoiceCard';

const PRESETS = SONG_POOLS.filter(option => !option.band);
const BANDS = SONG_POOLS.filter(option => option.band);
export const PRESET_LOGOS: Partial<Record<string, string>> = { bangdream: bangdreamLogo, 'our-notes': ourNotesLogo };
// Our Notes 标志是浅色字，浅色主题下需要深色底板。
export const PRESET_INK: Partial<Record<string, 'light' | 'dark'>> = { 'our-notes': 'light' };

export default function CharacterPoolPicker({ pool, onChange, countEntries, characters = [], disabled }: {
  pool: string | null;
  onChange: (pool: string | null) => void;
  countEntries: (pool: string) => number;
  characters?: readonly Entry[];
  disabled?: boolean;
}) {
  const name = useId();
  const selected = new Set<string>(characterPoolBands(pool) ?? []);
  const total = pool ? countEntries(pool) : 0;

  function toggleBand(band: string, checked: boolean) {
    if (checked) selected.add(band);
    else selected.delete(band);
    onChange(characterPoolId([...selected]));
  }

  return (
    <div className="pool-picker">
      <div className="pool-toolbar">
        <div className="pool-presets" role="group" aria-label="快速选择">
          {PRESETS.map(preset => {
            const logo = PRESET_LOGOS[preset.id];
            const count = countEntries(preset.id);
            return (
              <button key={preset.id} type="button" className="preset-chip" aria-pressed={pool === preset.id}
                disabled={disabled || count === 0} onClick={() => onChange(preset.id)}>
                {logo ? <img src={logo} alt="" decoding="async" data-logo-ink={PRESET_INK[preset.id] ?? 'dark'} /> : <Layers3 size={16} aria-hidden="true" />}
                <span>{preset.id === 'all' ? '全部角色' : preset.name}</span>
                <span className="preset-count">{count}</span>
              </button>
            );
          })}
        </div>
        <div className="pool-summary" data-empty={total === 0}>
          <span role="status">{total ? <>已选 <strong>{total}</strong> 人</> : '至少选择一支乐队'}</span>
          <button type="button" className="btn btn-ghost btn-sm" disabled={disabled || !pool} onClick={() => onChange(null)}>清空</button>
        </div>
      </div>
      <fieldset className="choice-grid tile-grid" disabled={disabled}>
        <legend className="sr-only">乐队</legend>
        {BANDS.map(option => {
          const band = option.id as Exclude<BandTheme, 'blast'>;
          const count = countEntries(band);
          const members = characters.filter(entry => entry.band === band);
          return (
            <ChoiceCard key={band} type="checkbox" layout="tile" name={name} value={band} checked={selected.has(band)}
              disabled={count === 0} onChange={checked => toggleBand(band, checked)}
              style={bandColors(band)} media={<BandGlyph band={band} />}
              title={BAND_THEMES[band].name} meta={count + ' 人'}
              extra={<span className="choice-avatars" aria-hidden="true">
                {members.slice(0, 5).map(entry => <CharacterAvatar key={entry.id} entry={entry} size="sm" />)}
              </span>} />
          );
        })}
      </fieldset>
    </div>
  );
}
