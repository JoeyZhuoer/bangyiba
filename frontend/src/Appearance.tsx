import { Moon, Sun, X } from 'lucide-react';
import { type CSSProperties, useLayoutEffect, useRef, useState } from 'react';
import { BAND_THEMES } from '../../dist/bands.mjs';
import { BandGlyph, type BandTheme } from './BandArtwork';
import { localBandName, useI18n, type Messages } from './i18n';

// 'blast' 是历史存档里的默认主题 ID，保留以兼容已保存的选择。
export const DEFAULT_THEME = { name: '邦多利', bright: '#ff5a7a', shade: '#a3173f' };
export const THEME_OPTIONS: Record<BandTheme, { name: string; bright: string; shade: string }> = { blast: DEFAULT_THEME, ...BAND_THEMES };
export type Tone = 'dark' | 'light';
const messages: Messages = {
  '主题设置，当前{band}{tone}': ['テーマ設定。現在は{band}の{tone}テーマ', 'Theme settings. Current theme: {band}, {tone}'],
  '明暗': ['配色モード', 'Color mode'],
};

function read(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}

function store(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* The current page still updates. */ }
}

export function initialBandTheme(): BandTheme {
  const saved = read('bangyiba.band');
  return saved && Object.hasOwn(THEME_OPTIONS, saved) ? saved as BandTheme : 'blast';
}

export function saveBandTheme(band: BandTheme) {
  store('bangyiba.band', band);
}

function initialTone(): Tone {
  return read('bangyiba.theme') === 'light' ? 'light' : 'dark';
}

export function BandThemeOptions({ band, onBandChange, className = 'theme-grid' }: {
  band: BandTheme; onBandChange: (band: BandTheme) => void; className?: string;
}) {
  const { t, language } = useI18n();
  return (
    <div className={className} role="group" aria-label={t('乐队主题')}>
      {(Object.keys(THEME_OPTIONS) as BandTheme[]).map(id => (
        <button type="button" className="theme-option" key={id} data-band-choice={id}
          aria-pressed={id === band} onClick={() => onBandChange(id)}
          style={{ '--option-color': THEME_OPTIONS[id].bright } as CSSProperties}>
          <BandGlyph band={id} />
          <span className="theme-option-name">{localBandName(id, language)}</span>
        </button>
      ))}
    </div>
  );
}

export default function Appearance({ band, onBandChange }: { band: BandTheme; onBandChange: (band: BandTheme) => void }) {
  const { t, language } = useI18n(messages);
  const picker = useRef<HTMLDialogElement>(null);
  const [tone, setTone] = useState<Tone>(initialTone);
  const active = THEME_OPTIONS[band];

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.tone = tone;
    root.dataset.band = band;
    root.style.setProperty('--band-bright', active.bright);
    root.style.setProperty('--band-shade', active.shade);
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (meta) meta.content = tone === 'dark' ? '#120d16' : '#fbf9fc';
  }, [tone, band, active]);

  function chooseTone(value: Tone) {
    setTone(value);
    store('bangyiba.theme', value);
  }

  return <>
    <button type="button" className="btn btn-ghost btn-sm theme-toggle"
      aria-label={t('主题设置，当前{band}{tone}', { band: localBandName(band, language), tone: t(tone === 'dark' ? '深色' : '浅色') })}
      onClick={() => picker.current?.showModal()}>
      <BandGlyph band={band} />
      <span className="btn-text">{t('主题')}</span>
    </button>
    <dialog ref={picker} className="dialog" aria-labelledby="band-theme-heading"
      onClick={event => { if (event.target === event.currentTarget) picker.current?.close(); }}>
      <header className="dialog-header">
        <h2 id="band-theme-heading">{t('主题')}</h2>
        <form method="dialog"><button className="btn btn-ghost btn-sm btn-icon" aria-label={t('关闭')}><X size={18} aria-hidden="true" /></button></form>
      </header>
      <div className="dialog-body">
        <div className="segmented tone-switch" role="group" aria-label={t('明暗')}>
          <button type="button" aria-pressed={tone === 'dark'} onClick={() => chooseTone('dark')}>
            <Moon size={16} aria-hidden="true" />{t('深色')}
          </button>
          <button type="button" aria-pressed={tone === 'light'} onClick={() => chooseTone('light')}>
            <Sun size={16} aria-hidden="true" />{t('浅色')}
          </button>
        </div>
        <BandThemeOptions band={band} onBandChange={value => {
          picker.current?.close();
          onBandChange(value);
        }} />
      </div>
    </dialog>
  </>;
}
