import { BAND_NAMES, INSTRUMENT_NAMES } from '../../dist/bands.mjs';
import type { characterComparison } from '../../dist/game.mjs';
import type { GuessCell, GuessLevel } from './components/GuessBoard';
import type { Entry } from './types';

export type CharacterFeedback = ReturnType<typeof characterComparison>;

const DAY_DETAILS = { earlier: '同月更早', later: '同月更晚' };
const INSTRUMENT_LABELS: Record<string, string> = INSTRUMENT_NAMES;
const LEVELS: Record<string, GuessLevel> = {
  match: 'correct', close: 'close', miss: 'wrong', earlier: 'lower', later: 'higher',
  higher: 'higher', lower: 'lower', unknown: 'unknown',
};
const AGE_TAGS = { higher: '更大', lower: '更小', close: '范围重叠' };
const HEIGHT_TAGS = { higher: '更高', lower: '更矮' };
const UNKNOWN_VALUE = '未公开';

export const CHARACTER_COLUMNS = [
  { key: 'band', label: '乐队' }, { key: 'instrument', label: '担当' }, { key: 'birthday', label: '生日' },
  { key: 'school', label: '学校' }, { key: 'age', label: '年龄' }, { key: 'height', label: '身高' },
] as const;

function valuesFor(entry?: Entry) {
  const [month, day] = (entry?.birthday ?? '').split('-').map(Number);
  const age = entry?.age != null ? `${entry.age} 岁`
    : entry?.ageRange ? `${entry.ageRange.join('–')} 岁（按学年推算）` : UNKNOWN_VALUE;
  return {
    band: entry ? BAND_NAMES[entry.band] ?? entry.band : UNKNOWN_VALUE,
    instrument: entry?.instruments?.map(role => INSTRUMENT_LABELS[role] ?? role).join('、') || UNKNOWN_VALUE,
    birthday: month && day ? `${month} 月 ${day} 日` : UNKNOWN_VALUE,
    school: entry?.school || UNKNOWN_VALUE,
    age,
    height: entry?.height != null ? `${entry.height} cm` : UNKNOWN_VALUE,
  };
}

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

export function characterClueCells(entry: Entry | undefined, feedback: Partial<CharacterFeedback>): GuessCell[] {
  const values = valuesFor(entry);
  const details = characterClueDetails(feedback);
  return CHARACTER_COLUMNS.map(({ key }) => {
    const direction = feedback[key];
    const numericDirection = direction === 'higher' || direction === 'lower' ? direction : undefined;
    const ageDirection = direction === 'close' ? direction : numericDirection;
    const tag = key === 'age' && ageDirection ? AGE_TAGS[ageDirection]
      : key === 'height' && numericDirection ? HEIGHT_TAGS[numericDirection] : undefined;
    const detail = key === 'instrument' || key === 'birthday' ? details[key] : undefined;
    const level = direction ? LEVELS[direction] : key === 'school' || key === 'age' || key === 'height' ? 'unknown' : undefined;
    return { key, text: values[key], level, tag, detail };
  });
}

export function characterAnswerDetails(entry: Entry) {
  const values = valuesFor(entry);
  const [month, day] = (entry.ageAsOf ?? '').split('-').map(Number);
  if (entry.age != null && month && day) values.age += `（按 ${month} 月 ${day} 日推算）`;
  return CHARACTER_COLUMNS.map(({ key, label }) => ({ label, value: values[key] }));
}
