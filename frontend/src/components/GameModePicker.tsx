import { Disc3, UsersRound } from 'lucide-react';
import { useId } from 'react';
import { useI18n } from '../i18n';
import type { QuizMode } from '../types';
import ChoiceCard from './ChoiceCard';

export const GAME_MODE_LABELS = { character: '猜角色', song: '分轨猜曲' } as const;

export default function GameModePicker({ value, onChange, hasSongTracks, disabled }: {
  value: QuizMode;
  onChange: (mode: QuizMode) => void;
  hasSongTracks: boolean;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const name = useId();

  return <fieldset className="picker-section" disabled={disabled}>
    <legend>{t('玩法')}</legend>
    <div className="choice-grid" data-cols="2">
      <ChoiceCard type="radio" name={name} value="character" checked={value === 'character'}
        onChange={() => onChange('character')} media={<UsersRound size={22} />} title={t(GAME_MODE_LABELS.character)} />
      <ChoiceCard type="radio" name={name} value="song" checked={value === 'song'} disabled={!hasSongTracks}
        onChange={() => onChange('song')} media={<Disc3 size={22} />} title={t(GAME_MODE_LABELS.song)}
        meta={hasSongTracks ? undefined : t('音轨准备中')} />
    </div>
  </fieldset>;
}
