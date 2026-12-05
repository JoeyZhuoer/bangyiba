import { Flame, Gauge } from 'lucide-react';
import { useId } from 'react';
import { useI18n } from '../i18n';
import { SONG_DIFFICULTY_LABELS } from '../songDifficulty';
import type { SongDifficulty } from '../types';
import ChoiceCard from './ChoiceCard';

const DIFFICULTIES = ['normal', 'veteran'] as const;
const DIFFICULTY_ICONS = { normal: Gauge, veteran: Flame };

export default function SongDifficultyPicker({ value, onChange, disabled }: {
  value: SongDifficulty; onChange: (difficulty: SongDifficulty) => void;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const name = useId();
  return <fieldset className="picker-section" disabled={disabled}>
    <legend>{t('难度')}</legend>
    <div className="choice-grid" data-cols="2">
      {DIFFICULTIES.map(difficulty => {
        const Icon = DIFFICULTY_ICONS[difficulty];
        return <ChoiceCard key={difficulty} type="radio" name={name} value={difficulty}
          checked={value === difficulty} onChange={() => onChange(difficulty)}
          title={t(SONG_DIFFICULTY_LABELS[difficulty])} media={<Icon size={22} />} />;
      })}
    </div>
  </fieldset>;
}
