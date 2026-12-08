import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { BAND_NAMES } from '../../dist/bands.mjs';
import { characterPoolBands, songPoolBands } from '../../dist/song-pools.mjs';
import type { Entry, QuizMode } from './types';

export const LANGUAGES = { zh: '简体中文', ja: '日本語', en: 'English' } as const;
export type Language = keyof typeof LANGUAGES;
export type Messages = Record<string, readonly [ja: string, en: string]>;
export type Translator = (key: string, values?: Record<string, string | number>) => string;
const LOCALES = { zh: 'zh-Hans', ja: 'ja', en: 'en' };
const KEY = 'bangyiba.language.v1';
export const GAME_MODE_LABELS = { character: '猜角色', song: '分轨猜曲', voice: '猜声优' } as const;

const common: Messages = {
  '邦一把': ['バン当て', 'BangYiba'],
  '邦多利': ['バンドリ！', 'BanG Dream!'],
  '单人模式': ['ソロモード', 'Solo Mode'],
  '猜角色': ['キャラクター当て', 'Guess the Character'],
  '猜声优': ['声優当て', 'Guess the Voice Actor'],
  '分轨猜曲': ['楽器別イントロクイズ', 'Guess the Song'],
  '联机对战': ['オンライン対戦', 'Online Versus'],
  '每日挑战': ['デイリーチャレンジ', 'Daily Challenge'],
  '角色池': ['キャラクター対象', 'Character Pool'],
  '声优池': ['出題する声優', 'Voice Actor Pool'],
  '全部声优': ['全声優', 'All Voice Actors'],
  '输入声优名': ['声優名を入力', 'Enter a voice actor’s name'],
  '事务所': ['事務所', 'Agency'],
  '出身地': ['出身地', 'Hometown'],
  '题库': ['出題範囲', 'Pool'],
  '曲池': ['楽曲プール', 'Song Pool'],
  '难度': ['難易度', 'Difficulty'],
  '正常难度': ['ノーマル', 'Normal'],
  '老资历难度': ['ベテラン', 'Veteran'],
  '全部角色': ['全キャラクター', 'All Characters'],
  '全曲池': ['全楽曲', 'All Songs'],
  '快速选择': ['クイック選択', 'Quick Select'],
  '至少选择一支乐队': ['バンドを1組以上選択してください', 'Select at least one band'],
  '乐队主题': ['バンドテーマ', 'Band Themes'],
  '主题': ['テーマ', 'Theme'],
  '深色': ['ダーク', 'Dark'],
  '浅色': ['ライト', 'Light'],
  '排行榜': ['ランキング', 'Leaderboard'],
  '历史': ['履歴', 'History'],
  '登录': ['ログイン', 'Sign In'],
  '我的账号': ['マイアカウント', 'My Account'],
  '玩家': ['プレイヤー', 'Player'],
  '你': ['あなた', 'You'],
  '对手': ['対戦相手', 'Opponent'],
  '游客': ['ゲスト', 'Guest'],
  '准确率': ['正答率', 'Accuracy'],
  '正确率': ['正答率', 'Accuracy'],
  '胜率': ['勝率', 'Win Rate'],
  '局数': ['試合数', 'Games'],
  '答案': ['正解', 'Answer'],
  '关闭': ['閉じる', 'Close'],
  '详情': ['詳細', 'Details'],
  '清空': ['クリア', 'Clear'],
  '返回首页': ['ホームに戻る', 'Back to Home'],
  '邦一把首页': ['バン当てホーム', 'BangYiba Home'],
  '跳转到主要内容': ['メインコンテンツへ移動', 'Skip to Main Content'],
  '开始': ['開始', 'Start'],
  '重试': ['再試行', 'Retry'],
  '提交': ['回答する', 'Submit'],
  '跳过': ['スキップ', 'Skip'],
  '乐队': ['バンド', 'Band'],
  '鼓': ['ドラム', 'Drums'],
  '键盘': ['キーボード', 'Keys'],
  '贝斯': ['ベース', 'Bass'],
  '吉他': ['ギター', 'Guitar'],
  '人声': ['ボーカル', 'Vocals'],
  '主唱': ['ボーカル', 'Vocals'],
  '鼓手': ['ドラム', 'Drums'],
  '吉他手': ['ギター', 'Guitar'],
  '贝斯手': ['ベース', 'Bass'],
  '键盘手': ['キーボード', 'Keys'],
  'DJ': ['DJ', 'DJ'],
  '小提琴': ['バイオリン', 'Violin'],
  '音控': ['マニピュレーター', 'Manipulator'],
  '音轨准备中': ['音源を準備中', 'Audio unavailable'],
  '输入曲名': ['曲名またはバンド名を入力', 'Enter a song or band'],
  '输入角色名或别名': ['キャラクター名を入力', 'Enter a character name'],
  '已跳过': ['スキップ済み', 'Skipped'],
  '比分': ['スコア', 'Score'],
  '结果': ['結果', 'Result'],
  '当局答案': ['このラウンドの正解', 'Round Answer'],
  '玩法': ['モード', 'Mode'],
  '赛制': ['形式', 'Format'],
  '猜测': ['回答', 'Guess'],
  '猜测记录': ['回答履歴', 'Guess History'],
  '未知': ['不明', 'Unknown'],
  '未公开': ['未公開', 'Undisclosed'],
  '担当': ['担当楽器', 'Role'],
  '生日': ['誕生日', 'Birthday'],
  '学校': ['学校', 'School'],
  '年龄': ['年齢', 'Age'],
  '身高': ['身長', 'Height'],
  '专辑': ['アルバム', 'Album'],
  '发行年份': ['発売年', 'Release Year'],
  '音轨': ['パート', 'Tracks'],
  '猜对了': ['正解', 'Correct'],
  '猜错了': ['不正解', 'Incorrect'],
  '第 {round} 局': ['第{round}ラウンド', 'Round {round}'],
  '{count} 人': ['{count}人', '{count} characters'],
  '{count} 首': ['{count}曲', '{count} songs'],
  '{count} 秒': ['{count}秒', '{count}s'],
};

