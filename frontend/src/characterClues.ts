import { INSTRUMENT_NAMES } from '../../dist/bands.mjs';
import type { characterComparison } from '../../dist/game.mjs';

export type CharacterFeedback = ReturnType<typeof characterComparison>;

const DAY_DETAILS = { earlier: '同月更早', later: '同月更晚' };
const INSTRUMENT_LABELS: Record<string, string> = INSTRUMENT_NAMES;

export function characterClueDetails(feedback: Partial<CharacterFeedback>): {
  instrument?: string;
  birthday?: string;
} {
  const shared = feedback.instrument === 'close' ? feedback.instrumentOverlap : undefined;
  const day = feedback.birthday === 'close' ? feedback.birthdayDay : undefined;
  return {
    instrument: shared?.length
      ? '共同担当 ' + shared.map(role => INSTRUMENT_LABELS[role] ?? role).join('、')
      : undefined,
    birthday: day ? DAY_DETAILS[day] : undefined,
  };
}
