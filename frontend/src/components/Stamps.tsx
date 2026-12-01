import { Smile, X } from 'lucide-react';
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { LEGACY_STAMPS, STAMPS } from '../../../dist/stamps.mjs';
import { bandColors, CharacterAvatar } from '../BandArtwork';
import { useI18n, type Language, type Messages } from '../i18n';
import type { Entry } from '../types';
import ModalPortal from './ModalPortal';

export type StampEvent = { id: number; from: string; stampId: string; at: number; username?: string };
type Bubble = StampEvent & { side: 'self' | 'other'; shownAt: number };
const GAME_STAMPS = new Map(STAMPS.map(stamp => [stamp.id, stamp]));
const OLD_STAMPS = new Map(LEGACY_STAMPS.map(stamp => [stamp.id, stamp]));
const files = import.meta.glob<string>('../assets/stamps/*.png', {
  eager: true, import: 'default', query: '?url&no-inline',
});
const STAMP_ART = new Map(Object.entries(files).map(([path, url]) => [path.slice(path.lastIndexOf('/') + 1, -4), url]));
const SHOW_MS = 3200;
export const STAMP_MESSAGES: Messages = {
  '表情': ['スタンプ', 'Stickers'],
  '发送表情': ['スタンプを送る', 'Send a sticker'],
  '选择表情': ['スタンプを選ぶ', 'Choose a sticker'],
  '收起表情': ['スタンプを閉じる', 'Close stickers'],
  '发送表情：{text}': ['スタンプを送る：{text}', 'Send sticker: {text}'],
  '这场对局的表情已关闭。': ['この対戦のスタンプ受付は終了しました。', 'Stickers are closed for this match.'],
  '表情发得太快了。': ['少し待ってからスタンプを送ってください。', 'Wait a moment before sending another sticker.'],
  '这个表情不可用。': ['このスタンプは使えません。', 'That sticker is unavailable.'],
  '对手': ['相手', 'Opponent'],
  '好耶！': ['やった！', 'Yay!'],
  '加油…': ['頑張って…', 'Go…'],
  '我要赢！': ['勝つよ！', 'I’ll win!'],
  '嗯～': ['ん〜', 'Hmm…'],
  '没关系的': ['大丈夫', 'It’s okay'],
  '认真点！': ['集中して！', 'Focus!'],
  '再来一局': ['もう一戦', 'Rematch'],
  '还没结束': ['まだまだ', 'Not yet!'],
  '摸鱼中～': ['休憩中〜', 'Chilling'],
  '笑一个！': ['笑って！', 'Smile!'],
  '拜托啦！': ['お願い！', 'Please!'],
  '完蛋了…': ['終わった…', 'Oh no…'],
  '谢谢': ['ありがとう', 'Thanks!'],
  '不错嘛': ['いいね', 'Nice!'],
  '好好玩～': ['楽しい〜', 'Fun!'],
};

// 图片保留游戏内日文，语音标签按页面语言读出贴纸含义。
const CAPTIONS: Record<string, readonly [zh: string, en: string]> = {
  kasumi: ['冲呀！', 'Go, go!'],
  tae: ['请多关照♪', 'Nice to meet you♪'],
  rimi: ['巧克力螺旋面包♪', 'Chocolate cornet♪'],
  saya: ['要吃面包吗？', 'Want some bread?'],
  arisa: ['扑通……扑通……', 'Thump… thump…'],
  ran: ['和平时一样呢', 'Same as always'],
  moca: ['谢啦～', 'Thanks!'],
  himari: ['嘿、嘿、吼！', 'Hip, hip, hooray!'],
  tomoe: ['上吧！', 'Let’s go!'],
  tsugumi: ['一起加油！', 'Let’s do our best!'],
  kokoro: ['开心！幸运！', 'Happy! Lucky!'],
  kaoru: ['虚幻啊……', 'How fleeting…'],
  hagumi: ['笑一笑！耶！', 'Smile! Yeah!'],
  kanon: ['呜诶', 'Eek!'],
  misaki: ['准备完毕', 'Ready!'],
  aya: ['精彩的狂热时间！', 'Nice fever!'],
  hina: ['全连很轻松吧！', 'A full combo is easy, right?'],
  chisato: ['如计划一样', 'Just as planned'],
  maya: ['呵嘿嘿', 'Hehehe'],
  eve: ['武士道！', 'Bushido!'],
  yukina: ['有两下子……', 'You’re good…'],
  sayo: ['辛苦了', 'Good work'],
  lisa: ['下次就是最后一局！', 'One more and we’re done!'],
  ako: ['再来一次！', 'One more time!'],
  rinko: ['音乐符号', 'Music note'],
  mashiro: ['做得到吗……？', 'Can I do it…?'],
  toko: ['信心十足！', 'I’m totally confident!'],
  nanami: ['我很喜欢这首曲子～', 'I really like this song'],
  tsukushi: ['祝你安好', 'Good day'],
  rui: ['不能松懈', 'We can’t let our guard down'],
  layer: ['我回来了', 'I’m back'],
  lock: ['尖尖的！', 'Pointy!'],
  masking: ['好可爱啊', 'So cute'],
  pareo: ['CHU² 大人～！', 'Lady CHU²!'],
  chu2: ['太棒了！', 'Excellent!'],
  tomori: ['我、我会唱的', 'I… I’ll sing'],
  anon: ['完美！', 'Perfect!'],
  rana: ['我饿了', 'I’m hungry'],
  soyo: ['准备好了对吧？', 'You’re ready, right?'],
  taki: ['下次要更……', 'Next time, I’ll do better…'],
  uika: ['真好听', 'That’s a good song'],
  mutsumi: ['怎么了？', 'Is something wrong?'],
  umiri: ['不错呢', 'Very nice'],
  nyamu: ['得玩得开心才行', 'We have to enjoy ourselves'],
  sakiko: ['我不介意', 'I don’t mind'],
};

