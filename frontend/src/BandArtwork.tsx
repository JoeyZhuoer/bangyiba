import { BAND_THEMES } from '../../dist/bands.mjs';
import './band-artwork.css';

export type BandTheme = keyof typeof BAND_THEMES | 'blast';
type LogoBand = Exclude<BandTheme, 'blast'>;

const files = import.meta.glob<string>('./assets/band-logos/*.{svg,png,webp,avif}', {
  eager: true, import: 'default', query: '?url&no-inline',
});
const logos = new Map(Object.entries(files).map(([path, url]) => [path.slice(path.lastIndexOf('/') + 1, path.lastIndexOf('.')), url]));
const LIGHT_INK = new Set<LogoBand>(['yumemita', 'millsage', 'ikka-dumb-rock']);

function logoFor(band: BandTheme) {
  if (band === 'blast') return null;
  const url = logos.get(band);
  return url ? { url, name: BAND_THEMES[band].name, ink: LIGHT_INK.has(band) ? 'light' : 'dark' } : null;
}

export function BandGlyph({ band }: { band: BandTheme }) {
  const logo = logoFor(band);
  if (!logo) return null;
  return (
    <span className="band-logo-chip" data-logo-ink={logo.ink} aria-hidden="true">
      <img src={logo.url} loading="lazy" decoding="async" alt="" />
    </span>
  );
}

export default function BandArtwork({ band }: { band: BandTheme }) {
  const logo = logoFor(band);
  if (!logo) return null;
  return (
    <div key={band} className="band-hero-lockup" data-band-lockup={band} data-logo-ink={logo.ink}>
      <img className="band-official-logo" src={logo.url} alt={logo.name} decoding="async" fetchPriority="high" />
    </div>
  );
}
