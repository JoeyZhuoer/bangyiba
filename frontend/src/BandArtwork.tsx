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
// 白色字形的官方标志需要在浅色背景上垫一块深色底板。目前所有标志都用彩色版本，集合为空。
const LIGHT_INK = new Set<LogoBand>();

// 可选的角色立绘：把 <角色 id>.webp 等放进 assets/characters/ 即会替代字母头像。
const portraitFiles = import.meta.glob<string>('./assets/characters/*.{webp,png,jpg,avif}', {
  eager: true, import: 'default', query: '?url&no-inline',
});
const portraits = new Map(Object.entries(portraitFiles).map(([path, url]) => [path.slice(path.lastIndexOf('/') + 1, path.lastIndexOf('.')), url]));

const standingFiles = import.meta.glob<string>('./assets/standing/*.webp', {
  eager: true, import: 'default', query: '?url&no-inline',
});
const standing = new Map(Object.entries(standingFiles).map(([path, url]) => [path.slice(path.lastIndexOf('/') + 1, path.lastIndexOf('.')), url]));
type CardSlot = 0 | 1 | 2 | 3;
const CARD_CAST: Record<BandTheme, readonly [string, string, string, string]> = {
  blast: ['kasumi', 'yukina', 'ran', 'aya'],
  'poppin-party': ['kasumi', 'tae', 'rimi', 'arisa'],
  afterglow: ['ran', 'moca', 'himari', 'tomoe'],
  'pastel-palettes': ['aya', 'hina', 'chisato', 'eve'],
  roselia: ['yukina', 'sayo', 'lisa', 'rinko'],
  'hello-happy-world': ['kokoro', 'kaoru', 'hagumi', 'kanon'],
  morfonica: ['mashiro', 'toko', 'nanami', 'rui'],
  'raise-a-suilen': ['layer', 'lock', 'masking', 'pareo'],
  mygo: ['tomori', 'anon', 'rana', 'taki'],
  'ave-mujica': ['uika', 'mutsumi', 'umiri', 'sakiko'],
  yumemita: ['arale', 'nonoka', 'ritsu', 'miyako'],
  millsage: ['hotaru', 'natsume', 'nagi', 'mahoro'],
  'ikka-dumb-rock': ['raika', 'miku', 'yomogi', 'shizuku'],
};

// 源图像素坐标。头顶和下颌确定缩放比例，头部中线决定横向定位。
// 高举的手、乐器和发饰会超出头顶，所以透明像素边界不能代替这个位置。
type HeadFrame = readonly [imageWidth: number, headCenterX: number, headTop: number, headHeight: number];
const STANDING_HEADS: Record<string, HeadFrame> = {
  anon: [351, 138, 75, 106], arale: [357, 215, 38, 111], aya: [340, 190, 10, 127],
  chisato: [396, 151, 2, 119], hagumi: [317, 156, 31, 127], himari: [412, 193, 2, 121],
  hina: [410, 255, 2, 129], hotaru: [515, 252, 2, 126], kaoru: [410, 151, 36, 110],
  kasumi: [454, 195, 21, 113], kokoro: [471, 267, 88, 121], layer: [411, 133, 3, 122],
  lisa: [465, 166, 3, 129], lock: [402, 176, 2, 123], mashiro: [302, 106, 4, 126],
  masking: [245, 99, 8, 111], miku: [344, 150, 0, 121], moca: [388, 120, 44, 117],
  mutsumi: [337, 145, 27, 119], nagi: [316, 144, 2, 122], nanami: [374, 151, 10, 127],
  natsume: [381, 137, 2, 122], nonoka: [368, 173, 14, 122], raika: [416, 132, 4, 126],
  ran: [403, 177, 5, 125], rana: [398, 99, 2, 127], rimi: [404, 149, 17, 111],
  ritsu: [290, 137, 12, 132], sayo: [454, 171, 5, 123], tae: [497, 195, 17, 118],
  taki: [1800, 884, 188, 270], toko: [420, 178, 2, 127], tomori: [242, 122, 2, 124], uika: [417, 135, 2, 123],
  umiri: [305, 151, 10, 128], yomogi: [172, 65, 40, 115], yukina: [567, 253, 5, 129],
};
const PORTRAIT_HEADS: Record<string, HeadFrame> = {
  arisa: [160, 60, 19, 124], eve: [160, 85, 8, 129], kanon: [160, 83, 39, 116],
  mahoro: [165, 82, 3, 110], miyako: [165, 79, 7, 112], pareo: [160, 66, 16, 120],
  rinko: [160, 92, 12, 124], rui: [160, 82, 12, 120], sakiko: [165, 82, 5, 105],
  shizuku: [165, 81, 2, 118], tomoe: [160, 87, 9, 112],
};
const AVATAR_PORTRAIT_HEADS: Partial<Record<string, HeadFrame>> = {
  chu2: [160, 63, 35, 118], kaoru: [160, 97, 41, 110],
  moca: [160, 52, 36, 119], saya: [160, 118, 37, 109],
};
export type CardArt = { id: string; url: string; frame: HeadFrame; feathered: boolean };

export function cardArt(band: BandTheme, slot: CardSlot): CardArt | null {
  const id = CARD_CAST[band]?.[slot];
  const standingUrl = standing.get(id);
  const url = standingUrl ?? portraits.get(id);
  const frame = standingUrl ? STANDING_HEADS[id] : PORTRAIT_HEADS[id];
  return url && frame ? { id, url, frame, feathered: !standingUrl } : null;
}

export function CharacterArt({ art, className, loading }: {
  art: CardArt; className: string; loading?: 'lazy';
}) {
  const [width, centerX, top, height] = art.frame;
  const style = {
    '--art-width-factor': width / height,
    '--art-x-factor': centerX / height,
    '--art-y-factor': top / height,
    '--art-mask-x': `${100 * centerX / width}%`,
  } as CSSProperties;
  return <span className={`character-art ${className}`} style={style} aria-hidden="true"
    data-character={art.id} data-feathered={art.feathered || undefined}>
    <img src={art.url} alt="" loading={loading} decoding="async" />
  </span>;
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

export function CharacterAvatar({ entry, size = 'md', centered = false }: {
  entry: Entry; size?: 'sm' | 'md' | 'lg'; centered?: boolean;
}) {
  // The portrait crop already cuts off Kokoro's hair, so use her existing full artwork here.
  const portrait = centered && entry.id === 'kokoro' ? undefined : portraits.get(entry.id);
  const url = portrait ?? standing.get(entry.id);
  const frame = portrait
    ? centered && (AVATAR_PORTRAIT_HEADS[entry.id] ?? PORTRAIT_HEADS[entry.id])
    : STANDING_HEADS[entry.id];
  const art = url && frame ? { id: entry.id, url, frame, feathered: false } : null;
  return (
    <span className="avatar" data-size={size} style={bandColors(entry.band)} aria-hidden="true">
      {art ? <CharacterArt art={art} className="avatar-art" loading={centered ? 'lazy' : undefined} />
        : portrait ? <img src={portrait} alt="" loading="lazy" decoding="async" /> : givenName(entry).slice(0, 1)}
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