function gameStampCaption(stamp: (typeof STAMPS)[number], language: Language) {
  if (language === 'ja') return stamp.text;
  return CAPTIONS[stamp.id]?.[language === 'zh' ? 0 : 1] ?? stamp.text;
}

/** 新贴纸直接显示原图，旧标签页发送的贴纸仍以原样渲染。 */
export function Stamp({ stampId, characters, size = 'md' }: { stampId: string; characters: ReadonlyMap<string, Entry>; size?: 'sm' | 'md' }) {
  const { t } = useI18n(STAMP_MESSAGES);
  const image = STAMP_ART.get(stampId);
  if (image) return <img className="stamp-art" data-size={size} src={image} alt="" width={200} height={165}
    loading={size === 'sm' ? 'lazy' : undefined} decoding="async" draggable={false} />;
  const stamp = OLD_STAMPS.get(stampId);
  const character = stamp && characters.get(stamp.character);
  if (!stamp || !character) return null;
  return (
    <span className="stamp" data-size={size} style={bandColors(character.band)}>
      <CharacterAvatar entry={character} size={size === 'sm' ? 'md' : 'lg'} />
      <span className="stamp-text">{t(stamp.text)}</span>
    </span>
  );
}

/** 顶部栏里的表情按钮和弹出面板。发送后自动收起，冷却期间按钮暂时不可用。 */
export function StampPicker({ characters, onSend, cooling }: {
  characters: ReadonlyMap<string, Entry>;
  onSend: (stampId: string) => void;
  cooling: boolean;
}) {
  const { language, t } = useI18n(STAMP_MESSAGES);
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  const closePicker = () => {
    setOpen(false);
    button.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    const first = panel.current?.querySelector<HTMLButtonElement>('.stamp-choice:not(:disabled)')
      ?? panel.current?.querySelector<HTMLButtonElement>('button');
    first?.focus();
    const close = (event: PointerEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent) {
        if (event.key !== 'Escape') return;
        setOpen(false);
        button.current?.focus();
        return;
      }
      const target = event.target as Node;
      if (!panel.current?.contains(target) && !button.current?.contains(target)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
    const offsets: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -4, ArrowDown: 4 };
    const offset = offsets[event.key];
    if (offset === undefined && event.key !== 'Home' && event.key !== 'End') return;
    const choices = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
    const current = choices.indexOf(event.target as HTMLButtonElement);
    if (current < 0) return;
    event.preventDefault();
    const last = choices.length - 1;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? last : Math.min(last, Math.max(0, current + offset));
    choices[next]?.focus();
  }

  return <>
    <button ref={button} type="button" className="btn btn-ghost btn-sm stamp-toggle" aria-expanded={open} aria-controls={id}
      aria-label={t('发送表情')} data-tip={t('发送表情')} onClick={() => setOpen(value => !value)}>
      <Smile size={16} aria-hidden="true" /><span className="btn-text">{t('表情')}</span>
    </button>
    {open && <ModalPortal>
      <div ref={panel} id={id} className="stamp-panel" role="dialog" aria-label={t('选择表情')}>
        <div className="stamp-panel-head">
          <strong>{t('表情')}</strong>
          <button type="button" className="btn btn-ghost btn-sm btn-icon" aria-label={t('收起表情')} onClick={closePicker}>
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        <div className="stamp-grid" onKeyDown={moveFocus}>
          {STAMPS.map(stamp => (
            <button key={stamp.id} type="button" className="stamp-choice" disabled={cooling} aria-label={t('发送表情：{text}', { text: gameStampCaption(stamp, language) })}
              onClick={() => { onSend(stamp.id); closePicker(); }}>
              <Stamp stampId={stamp.id} characters={characters} size="sm" />
            </button>
          ))}
        </div>
      </div>
    </ModalPortal>}
  </>;
}

/** 收到的表情在发送者一侧弹出几秒，读屏会播报发送者和表情文字。 */
export function StampFeed({ bubbles, characters, onDone, players }: {
  bubbles: readonly Bubble[];
  characters: ReadonlyMap<string, Entry>;
  onDone: (id: number) => void;
  players: readonly { id: string; name: string }[];
}) {
  const { language, t } = useI18n(STAMP_MESSAGES);
  useEffect(() => {
    const timers = bubbles.map(bubble => window.setTimeout(() => onDone(bubble.id), Math.max(0, SHOW_MS - (Date.now() - bubble.shownAt))));
    return () => timers.forEach(timer => window.clearTimeout(timer));
  }, [bubbles, onDone]);
  return (
    <ModalPortal>
      <div className="stamp-feed" aria-live="polite">
        {bubbles.map(bubble => {
          const gameStamp = GAME_STAMPS.get(bubble.stampId);
          const sender = bubble.username
            ?? (bubble.side === 'self' ? t('你') : players.find(player => player.id === bubble.from)?.name ?? t('对手'));
          return (
            <div key={bubble.id} className="stamp-bubble" data-side={bubble.side}>
              <span className="stamp-bubble-who">{sender}</span>
              <Stamp stampId={bubble.stampId} characters={characters} />
              {gameStamp && <span className="sr-only">{gameStampCaption(gameStamp, language)}</span>}
            </div>
          );
        })}
      </div>
    </ModalPortal>
  );
}

export type { Bubble as StampBubble };
