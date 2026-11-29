import { useId } from 'react';
import { useI18n } from '../i18n';
import { SONG_DIFFICULTY_LABELS } from '../songDifficulty';
import type { SongDifficulty } from '../types';

export default function SongDifficultyPicker({ value, onChange, disabled }: {
  value: SongDifficulty; onChange: (difficulty: SongDifficulty) => void; disabled?: boolean;
}) {
  const { t } = useI18n();
  const name = useId();
  return <fieldset className="picker-section" disabled={disabled}>
    <legend className="sr-only">{t('难度')}</legend>
    <div className="segmented">
      {(['normal', 'veteran'] as const).map(difficulty => <label key={difficulty}>
        <input type="radio" name={name} value={difficulty} checked={value === difficulty}
          onChange={() => onChange(difficulty)} />
        {t(SONG_DIFFICULTY_LABELS[difficulty])}
      </label>)}
    </div>
  </fieldset>;
}
