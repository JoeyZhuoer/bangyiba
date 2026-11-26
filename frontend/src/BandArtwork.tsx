import type { CSSProperties } from 'react';
import { BAND_THEMES } from '../../dist/bands.mjs';
import bangdreamLogo from './assets/pool-logos/bangdream.png?url&no-inline';
import type { Entry } from './types';
import './ui/artwork.css';

export type BandTheme = keyof typeof BAND_THEMES | 'blast';
type LogoBand = Exclude<BandTheme, 'blast'>;

const files = import.meta.glob<string>('./assets/band-logos/*.{svg,png,webp,avif}', {
  eager: true, import: 'default', query: '?url&no-inline',
});
const logos = new Map(Object.entries(files).map(([path, url]) => [path.slice(path.lastIndexOf('/') + 1, path.lastIndexOf('.')), url]));
// 白色字形的官方标志，在浅色背景上需要垫一块深色底板。
const LIGHT_INK = new Set<LogoBand>(['yumemita', 'millsage', 'ikka-dumb-rock']);

// 可选的角色立绘：把 <角色 id>.webp 等放进 assets/characters/ 即会替代字母头像。
const portraitFiles = import.meta.glob<string>('./assets/characters/*.{webp,png,jpg,avif}', {
  eager: true, import: 'default', query: '?url&no-inline',
});
const portraits = new Map(Object.entries(portraitFiles).map(([path, url]) => [path.slice(path.lastIndexOf('/') + 1, path.lastIndexOf('.')), url]));

// 首页三张入口卡背后的半透明立绘：每个主题各取三位角色，缺图时卡片不显示立绘。
const standingFiles = import.meta.glob<string>('./assets/standing/*.webp', {
  eager: true, import: 'default', query: '?url&no-inline',
});
const standing = new Map(Object.entries(standingFiles).map(([path, url]) => [path.slice(path.lastIndexOf('/') + 1, path.lastIndexOf('.')), url]));
const CARD_CAST: Record<BandTheme, readonly [string, string, string]> = {
  blast: ['kasumi', 'yukina', 'ran'],
  'poppin-party': ['kasumi', 'tae', 'rimi'],
  afterglow: ['ran', 'moca', 'himari'],
  'pastel-palettes': ['aya', 'hina', 'chisato'],
  roselia: ['yukina', 'sayo', 'lisa'],
  'hello-happy-world': ['kokoro', 'kaoru', 'hagumi'],
  morfonica: ['mashiro', 'toko', 'nanami'],
  'raise-a-suilen': ['layer', 'lock', 'masking'],
  mygo: ['tomori', 'anon', 'rana'],
  'ave-mujica': ['uika', 'mutsumi', 'umiri'],
  yumemita: ['arale', 'nonoka', 'ritsu'],
  millsage: ['hotaru', 'natsume', 'nagi'],
  'ikka-dumb-rock': ['raika', 'miku', 'yomogi'],
};

export function cardArt(band: BandTheme, slot: 0 | 1 | 2): string | null {
  return standing.get(CARD_CAST[band]?.[slot]) ?? null;
}

function logoFor(band: BandTheme) {
  if (band === 'blast') return { url: bangdreamLogo, name: 'BanG Dream!', ink: 'dark' };
  const url = logos.get(band);
  return url ? { url, name: BAND_THEMES[band].name, ink: LIGHT_INK.has(band) ? 'light' : 'dark' } : null;
}

export function bandColors(band?: string): CSSProperties {
  const theme = band && Object.hasOwn(BAND_THEMES, band) ? BAND_THEMES[band as LogoBand] : null;
  return theme ? { '--item-bright': theme.bright, '--item-shade': theme.shade } as CSSProperties : {};
}

export function BandGlyph({ band }: { band: BandTheme }) {
  const logo = logoFor(band);
  if (!logo) return null;
  return (
    <span className="logo-chip" data-logo-ink={logo.ink} aria-hidden="true">
      <img src={logo.url} loading="lazy" decoding="async" alt="" />
    </span>
  );
}

export default function BandArtwork({ band }: { band: BandTheme }) {
  const logo = logoFor(band);
  if (!logo) return null;
  return (
    <div key={band} className="band-lockup" data-band-lockup={band} data-logo-ink={logo.ink}>
      <img className="band-lockup-logo" src={logo.url} alt={logo.name} decoding="async" fetchPriority="high" />
    </div>
  );
}

function givenName(entry: Entry) {
  const name = entry.zh ?? entry.title ?? entry.id;
  const surname = entry.jp?.split(' ')[0]?.length ?? 0;
  return name.slice(surname > 0 && surname < name.length ? surname : 0);
}

export function CharacterAvatar({ entry, size = 'md' }: { entry: Entry; size?: 'sm' | 'md' | 'lg' }) {
  const portrait = portraits.get(entry.id);
  return (
    <span className="avatar" data-size={size} style={bandColors(entry.band)} aria-hidden="true">
      {portrait ? <img src={portrait} alt="" loading="lazy" decoding="async" /> : givenName(entry).slice(0, 1)}
    </span>
  );
}

export function BrandMark() {
  return (
    <svg className="brand-mark" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <path fill="currentColor" d="M16 2.5l3.6 8.6 9.3.8-7.1 6.1 2.2 9.1L16 22.3l-8 4.8 2.2-9.1-7.1-6.1 9.3-.8z" />
      <path fill="var(--band-alt)" opacity=".85" d="M25.5 2.8l.9 2.2 2.3.2-1.8 1.5.6 2.3-2-1.2-2 1.2.6-2.3-1.8-1.5 2.3-.2z" />
    </svg>
  );
}
