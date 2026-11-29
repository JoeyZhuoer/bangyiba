// Song pool cards adapted from csgofriberg SingleLobby.tsx at 4ef158e (AGPL-3.0).
import { Layers3 } from 'lucide-react';
import { useId } from 'react';
import { songPoolBands, songPoolId } from '../../../dist/song-pools.mjs';
import { BandGlyph, type BandTheme, bandColors } from '../BandArtwork';
import { localBandName, localPoolName, useI18n, type Messages } from '../i18n';
import ChoiceCard from './ChoiceCard';
import { PRESET_INK, PRESET_LOGOS } from './CharacterPoolPicker';

export interface SongPoolOption { id: string; name: string; band?: string; count: number }
const messages: Messages = { '已选 {count} 首': ['{count}曲を選択中', 'Selected {count} songs'] };

export default function SongPoolPicker({ pools, value, count, onChange, disabled }: {
  pools: readonly SongPoolOption[];
  value: string | null;
  count: number;
  onChange: (pool: string | null) => void;
  disabled?: boolean;
}) {
  const { t, language } = useI18n(messages);
  const name = useId();
  const selected = new Set<string>(songPoolBands(value) ?? []);
  const [beforeCount, afterCount] = t('已选 {count} 首').split('{count}');

  function toggleBand(band: string, checked: boolean) {
    if (checked) selected.add(band);
    else selected.delete(band);
    onChange(songPoolId([...selected]));
  }

  return (
    <div className="pool-picker">
      <div className="pool-toolbar">
        <div className="pool-presets" role="group" aria-label={t('快速选择')}>
          {pools.filter(pool => !pool.band).map(pool => {
            const logo = PRESET_LOGOS[pool.id];
            return (
              <button key={pool.id} type="button" className="preset-chip" aria-pressed={value === pool.id}
                disabled={disabled} onClick={() => onChange(pool.id)}>
                {logo ? <img src={logo} alt="" decoding="async" data-logo-ink={PRESET_INK[pool.id] ?? 'dark'} /> : <Layers3 size={16} aria-hidden="true" />}
                <span>{localPoolName(pool.id, 'song', language)}</span>
                <span className="preset-count">{t('{count} 首', { count: pool.count })}</span>
              </button>
            );
          })}
        </div>
        <div className="pool-summary" data-empty={count === 0}>
          <span role="status">{beforeCount}<strong>{count}</strong>{afterCount}</span>
          <button type="button" className="btn btn-ghost btn-sm" disabled={disabled || !value} onClick={() => onChange(null)}>{t('清空')}</button>
        </div>
      </div>
      <fieldset className="choice-grid tile-grid" disabled={disabled}>
        <legend className="sr-only">{t('乐队')}</legend>
        {pools.filter(pool => pool.band).map(pool => (
          <ChoiceCard key={pool.id} type="checkbox" layout="tile" name={name} value={pool.id}
            checked={selected.has(pool.id)} onChange={checked => toggleBand(pool.id, checked)}
            style={bandColors(pool.band)} media={<BandGlyph band={pool.band as BandTheme} />}
            title={localBandName(pool.id, language)} meta={t('{count} 首', { count: pool.count })} />
        ))}
      </fieldset>
    </div>
  );
}
