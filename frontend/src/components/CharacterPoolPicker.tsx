// Character pool cards adapted from csgofriberg SingleLobby.tsx at 4ef158e (AGPL-3.0).
import { Layers3 } from 'lucide-react';
import { useId } from 'react';
import { characterPoolBands, characterPoolId, SONG_POOLS } from '../../../dist/song-pools.mjs';
import { BandGlyph, type BandTheme, bandColors, CharacterAvatar } from '../BandArtwork';
import bangdreamLogo from '../assets/pool-logos/bangdream.png?url&no-inline';
import ourNotesLogo from '../assets/pool-logos/our-notes.webp?url&no-inline';
import { localBandName, localPoolName, useI18n, type Messages } from '../i18n';
import type { Entry } from '../types';
import ChoiceCard from './ChoiceCard';
import VoiceAvatar from './VoiceAvatar';

const PRESETS = SONG_POOLS.filter(option => !option.band);
const BANDS = SONG_POOLS.filter(option => option.band);
export const PRESET_LOGOS: Partial<Record<string, string>> = { bangdream: bangdreamLogo, 'our-notes': ourNotesLogo };
// Our Notes 标志是浅色字，浅色主题下需要深色底板。
export const PRESET_INK: Partial<Record<string, 'light' | 'dark'>> = { 'our-notes': 'light' };
const messages: Messages = {
  '已选 {count} 人': ['{count}人を選択中', 'Selected {count} characters'],
  '已选 {count} 位声优': ['{count}人の声優を選択中', 'Selected voice actors ({count})'],
};

export default function CharacterPoolPicker({ pool, onChange, countEntries, entries, mode = 'character', disabled }: {
  pool: string | null;
  onChange: (pool: string | null) => void;
  countEntries: (pool: string) => number;
  entries: readonly Entry[];
  mode?: 'character' | 'voice';
  disabled?: boolean;
}) {
  const { t, language } = useI18n(messages);
  const Avatar = mode === 'voice' ? VoiceAvatar : CharacterAvatar;
  const name = useId();
  const selected = new Set<string>(characterPoolBands(pool) ?? []);
  const total = pool ? countEntries(pool) : 0;
  const [beforeCount, afterCount] = t(mode === 'voice' ? '已选 {count} 位声优' : '已选 {count} 人').split('{count}');

  function toggleBand(band: string, checked: boolean) {
    if (checked) selected.add(band);
    else selected.delete(band);
    onChange(characterPoolId([...selected]));
  }

  return (
    <div className="pool-picker">
      <div className="pool-toolbar">
        <div className="pool-presets" role="group" aria-label={t('快速选择')}>
          {PRESETS.map(preset => {
            const logo = PRESET_LOGOS[preset.id];
            const count = countEntries(preset.id);
            return (
              <button key={preset.id} type="button" className="preset-chip" aria-pressed={pool === preset.id}
                disabled={disabled || count === 0} onClick={() => onChange(preset.id)}>
                {logo ? <img src={logo} alt="" decoding="async" data-logo-ink={PRESET_INK[preset.id] ?? 'dark'} /> : <Layers3 size={16} aria-hidden="true" />}
                <span>{localPoolName(preset.id, mode, language)}</span>
                <span className="preset-count">{count}</span>
              </button>
            );
          })}
        </div>
        <div className="pool-summary" data-empty={total === 0}>
          <span role="status">{total ? <>{beforeCount}<strong>{total}</strong>{afterCount}</> : t('至少选择一支乐队')}</span>
          <button type="button" className="btn btn-ghost btn-sm" disabled={disabled || !pool} onClick={() => onChange(null)}>{t('清空')}</button>
        </div>
      </div>
      <fieldset className="choice-grid tile-grid" disabled={disabled}>
        <legend className="sr-only">{t('乐队')}</legend>
        {BANDS.map(option => {
          const band = option.id as Exclude<BandTheme, 'blast'>;
          const count = countEntries(band);
          const members = entries.filter(entry => entry.band === band);
          return (
            <ChoiceCard key={band} type="checkbox" layout="tile" name={name} value={band} checked={selected.has(band)}
              disabled={count === 0} onChange={checked => toggleBand(band, checked)}
              style={bandColors(band)} media={<BandGlyph band={band} />}
              title={localBandName(band, language)} meta={t('{count} 人', { count })}
              extra={<span className="choice-avatars" aria-hidden="true">
                {members.slice(0, 5).map(entry => <Avatar key={entry.id} entry={entry} size="sm" />)}
              </span>} />
          );
        })}
      </fieldset>
    </div>
  );
}
