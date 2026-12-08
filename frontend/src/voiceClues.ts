import { voiceAge, type voiceComparison } from '../../dist/voice-quiz.mjs';
import { formatInstrumentList } from './characterClues';
import type { GuessCell, GuessLevel } from './components/GuessBoard';
import { localBandName, translate, type Language, type Messages } from './i18n';
import type { Entry } from './types';

export type VoiceFeedback = ReturnType<typeof voiceComparison>;
export const VOICE_LEGEND = ['correct', 'close', 'wrong', 'higher', 'lower'] as const;

const levels: Record<string, GuessLevel> = {
  match: 'correct', close: 'close', miss: 'wrong', unknown: 'unknown',
  higher: 'higher', lower: 'lower', later: 'higher', earlier: 'lower',
};
const hints: Partial<Record<keyof VoiceFeedback, Record<string, string>>> = {
  age: { higher: '年龄更大', lower: '年龄更小' },
  height: { higher: '更高', lower: '更矮' },
  origin: { close: '同一地区' },
  birthday: { later: '生日更晚', earlier: '生日更早' },
};
const messages: Messages = {
  '{age} 岁': ['{age}歳', '{age} years old'],
  '{month} 月 {day} 日': ['{month}月{day}日', '{month}/{day}'],
  '同一地区': ['同じ地方', 'Same region'],
  '年龄更大': ['年上', 'Older'], '年龄更小': ['年下', 'Younger'],
  '更高': ['より高い', 'Taller'], '更矮': ['より低い', 'Shorter'],
  '生日更晚': ['誕生日は後', 'Later birthday'], '生日更早': ['誕生日は前', 'Earlier birthday'],
};
const originNames: Record<string, string> = {
  京都府: 'Kyoto', 佐賀県: 'Saga', 兵庫県: 'Hyogo', 千葉県: 'Chiba', 和歌山県: 'Wakayama', 埼玉県: 'Saitama',
  大阪府: 'Osaka', 奈良県: 'Nara', 宮城県: 'Miyagi', 山形県: 'Yamagata', 山梨県: 'Yamanashi',
  岐阜県: 'Gifu', 岡山県: 'Okayama', 愛知県: 'Aichi', 東京都: 'Tokyo', 沖縄県: 'Okinawa',
  神奈川県: 'Kanagawa', 福岡県: 'Fukuoka', 秋田県: 'Akita', 茨城県: 'Ibaraki', 栃木県: 'Tochigi', 静岡県: 'Shizuoka',
  鳥取県: 'Tottori',
};
const simplifiedKanji: Record<string, string> = { 県: '县', 葉: '叶', 宮: '宫', 岡: '冈', 愛: '爱', 東: '东', 沖: '冲', 縄: '绳', 鳥: '鸟' };

export const VOICE_COLUMNS = [
  { key: 'band', label: '乐队' }, { key: 'instrument', label: '担当' }, { key: 'age', label: '年龄' },
  { key: 'height', label: '身高' }, { key: 'agency', label: '事务所' },
  { key: 'origin', label: '出身地' }, { key: 'birthday', label: '生日' },
] as const;

function values(entry: Entry | undefined, language: Language) {
  const t = (label: string, params?: Record<string, string | number>) => translate(language, label, params, messages);
  const unknown = '/';
  const age = voiceAge(entry?.birthDate);
  const origin = entry?.origin;
  const [month, day] = (entry?.birthday ?? '').split('-').map(Number);
  return { band: entry ? localBandName(entry.band, language) : unknown,
    instrument: formatInstrumentList(entry?.instruments, language),
    age: age === null ? unknown : t('{age} 岁', { age }),
    height: entry?.height != null ? `${entry.height} cm` : unknown, agency: entry?.agency ?? unknown,
    origin: !origin ? unknown : language === 'en' ? originNames[origin] ?? origin
      : language === 'zh' ? origin.replace(/[県葉宮岡愛東沖縄鳥]/g, char => simplifiedKanji[char]) : origin,
    birthday: month && day ? t('{month} 月 {day} 日', { month, day }) : unknown,
  };
}

export function voiceClueCells(entry: Entry | undefined, feedback: Partial<VoiceFeedback>, language: Language): GuessCell[] {
  const text = values(entry, language);
  return VOICE_COLUMNS.map(({ key }) => {
    const direction = feedback[key] ?? 'unknown';
    const hint = hints[key]?.[direction];
    return { key, text: text[key], level: levels[direction],
      tag: direction === 'unknown' ? null : hint && translate(language, hint, undefined, messages) };
  });
}

export function voiceAnswerDetails(entry: Entry, language: Language) {
  const text = values(entry, language);
  return VOICE_COLUMNS.filter(({ key }) => text[key]).map(({ key, label }) => ({ label: translate(language, label), value: text[key] }));
}
