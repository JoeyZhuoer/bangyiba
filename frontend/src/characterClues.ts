import { INSTRUMENT_NAMES } from '../../dist/bands.mjs';
import type { characterComparison } from '../../dist/game.mjs';
import type { GuessCell, GuessLevel } from './components/GuessBoard';
import { localBandName, translate, type Language, type Messages } from './i18n';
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
const messages: Messages = {
  '{age} 岁': ['{age}歳', '{age} years old'], '{month} 月 {day} 日': ['{month}月{day}日', '{month}/{day}'],
  '{range} 岁（按学年推算）': ['{range}歳（学年から推定）', '{range} years old (estimated from school year)'],
  '（按 {month} 月 {day} 日推算）': ['（{month}月{day}日時点）', ' (as of {month}/{day})'],
  '同月更早': ['同じ月の前の日', 'Earlier in the same month'], '同月更晚': ['同じ月の後の日', 'Later in the same month'],
  '共同担当 {roles}': ['共通の担当 {roles}', 'Shared roles: {roles}'],
  '更大': ['年上', 'Older'], '更小': ['年下', 'Younger'], '范围重叠': ['年齢範囲が重複', 'Age ranges overlap'],
  '更高': ['より高い', 'Taller'], '更矮': ['より低い', 'Shorter'],
  '花咲川女子学园': ['花咲川女子学園', 'Hanasakigawa Girls’ Academy'],
  '羽丘女子学园': ['羽丘女子学園', 'Haneoka Girls’ Academy'],
  '四叶女子大学': ['四葉女子大学', 'Yotsuba Women’s University'],
  '庆鹏女子大学': ['慶鵬女子大学', 'Keiho Women’s University'],
  '月之森女子学园': ['月ノ森女子学園', 'Tsukinomori Girls’ Academy'],
  '艺术学院高中': ['芸術学院高等部', 'Arts Academy High School'],
  '艺术学院初中': ['芸術学院中等部', 'Arts Academy Middle School'],
  '白雪学园': ['白雪学園', 'Shirayuki Academy'],
  '加茂川中央中学': ['加茂川中央中学校', 'Kamogawa Central Middle School'],
  '塞洛西亚国际学校': ['セロシア・インターナショナルスクール', 'Celosia International School'],
  '神田白八马学院': ['神田白八馬学院', 'Kanda Shirohachiuma Academy'],
  '水濑女子学园': ['水瀬女子学園', 'Minase Girls’ Academy'],
  '新樱女子大学': ['新桜女子大学', 'Shinzakura Women’s University'],
};

export const CHARACTER_COLUMNS = [
  { key: 'band', label: '乐队' }, { key: 'instrument', label: '担当' }, { key: 'birthday', label: '生日' },
  { key: 'school', label: '学校' }, { key: 'age', label: '年龄' }, { key: 'height', label: '身高' },
] as const;

export function formatInstrumentList(instruments: readonly string[] | undefined, language: Language) {
  return (instruments ?? []).map(role => translate(language, INSTRUMENT_LABELS[role] ?? role))
    .join(language === 'en' ? ', ' : '、');
}

function valuesFor(entry: Entry | undefined, language: Language) {
  const t = (key: string, values?: Record<string, string | number>) => translate(language, key, values, messages);
  const [month, day] = (entry?.birthday ?? '').split('-').map(Number);
  const unknown = t(UNKNOWN_VALUE);
  const age = entry?.age != null ? t('{age} 岁', { age: entry.age })
    : entry?.ageRange ? t('{range} 岁（按学年推算）', { range: entry.ageRange.join('–') }) : unknown;
  return {
    band: entry ? localBandName(entry.band, language) : unknown,
    instrument: formatInstrumentList(entry?.instruments, language) || unknown,
    birthday: month && day ? t('{month} 月 {day} 日', { month, day }) : unknown,
    school: entry?.school ? t(entry.school) : unknown,
    age,
    height: entry?.height != null ? `${entry.height} cm` : unknown,
  };
}

export function characterClueDetails(feedback: Partial<CharacterFeedback>, language: Language = 'zh'): {
  instrument?: string;
  birthday?: string;
} {
  const shared = feedback.instrument === 'close' ? feedback.instrumentOverlap : undefined;
  const day = feedback.birthday === 'close' ? feedback.birthdayDay : undefined;
  return {
    instrument: shared?.length ? translate(language, '共同担当 {roles}', {
      roles: formatInstrumentList(shared, language),
    }, messages) : undefined,
    birthday: day ? translate(language, DAY_DETAILS[day], undefined, messages) : undefined,
  };
}

export function characterClueCells(entry: Entry | undefined, feedback: Partial<CharacterFeedback>, language: Language = 'zh'): GuessCell[] {
  const values = valuesFor(entry, language);
  const details = characterClueDetails(feedback, language);
  return CHARACTER_COLUMNS.map(({ key }) => {
    const direction = feedback[key];
    const numericDirection = direction === 'higher' || direction === 'lower' ? direction : undefined;
    const ageDirection = direction === 'close' ? direction : numericDirection;
    const tag = key === 'age' && ageDirection ? AGE_TAGS[ageDirection]
      : key === 'height' && numericDirection ? HEIGHT_TAGS[numericDirection] : undefined;
    const detail = key === 'instrument' || key === 'birthday' ? details[key] : undefined;
    const level = direction ? LEVELS[direction] : key === 'school' || key === 'age' || key === 'height' ? 'unknown' : undefined;
    return { key, text: values[key], level, tag: tag && translate(language, tag, undefined, messages), detail };
  });
}

export function characterAnswerDetails(entry: Entry, language: Language = 'zh') {
  const values = valuesFor(entry, language);
  const [month, day] = (entry.ageAsOf ?? '').split('-').map(Number);
  if (entry.age != null && month && day) values.age += translate(language, '（按 {month} 月 {day} 日推算）', { month, day }, messages);
  return CHARACTER_COLUMNS.map(({ key, label }) => ({ label: translate(language, label), value: values[key] }));
}
