import { Disc3, Mic, UsersRound } from 'lucide-react';
import { useId } from 'react';
import { GAME_MODE_LABELS, useI18n } from '../i18n';
import type { QuizMode } from '../types';
import ChoiceCard from './ChoiceCard';

export default function GameModePicker({ value, onChange, hasSongTracks, hasVoiceActors, disabled }: {
  value: QuizMode;
  onChange: (mode: QuizMode) => void;
  hasSongTracks: boolean;
  hasVoiceActors: boolean;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const name = useId();

  return <fieldset className="picker-section" disabled={disabled}>
    <legend>{t('玩法')}</legend>
    <div className="choice-grid mode-choices">
      <ChoiceCard type="radio" name={name} value="character" checked={value === 'character'}
        onChange={() => onChange('character')} media={<UsersRound size={22} />} title={t(GAME_MODE_LABELS.character)} />
      <ChoiceCard type="radio" name={name} value="song" checked={value === 'song'} disabled={!hasSongTracks}
        onChange={() => onChange('song')} media={<Disc3 size={22} />} title={t(GAME_MODE_LABELS.song)}
        meta={hasSongTracks ? undefined : t('音轨准备中')} />
      <ChoiceCard type="radio" name={name} value="voice" checked={value === 'voice'} disabled={!hasVoiceActors}
        onChange={() => onChange('voice')} media={<Mic size={22} />} title={t(GAME_MODE_LABELS.voice)} />
    </div>
  </fieldset>;
}
