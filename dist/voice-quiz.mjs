import { instrumentComparison, numericClue } from './game.mjs';

const prefecturesByRegion = [
  ['北海道'],
  ['青森県', '岩手県', '宮城県', '秋田県', '山形県', '福島県'],
  ['茨城県', '栃木県', '群馬県', '埼玉県', '千葉県', '東京都', '神奈川県'],
  ['新潟県', '富山県', '石川県', '福井県', '山梨県', '長野県', '岐阜県', '静岡県', '愛知県'],
  ['三重県', '滋賀県', '京都府', '大阪府', '兵庫県', '奈良県', '和歌山県'],
  ['鳥取県', '島根県', '岡山県', '広島県', '山口県'],
  ['徳島県', '香川県', '愛媛県', '高知県'],
  ['福岡県', '佐賀県', '長崎県', '熊本県', '大分県', '宮崎県', '鹿児島県', '沖縄県'],
];

export function voiceAge(birthDate, now = Date.now()) {
  if (typeof birthDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) return null;
  const [year, month, day] = birthDate.split('-').map(Number);
  const today = new Date(now + 9 * 60 * 60 * 1000);
  const beforeBirthday = today.getUTCMonth() + 1 < month
    || (today.getUTCMonth() + 1 === month && today.getUTCDate() < day);
  return today.getUTCFullYear() - year - Number(beforeBirthday);
}

function equalClue(guess, answer) {
  if (!guess || !answer) return 'unknown';
  return guess === answer ? 'match' : 'miss';
}

function originClue(guess, answer) {
  if (!guess || !answer) return 'unknown';
  if (guess === answer) return 'match';
  const sameRegion = prefecturesByRegion.some(region => region.includes(guess) && region.includes(answer));
  return sameRegion ? 'close' : 'miss';
}

export function voiceComparison(guess, answer, now = Date.now()) {
  const roleClue = guess.instruments?.length && answer.instruments?.length
    ? instrumentComparison(guess.instruments, answer.instruments) : { instrument: 'unknown' };
  const age = numericClue(voiceAge(guess.birthDate, now), voiceAge(answer.birthDate, now));
  const height = numericClue(guess.height, answer.height);
  const birthday = guess.birthday && answer.birthday
    ? guess.birthday === answer.birthday ? 'match' : guess.birthday < answer.birthday ? 'later' : 'earlier'
    : 'unknown';
  return { correct: guess.id === answer.id, band: equalClue(guess.band, answer.band), ...roleClue, age, height,
    agency: equalClue(guess.agency, answer.agency), origin: originClue(guess.origin, answer.origin), birthday };
}