export function translate(language: Language, key: string, values?: Record<string, string | number>, messages?: Messages) {
  const localized = messages?.[key] ?? common[key];
  const label = language === 'zh' ? key : localized?.[language === 'ja' ? 0 : 1] ?? key;
  return values ? label.replace(/\{([\w]+)\}/g, (token, name) => String(values[name] ?? token)) : label;
}

const LanguageContext = createContext<{ language: Language; setLanguage: (language: Language) => void }>({
  language: 'zh', setLanguage() {},
});

function initialLanguage(): Language {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved && Object.hasOwn(LANGUAGES, saved)) return saved as Language;
  } catch { /* Continue with the default language. */ }
  return 'zh';
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState(initialLanguage);
  useEffect(() => {
    document.documentElement.lang = LOCALES[language];
    try { localStorage.setItem(KEY, language); } catch { /* Language continues in this tab. */ }
  }, [language]);
  return <LanguageContext.Provider value={{ language, setLanguage }}>{children}</LanguageContext.Provider>;
}

export function useI18n(messages?: Messages) {
  const { language, setLanguage } = useContext(LanguageContext);
  const t: Translator = useCallback((key, values) => translate(language, key, values, messages), [language, messages]);
  return { language, setLanguage, t };
}

export function localBandName(band: string, language: Language): string {
  if (band === 'blast') return translate(language, '邦多利');
  if (band === 'yumemita') return language === 'ja' ? '夢限大みゅーたいぷ' : language === 'en' ? 'MewType' : BAND_NAMES[band];
  if (band === 'ikka-dumb-rock' && language === 'en') return 'Ikka Dumb Rock!';
  return BAND_NAMES[band] ?? band;
}

export function localEntryName(entry: Entry | undefined, language: Language): string {
  if (!entry) return '';
  if (entry.title) return entry.title;
  if (language === 'ja' && entry.jp) return entry.jp;
  if (language === 'en') {
    const romanized = entry.aliases?.find(alias => /^[\p{Script=Latin}\p{M} .’'\-]+$/u.test(alias));
    if (romanized) return romanized;
  }
  return entry.zh ?? entry.jp ?? entry.id;
}

export function localPoolName(pool: string, mode: QuizMode, language: Language) {
  if (pool === 'all') return translate(language, mode === 'song' ? '全曲池' : mode === 'voice' ? '全部声优' : '全部角色');
  if (pool === 'bangdream') return 'BanG Dream!';
  if (pool === 'our-notes') return 'Our Notes';
  const bands = (mode === 'song' ? songPoolBands : characterPoolBands)(pool);
  return bands?.map((band: string) => localBandName(band, language)).join(language === 'en' ? ', ' : '、') ?? pool;
}
